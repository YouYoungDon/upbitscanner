import { describe, it, expect } from 'vitest'
import { TREND, trendSignal, stepTrend, evaluateTrend, isDoneToday, trendView } from '../lib/trend-hold.mjs'

const DAY = 86400_000
const D = 20820 // UTC 일 번호
const at = (d, h = 0.1) => d * DAY + h * 3600_000
const bars = (closes, lastDay) => closes.map((c, i) => ({ time: (lastDay - closes.length + 1 + i) * 86400, open: c, high: c, low: c, close: c }))
const ob = (px) => ({ asks: [{ price: px, size: 1e9 }], bids: [{ price: px, size: 1e9 }] })
const sig = (day, on) => ({ day, close: 1, ema: 1, on })
const both = (day, b, e) => ({ 'KRW-BTC': sig(day, b), 'KRW-ETH': sig(day, e) })
const books = (b = 100, e = 10) => ({ 'KRW-BTC': ob(b), 'KRW-ETH': ob(e) })

describe('trendSignal', () => {
  it('is on only when the confirmed close is strictly above EMA50', () => {
    expect(trendSignal(bars([...Array(199).fill(100), 110], D - 1), at(D)).on).toBe(true)
    expect(trendSignal(bars([...Array(199).fill(100), 90], D - 1), at(D)).on).toBe(false)
    expect(trendSignal(bars(Array(200).fill(100), D - 1), at(D)).on).toBe(false) // 같으면 현금
  })
  it('ignores the in-progress bar', () => {
    const r = trendSignal(bars([...Array(198).fill(100), 90, 500], D), at(D))
    expect(r.day).toBe(D - 1)
    expect(r.on).toBe(false)
  })
  it('returns null when yesterday is missing, history is short or the fetch failed', () => {
    expect(trendSignal(bars(Array(200).fill(100), D - 2), at(D))).toBeNull()
    expect(trendSignal(bars(Array(100).fill(100), D - 1), at(D))).toBeNull()
    expect(trendSignal(null, at(D))).toBeNull()
  })
})

describe('stepTrend', () => {
  it('does not start until both control books can be filled', () => {
    const r = stepTrend(null, { signals: both(D - 1, true, true), orderbooks: { 'KRW-BTC': ob(100) }, now: at(D) })
    expect(r.state).toBeNull()
  })
  it('starts three books together; trend stays in cash when signals are off', () => {
    const { state } = stepTrend(null, { signals: both(D - 1, false, false), orderbooks: books(), now: at(D) })
    expect(state.books.trend['KRW-BTC']).toMatchObject({ cash: 5_000_000, qty: 0 })
    expect(state.books.hold['KRW-BTC'].qty).toBeGreaterThan(0)
    expect(state.books.half.reserve).toBe(5_000_000)
    expect(state.startDay).toBe(D)
    expect(state.equity).toHaveLength(1)
    expect(state.equity[0].trend).toBe(10_000_000)
    expect(state.equity[0].hold).toBeLessThan(10_000_000) // 수수료
  })
  it('trades once per day however often it runs', () => {
    const a = stepTrend(null, { signals: both(D - 1, true, false), orderbooks: books(), now: at(D) })
    expect(a.trades).toHaveLength(1)
    const b = stepTrend(a.state, { signals: both(D - 1, true, false), orderbooks: books(200), now: at(D, 3) })
    expect(b.trades).toHaveLength(0)
    expect(b.state.equity).toHaveLength(1)
    expect(isDoneToday(b.state, at(D, 3))).toBe(true)
  })
  it('charges the fee on both sides', () => {
    const a = stepTrend(null, { signals: both(D - 1, true, false), orderbooks: books(), now: at(D) })
    const b = stepTrend(a.state, { signals: both(D, false, false), orderbooks: books(), now: at(D + 1) })
    const f = TREND.FEE
    expect(b.state.books.trend['KRW-BTC'].cash).toBeCloseTo(5_000_000 * (1 - f) / (1 + f), 2)
    expect(b.trades[0]).toMatchObject({ side: 'sell', market: 'KRW-BTC' })
    expect(b.trades[0].net).toBeLessThan(0)
  })
  it('one coin failing leaves it unchanged and lets the next try finish it', () => {
    const s0 = stepTrend(null, { signals: both(D - 1, false, false), orderbooks: books(), now: at(D) }).state
    const a = stepTrend(s0, { signals: { 'KRW-BTC': sig(D, true), 'KRW-ETH': null }, orderbooks: books(), now: at(D + 1) })
    expect(a.trades.map((t) => t.market)).toEqual(['KRW-BTC'])
    expect(isDoneToday(a.state, at(D + 1))).toBe(false)
    const b = stepTrend(a.state, { signals: both(D, true, true), orderbooks: books(), now: at(D + 1, 0.6) })
    expect(b.trades.map((t) => t.market)).toEqual(['KRW-ETH'])
    expect(b.state.equity.filter((e) => e.day === D + 1)).toHaveLength(1)
  })
  it('does not trade on a thin orderbook', () => {
    const s0 = stepTrend(null, { signals: both(D - 1, false, false), orderbooks: books(), now: at(D) }).state
    const thin = { ...books(), 'KRW-BTC': { asks: [{ price: 100, size: 1 }], bids: [{ price: 100, size: 1 }] } }
    const r = stepTrend(s0, { signals: both(D, true, false), orderbooks: thin, now: at(D + 1) })
    expect(r.trades).toHaveLength(0)
    expect(r.state.books.trend['KRW-BTC'].qty).toBe(0)
    expect(isDoneToday(r.state, at(D + 1))).toBe(false)
  })
  it('records skipped days and does not mutate its input', () => {
    const s0 = stepTrend(null, { signals: both(D - 1, false, false), orderbooks: books(), now: at(D) }).state
    const copy = JSON.stringify(s0)
    const r = stepTrend(s0, { signals: both(D + 2, true, false), orderbooks: books(), now: at(D + 3) })
    expect(JSON.stringify(s0)).toBe(copy)
    expect(r.state.missed).toContainEqual({ market: 'KRW-BTC', from: D, to: D + 1 })
  })
})

