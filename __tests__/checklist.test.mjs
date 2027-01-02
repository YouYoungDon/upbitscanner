import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildChecklist, CHECK } from '../lib/checklist.mjs'

const DAY = 86400
const NOW = Date.UTC(2027, 0, 2, 3) // 01-02 12:00 KST → 마지막 확정봉은 01-01
const last = Date.UTC(2027, 0, 1) / 1000
// n개의 확정 일봉 + 진행 중인 오늘 봉. tail: 마지막 확정봉 덮어쓰기
const bars = (n, { step = 0, value = 10e8, tail = {} } = {}) => {
  const b = Array.from({ length: n }, (_, i) => {
    const close = 1000 + step * i
    return { time: last - (n - 1 - i) * DAY, open: close, close, high: close + 1, low: close - 1, volume: 100, tradeValue: value }
  })
  Object.assign(b.at(-1), tail)
  return [...b, { ...b.at(-1), time: last + DAY, volume: 1e6 }]
}
const run = (o = {}) => buildChecklist({ market: 'KRW-SUI', dayBars: bars(200), btcBars: bars(200, { step: 1 }), now: NOW, ...o })
const item = (c, key) => c.items.find((x) => x.key === key)

describe('buildChecklist', () => {
  it('BTC가 EMA50 위면 시장 통과, 아래(또는 같음)면 주의', () => {
    expect(item(run(), 'market').status).toBe('ok')
    expect(item(run({ btcBars: bars(200, { step: -1 }) }), 'market').status).toBe('caution')
    expect(item(run({ btcBars: bars(200) }), 'market').status).toBe('caution')
  })
  it('ETH는 BTC가 아니라 자기 EMA50으로 본다', () => {
    const c = run({ market: 'KRW-ETH', dayBars: bars(200, { step: -1 }) })
    expect(item(c, 'market')).toMatchObject({ status: 'caution', symbol: 'ETH' })
  })
  it('BTC는 알트로 잰 거래량·매도 신호 항목을 보여 주지 않는다', () => {
    const c = run({ market: 'KRW-BTC', dayBars: bars(200, { step: 1 }) })
    expect(c.items.map((x) => x.key)).toEqual(['market', 'liquidity'])
  })
  it('거래량 2배부터 주의 — 오른 날도 잡고, 진행 중인 오늘 봉은 무시', () => {
    expect(item(run({ dayBars: bars(200, { tail: { volume: 199 } }) }), 'volume').status).toBe('ok')
    expect(item(run({ dayBars: bars(200, { tail: { volume: 200, close: 1050 } }) }), 'volume')).toMatchObject({ status: 'caution', up: true })
    expect(item(run({ dayBars: bars(200, { tail: { volume: 200, close: 950, low: 949 } }) }), 'volume')).toMatchObject({ status: 'caution', up: false })
  })
  it('매도 점수 기준은 가중치 없는 6점이고 신호 이름을 함께 준다', () => {
    const c = run({ dayBars: bars(200, { tail: { volume: 900, close: 800, low: 799 } }) })
    const s = item(c, 'sell')
    expect(s.status).toBe(s.score >= CHECK.SELL_MIN ? 'caution' : 'ok')
    expect(s.signals.length).toBeGreaterThan(0)
  })
  it('20일 거래대금 중앙값 5억 미만이면 주의', () => {
    expect(item(run({ dayBars: bars(200, { value: 5e8 }) }), 'liquidity').status).toBe('ok')
    expect(item(run({ dayBars: bars(200, { value: 4.9e8 }) }), 'liquidity').status).toBe('caution')
  })
  it('데이터가 없으면 통과가 아니라 확인 불가', () => {
    const c = run({ dayBars: null, btcBars: null })
    expect(c.items.map((x) => x.status)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
    expect(c.unknown).toBe(4)
    expect(run({ dayBars: bars(20) }).items.find((x) => x.key === 'volume').status).toBe('unknown')
  })
  it('어제 봉이 없으면 오래된 봉으로 거래량·매도 신호를 판단하지 않는다', () => {
    const stale = bars(200).slice(0, -2)
    const c = run({ dayBars: stale })
    expect(item(c, 'volume').status).toBe('unknown')
    expect(item(c, 'sell').status).toBe('unknown')
  })
})

// app.js는 모듈이 아니라 함수만 추출해 렌더를 확인한다(dashboard-badges.test와 같은 방식)
const src = readFileSync(fileURLToPath(new URL('../public/app.js', import.meta.url)), 'utf8')
const fn = (name) => src.match(new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}'))[0]
const { fmtInd, checklistHtml } = new Function('esc', 'fmt', 'sigTip', `${fn('fmtInd')}\n${fn('checklistHtml')}\nreturn { fmtInd, checklistHtml }`)(
  (t) => String(t).replace(/</g, '&lt;'), (n) => Number(n).toLocaleString('ko-KR'), (l) => l)

describe('개별분석 화면', () => {
  it('fmtInd: 1원 미만 값이 0으로 잘리지 않는다', () => {
    expect(fmtInd(0.00472)).toBe('0.00472')
    expect(fmtInd(-0.000003)).toBe('-0.000003')
    expect(fmtInd(73273706.4)).toBe('73,273,706')
    expect(fmtInd(4.653)).toBe('4.65')
    expect(fmtInd(null)).toBe('-')
    expect(fmtInd(NaN)).toBe('-')
  })
  it('checklistHtml: 통과해도 매수 추천이 아니라고 밝히고, 확인 불가를 통과로 세지 않는다', () => {
    const ok = checklistHtml(run())
    expect(ok).toContain('걸린 항목 없음')
    expect(ok).toContain('오를 코인이라는 뜻은 아니')
    const unk = checklistHtml(run({ dayBars: null, btcBars: null }))
    expect(unk).not.toContain('걸린 항목 없음')
    expect(unk).toContain('확인 불가 4개')
    expect(checklistHtml(run({ btcBars: bars(200, { step: -1 }) }))).toContain('주의 1개')
    expect(checklistHtml(undefined)).toContain('불러오지 못')
  })
})
