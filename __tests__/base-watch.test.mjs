import { describe, it, expect } from 'vitest'
import { isEligible, baseShape, dayRecord, missingDays, watchOutcome } from '../lib/base-watch.mjs'

const D = 20820
// 180일: 앞부분 고점 300 → 하락 → 저점 90 → 마지막 30일 100 근처 횡보
const mk = (over = {}, last = D) => Array.from({ length: 200 }, (_, i) => {
  const k = 199 - i // 마지막 봉에서 며칠 전
  const c = k > 150 ? 300 : k > 60 ? 200 : k > 40 ? 90 : 100
  return { time: (last - k) * 86400, open: c, close: c, high: c * 1.05, low: c * 0.95, tradeValue: 1e9, ...(over[k] ?? {}) }
})

describe('isEligible', () => {
  it('needs 180 unbroken days and a 20-day median turnover of 5억', () => {
    expect(isEligible(mk(), D)).toBe(true)
    expect(isEligible(mk().slice(-179), D)).toBe(false)
    expect(isEligible(mk().filter((_, i) => i !== 100), D)).toBe(false)
    expect(isEligible(mk().map((b) => ({ ...b, tradeValue: 4.9e8 })), D)).toBe(false)
  })
})

describe('baseShape', () => {
  it('finds a quiet base', () => { expect(baseShape(mk())).toMatchObject({ range: expect.any(Number) }) })
  it('rejects a range above 30%', () => { expect(baseShape(mk({ 20: { high: 95 * 1.31 } }))).toBeNull() })
  it('rejects a coin less than 50% below its 180-day high', () => {
    expect(baseShape(mk().map((b) => ({ ...b, high: Math.min(b.high, 190) })))).toBeNull()
  })
  it('rejects a new low inside the last 15 days', () => {
    expect(baseShape(mk({ 14: { low: 85 } }))).toBeNull()
    expect(baseShape(mk({ 15: { low: 85 } }))).not.toBeNull() // 15일 전은 앞 구간
  })
})

describe('dayRecord', () => {
  const all = { 'KRW-AAA': mk(), 'KRW-BBB': mk().map((b) => ({ ...b, tradeValue: 1e7 })) }
  it('stores every price, eligible coins and hits', () => {
    const r = dayRecord(all, D, [])
    expect(Object.keys(r.px)).toEqual(['KRW-AAA', 'KRW-BBB'])
    expect(r.eligible).toEqual(['KRW-AAA'])
    expect(r.hits.map((h) => h.market)).toEqual(['KRW-AAA'])
    expect(r.complete).toBe(true)
  })
  it('records the same coin once per 30 days', () => {
    expect(dayRecord(all, D, [{ day: D - 30, hits: [{ market: 'KRW-AAA' }] }]).hits).toHaveLength(0)
    expect(dayRecord(all, D, [{ day: D - 31, hits: [{ market: 'KRW-AAA' }] }]).hits).toHaveLength(1)
  })
  it('marks a day incomplete when a coin could not be fetched', () => {
    expect(dayRecord({ ...all, 'KRW-CCC': null }, D, []).complete).toBe(false)
  })
})

describe('missingDays', () => {
  it('fills the gap since the last record but starts with one day', () => {
    expect(missingDays([], D)).toEqual([D])
    expect(missingDays([{ day: D - 3 }], D)).toEqual([D - 2, D - 1, D])
    expect(missingDays([{ day: D }], D)).toEqual([])
  })
})

describe('watchOutcome', () => {
  const line = (day, px, extra = {}) => ({ day, complete: true, px, eligible: ['A', 'B'], hits: [], ...extra })
  it('measures next open to the open 28 days later against the eligible mean', () => {
    const recs = [line(D, { A: [1, 1], B: [1, 1] }, { hits: [{ market: 'A' }] }), line(D + 1, { A: [100, 1], B: [100, 1] }), line(D + 29, { A: [120, 1], B: [100, 1] })]
    const o = watchOutcome(recs)
    expect(o.n).toBe(1)
    expect(o.mean).toBeCloseTo(0.2 - 0.1)
    expect(o.verdict).toBe('running')
  })
  it('uses the last traded close for a delisted coin and skips unfinished or incomplete days', () => {
    const recs = [line(D, { A: [1, 1], B: [1, 1] }, { hits: [{ market: 'A' }] }), line(D + 1, { A: [100, 50], B: [100, 100] }), line(D + 29, { B: [100, 1] })]
    expect(watchOutcome(recs).mean).toBeCloseTo(-0.5 - -0.25)
    expect(watchOutcome(recs.slice(0, 2)).n).toBe(0)
    expect(watchOutcome([{ ...recs[0], complete: false }, ...recs.slice(1)]).n).toBe(0)
  })
})
