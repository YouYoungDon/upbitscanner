import { describe, it, expect } from 'vitest'
import { scanSlots, newsEvents, taskFlags, trendFlag, monitorTimestamps } from '../lib/daily-check.mjs'

const H = 3600_000
const T = (iso) => Date.parse(iso)

describe('scanSlots — 3시간 정시 슬롯(KST 00·03·…·21시 = UTC 3의 배수 시)', () => {
  const now = T('2026-10-21T00:30:00Z') // KST 09:30
  it('지난 24시간 슬롯 8개 중 빠진 슬롯과 슬롯별 소요(분)', () => {
    const ts = ['2026-10-20T03:00:40Z', '2026-10-20T06:00:50Z', '2026-10-20T09:01:10Z', '2026-10-20T12:00:40Z',
      '2026-10-20T15:08:00Z', /* 18시 빠짐 */ '2026-10-20T21:00:45Z', '2026-10-21T00:00:42Z']
    const r = scanSlots(ts, { nowMs: now, slotMinute: 0 })
    expect(r.expected).toBe(8) // 10-20 03:00Z ~ 10-21 00:00Z (00:30Z 기준 완료된 슬롯)
    expect(r.missing).toEqual(['2026-10-20T18:00:00.000Z'])
    expect(r.maxMin).toBeCloseTo(8, 6)
  })
  it('모멘텀은 xx:02 시작이라 소요는 슬롯+2분부터 잰다', () => {
    const r = scanSlots(['2026-10-21T00:02:50Z'], { nowMs: now, slotMinute: 2 })
    expect(r.durations.at(-1)).toBeCloseTo(50 / 60, 6)
  })
  it('슬롯 시작 후 15분이 안 지난 슬롯은 아직 세지 않는다', () => {
    const r = scanSlots([], { nowMs: T('2026-10-21T00:10:00Z'), slotMinute: 0 })
    expect(r.missing).not.toContain('2026-10-21T00:00:00.000Z')
  })
})

describe('newsEvents — 뉴스 데몬 로그의 소스 중단/회복', () => {
  const lines = [
    '2026-10-19T01:09:34.756Z 새 0 · 알림 0 · ⚠️뉴스 소스 중단: 바이낸스',
    '2026-10-20T11:07:31.864Z 새 1 · 알림 0 · ✅ 뉴스 소스 회복: 바이낸스',
    '2026-10-20T11:08:00.000Z 새 2 · 알림 1',
    '타임스탬프 없는 줄',
  ]
  it('기간 안의 중단·회복만 시각·종류·소스로', () => {
    expect(newsEvents(lines, T('2026-10-20T00:00:00Z'))).toEqual([{ at: '2026-10-20T11:07:31.864Z', type: '회복', source: '바이낸스' }])
  })
})

describe('taskFlags — 작업 스케줄러 이상', () => {
  const now = T('2026-10-21T00:00:00Z')
  const ok = (name, extra) => ({ name, state: 'Ready', lastRun: '2026-10-20T23:00:00Z', result: 0, ...extra })
  it('정상(0)·실행 중 코드는 통과, 그 밖의 결과 코드는 이상', () => {
    const flags = taskFlags([
      ok('UpbitMonitor'),
      ok('UpbitTelegramBot', { state: 'Running', result: 2147946720 }), // 이미 실행 중이라 새로 안 띄움(5분 감시)
      ok('UpbitPaper', { result: 1 }),
    ], now)
    expect(flags).toEqual([{ name: 'UpbitPaper', problem: '마지막 결과 코드 1' }])
  })
  it('상주 데몬이 Running이 아니면 이상', () => {
    expect(taskFlags([ok('UpbitNewsWatch', { state: 'Ready' })], now)[0].problem).toContain('상주 데몬')
  })
  it('작업이 9개가 아니면 알린다', () => {
    expect(taskFlags([ok('UpbitMonitor')], now, { expectedCount: 9 }).some((f) => f.problem.includes('9개'))).toBe(true)
  })
})

describe('trendFlag — 추세 보유 장부의 오늘 처리 여부', () => {
  const D = 20820, at = (h, m = 0) => D * 86400_000 + (h * 60 + m) * 60_000 // D일 h시(UTC)
  const st = (day, btc = day - 1, eth = day - 1) => ({ equity: [{ day }], signals: { 'KRW-BTC': { day: btc }, 'KRW-ETH': { day: eth } } })
  it('09:40 KST 전에는 어제 처리분이면 정상, 그 뒤에는 이상', () => {
    expect(trendFlag(st(D - 1), at(0, 39)).ok).toBe(true)
    expect(trendFlag(st(D - 1), at(0, 41)).ok).toBe(false)
    expect(trendFlag(st(D), at(0, 41)).ok).toBe(true)
  })
  it('한 코인만 밀려도 짚고, 장부가 없으면 백업에서 되살리라고 알린다', () => {
    expect(trendFlag(st(D, D - 1, D - 2), at(5)).text).toContain('KRW-ETH')
    expect(trendFlag(null, at(5))).toMatchObject({ ok: false, text: expect.stringContaining('백업') })
  })
})

describe('monitorTimestamps', () => {
  const T = (h) => new Date(Date.UTC(2026, 9, 1, h)).toISOString()
  const log = [{ timestamp: T(10) }, { timestamp: T(13) }]
  it('로그가 점검 범위를 덮으면 아카이브를 읽지 않는다', () => {
    let called = 0
    expect(monitorTimestamps(log, () => { called++; return [] }, Date.parse(T(9) ) + 3600_000)).toEqual([T(10), T(13)])
    expect(called).toBe(0)
  })
  it('범위가 로그보다 길면 아카이브와 합쳐 중복을 없앤다', () => {
    expect(monitorTimestamps(log, () => [T(7), T(10)], Date.parse(T(6)))).toEqual([T(7), T(10), T(13)])
  })
  it('로그가 비면 아카이브로 동작한다', () => {
    expect(monitorTimestamps([], () => [T(7)], Date.parse(T(6)))).toEqual([T(7)])
  })
})
