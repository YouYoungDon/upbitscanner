import { describe, it, expect } from 'vitest'
import { summarizeTrades } from '../lib/paper-summary.mjs'

const DAY = 86400_000
const trade = (o) => ({ market: 'KRW-A', korean_name: 'A', entryPrice: 100, exitPrice: 112, net: 0.1189, pnl: 5947, exitType: 'tp', ...o })

describe('summarizeTrades', () => {
  it('reports the plain per-trade mean separately from the entry-day mean', () => {
    // day 0: two winners, day 1: one loser → trade mean +3.84%, entry-day mean (11.89 - 12.26)/2
    const rows = [
      trade({ entryAt: 0, exitAt: DAY }),
      trade({ entryAt: 1000, exitAt: DAY }),
      trade({ entryAt: DAY + 5, exitAt: 2 * DAY, net: -0.1226, pnl: -6135, exitType: 'sl' }),
    ]
    const s = summarizeTrades(rows, {})
    expect(s.n).toBe(3)
    expect(s.tradeMean).toBeCloseTo((0.1189 * 2 - 0.1226) / 3, 6)
    expect(s.dayMean).toBeCloseTo((0.1189 - 0.1226) / 2, 6)
    expect(s.days).toBe(2)
    expect(s.win).toBeCloseTo(2 / 3, 6)
    expect(s.pnl).toBe(5947 * 2 - 6135)
    expect(s.byType).toEqual({ tp: 2, sl: 1 })
  })

  it('returns n 0 for no trades', () => {
    expect(summarizeTrades([], {}).n).toBe(0)
  })
})
