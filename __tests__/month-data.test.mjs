import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendMissingScans, readArchive } from '../lib/archive.mjs'
import { toCsv, monthRange, prevMonth, kst, buildTables, slotCoverage, writeTables, signalName } from '../lib/month-data.mjs'

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'month-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const src = (o = {}) => ({ scans: [], momentum: [], episodes: [], baseline: {}, trend: null, watch: [], weeks: [], news: [], majors: {}, ...o })
const rows = (t, name) => t.find((x) => x.name === name).rows
const JAN = '2027-01'

describe('appendMissingScans', () => {
  it('없는 기록만 붙이고 다시 불러도 중복되지 않는다', () => {
    const f = join(dir, 'm.jsonl')
    expect(appendMissingScans([{ timestamp: 'a' }, { timestamp: 'b' }], f)).toBe(2)
    expect(appendMissingScans([{ timestamp: 'b' }, { timestamp: 'c' }], f)).toBe(1)
    expect(readArchive(f).map((s) => s.timestamp)).toEqual(['a', 'b', 'c'])
  })
  it('쓰다 끊긴 마지막 줄 뒤에 붙여도 새 기록이 살아남는다', () => {
    const f = join(dir, 'm.jsonl')
    writeFileSync(f, '{"timestamp":"a"}\n{"timest')
    appendMissingScans([{ timestamp: 'b' }], f)
    expect(readArchive(f).map((s) => s.timestamp)).toEqual(['a', 'b'])
  })
})

describe('달 경계(한국 시각)', () => {
  it('1월은 12-31 15:00Z부터 01-31 15:00Z 전까지', () => {
    const [a, b] = monthRange(JAN)
    expect(new Date(a).toISOString()).toBe('2026-12-31T15:00:00.000Z')
    expect(new Date(b).toISOString()).toBe('2027-01-31T15:00:00.000Z')
    expect(prevMonth(JAN)).toBe('2026-12')
    expect(() => monthRange('2027-13')).toThrow()
  })
  it('스캔을 한국 시각 달로 나눈다', () => {
    const scans = ['2026-12-31T14:59:59Z', '2026-12-31T15:00:30Z', '2027-01-31T14:59:00Z', '2027-01-31T15:00:00Z'].map((timestamp) => ({ timestamp, buy: [], sell: [] }))
    expect(rows(buildTables(JAN, src({ scans })), '스캔').map((r) => r[1])).toEqual(['2027-01-01', '2027-01-31'])
  })
  it('kst는 날짜와 시각을 나눈다', () => expect(kst('2027-01-02T12:00:56Z')).toEqual({ date: '2027-01-02', time: '21:00:56' }))
})