describe('evaluateTrend', () => {
  // [추세, 계속, 절반] 평가금(만 원) 경로 → 상태
  const st = (path, days = 365) => ({
    startDay: D, equity: path.map(([trend, hold, half], i) => ({ day: D + Math.round(i * days / (path.length - 1)), trend: trend * 1e4, hold: hold * 1e4, half: half * 1e4 })),
  })
  const S = [1000, 1000, 1000]
  it('gives no conclusion before day 365', () => {
    expect(evaluateTrend(st([S, [1300, 500, 750]], 364)).verdict).toBe('running')
  })
  it('passes only when all three conditions hold', () => {
    expect(evaluateTrend(st([S, [925, 900, 950], [1100, 1000, 1000]])).verdict).toBe('pass') // 낙폭 7.5% = 0.75 × 10%
    expect(evaluateTrend(st([S, [920, 900, 950], [1100, 1000, 1000]])).verdict).toBe('open') // 8% > 7.5%
    expect(evaluateTrend(st([S, [950, 900, 950], [1100, 1000, 1100]])).verdict).toBe('open') // 절반 보유와 같음
  })
  it('never passes an always-cash book', () => {
    expect(evaluateTrend(st([S, [1000, 500, 750], [1000, 600, 800]])).verdict).toBe('open')
  })
  it('fails on an equal drawdown or a gap above 10%p', () => {
    expect(evaluateTrend(st([S, [900, 900, 950], [1100, 1000, 1000]])).verdict).toBe('fail')
    expect(evaluateTrend(st([S, [1000, 900, 950], [1000, 1300, 1101]])).verdict).toBe('fail')
  })
  it('extends an open result once, then expires', () => {
    expect(evaluateTrend(st([S, [1000, 500, 750], [1000, 600, 800]], 500)).verdict).toBe('open')
    expect(evaluateTrend(st([S, [1000, 500, 750], [1000, 600, 800]], 730)).verdict).toBe('expired')
  })
  it('keeps the day-365 conclusion when later data differs', () => {
    const s = st([S, [950, 900, 950], [1100, 1000, 1000]])
    s.equity.push({ day: D + 400, trend: 1e6, hold: 2e7, half: 2e7 })
    expect(evaluateTrend(s).verdict).toBe('pass')
  })
})

describe('trendView', () => {
  it('is empty before the start and marks books to live prices after it', () => {
    expect(trendView(null, {}).empty).toBe(true)
    const { state } = stepTrend(null, { signals: both(D - 1, true, false), orderbooks: books(), now: at(D) })
    const v = trendView(state, { 'KRW-BTC': 200, 'KRW-ETH': 10 })
    expect(v.books.trend.ret).toBeCloseTo(0.5, 2)
    expect(v.coins.find((c) => c.market === 'KRW-BTC')).toMatchObject({ holding: true })
    expect(v.coins.find((c) => c.market === 'KRW-BTC').ret).toBeCloseTo(1, 2)
  })
})