describe('buildTables', () => {
  const ts = '2027-01-02T12:00:56.000Z'
  it('신호와 신호 상세가 스캔ID로 이어진다', () => {
    const t = buildTables(JAN, src({
      scans: [{ timestamp: ts, buy: [{ market: 'KRW-A', korean_name: '가', price: 10, score: 5, signals: ['Stoch 과매도 (10)', '[레짐] BTC 약세 감점'] }], sell: [{ market: 'KRW-B', korean_name: '나', price: 1, score: 3, signals: ['RSI 과매수 (71)'] }], regime: { trend: 'bear', ratio: 0.03, label: '수축' } }],
      momentum: [{ timestamp: ts, picks: [{ market: 'KRW-A', korean_name: '가', price: 10, score: 7, signals: ['OBV 추세확인'] }], chase: [{ market: 'KRW-C', korean_name: '다', price: 2, score: 8, signals: [], chase: '윗꼬리 8%' }] }],
    }))
    const ids = new Set(rows(t, '스캔').map((r) => r[0]))
    expect(ids.size).toBe(2)
    expect(rows(t, '신호').map((r) => r[5])).toEqual(['매수', '매도', '추세지속', '추격주의'])
    for (const r of [...rows(t, '신호'), ...rows(t, '신호상세')]) expect(ids.has(r[0])).toBe(true)
    expect(rows(t, '신호상세').map((r) => r[3])).toEqual(['Stoch 과매도', '[레짐] BTC 약세 감점', 'RSI 과매수', 'OBV 추세확인'])
    expect(rows(t, '코인')).toEqual([['KRW-A', '가'], ['KRW-B', '나'], ['KRW-C', '다']])
  })
  it('아직 채점되지 않은 수익은 0이 아니라 빈칸이다', () => {
    const ep = { id: 'x', market: 'KRW-A', korean_name: '가', entryTs: ts, entryPrice: 10, score: 5, signals: [], ret1: 0.0123, ret3: null, ret7: null, status: 'partial', exit: { reason: 'open', ret: null } }
    const t = buildTables(JAN, src({ episodes: [ep] })), tab = t.find((x) => x.name === '매수성적'), r = tab.rows[0]
    expect(r[tab.columns.indexOf('1일 수익%')]).toBe(1.23)
    expect(r[tab.columns.indexOf('7일 수익%')]).toBe(null)
    expect(toCsv(tab.columns, tab.rows)).not.toMatch(/null|undefined|NaN/)
  })
  it('장부가 아직 없어도 표는 머리글만 갖고 만들어진다', () => {
    for (const t of buildTables(JAN, src())) expect(t.columns.length).toBeGreaterThan(1)
  })
  it('일별 표는 그날 장부·시장 평균·종가를 한 줄에 모은다', () => {
    const day = Date.parse('2027-01-02') / 864e5
    const tab = buildTables(JAN, src({ baseline: { [day]: -0.0174 }, trend: { equity: [{ day, trend: 1, hold: 2, half: 3 }], trades: [] }, majors: { 'KRW-BTC': { [day]: [90, 100] } }, scans: [{ timestamp: ts, buy: [{ market: 'KRW-A', signals: [] }], sell: [] }] })).find((x) => x.name === '일별')
    const o = Object.fromEntries(tab.columns.map((c, i) => [c, tab.rows.find((r) => r[0] === '2027-01-02')[i]]))
    expect(o).toMatchObject({ 'BTC 종가': 100, '알트 평균%': -1.74, '추세 장부': 1, '계속 보유': 2, '절반 보유': 3, '매수 신호': 1 })
  })
})

describe('signalName', () => {
  it('값만 다른 같은 신호를 하나로 묶고 이름의 숫자는 남긴다', () => {
    const same = { '⚠️업비트비중 64%': '⚠️업비트비중', '연속양봉 4봉': '연속양봉', 'Stoch 과매도 (10)': 'Stoch 과매도', '⚠️유동성 ×0.9': '⚠️유동성',
      '200봉 신고가 근접': '200봉 신고가 근접', 'EMA 20/50 데드크로스': 'EMA 20/50 데드크로스', 'MACD 3연속↑ + RSI 골디락스': 'MACD 3연속↑ + RSI 골디락스' }
    for (const [a, b] of Object.entries(same)) expect(signalName(a)).toBe(b)
  })
})

describe('toCsv', () => {
  it('쉼표·따옴표·줄바꿈을 지키고 엑셀 수식으로 읽힐 글자를 막는다', () => {
    const s = toCsv(['a', 'b'], [['x,"y"\nz', '=HYPERLINK("h")'], [-1.5, null]])
    expect(s.startsWith('\uFEFFa,b\r\n')).toBe(true)
    expect(s).toContain('"x,""y"" z","\'=HYPERLINK(""h"")"')
    expect(s).toContain('\r\n-1.5,\r\n')
  })
})

describe('slotCoverage', () => {
  it('지난 슬롯만 세고 빠진 시각을 짚는다', () => {
    const r = slotCoverage(JAN, ['2026-12-31T15:00:40Z', '2026-12-31T21:00:40Z'], Date.parse('2026-12-31T22:00:00Z'))
    expect(r).toMatchObject({ expected: 3, got: 2, missing: ['01-01 03:00'] })
  })
})

describe('writeTables', () => {
  const t = (n) => [{ name: '표', desc: '', columns: ['a', 'b'], rows: Array.from({ length: n }, (_, i) => [i, 1]) }]
  it('행이 줄어들면 기존 파일을 지킨다', () => {
    expect(writeTables(dir, t(3))).toEqual([])
    const before = readFileSync(join(dir, '표.csv'), 'utf8')
    expect(writeTables(dir, t(2))[0]).toMatch(/3행.*2행/)
    expect(readFileSync(join(dir, '표.csv'), 'utf8')).toBe(before)
    expect(writeTables(dir, t(4))).toEqual([])
    expect(existsSync(join(dir, '표.csv.tmp'))).toBe(false)
  })
})
