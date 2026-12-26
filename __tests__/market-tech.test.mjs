import { describe, it, expect } from 'vitest'
import { emaGap, bearEpisodes, doubleBottom, daysToCross, priceToCrossWithin, corrBeta } from '../lib/market-tech.mjs'

const ramp = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1))

describe('emaGap', () => {
  it('하락하던 가격은 e20 < e50 — 간격 음수', () => {
    const g = emaGap(ramp(200, 100, 120))
    expect(g.e20).toBeLessThan(g.e50)
    expect(g.gap).toBeLessThan(0)
  })
  it('상승이면 간격 양수', () => expect(emaGap(ramp(100, 200, 120)).gap).toBeGreaterThan(0))
})

describe('bearEpisodes — 하락배열 구간', () => {
  it('하락 뒤 상승이면 끝난 구간 1개, 진행 중 없음', () => {
    const r = bearEpisodes([...ramp(100, 100, 60), ...ramp(100, 50, 60), ...ramp(50, 150, 80)])
    expect(r.episodes).toHaveLength(1)
    expect(r.episodes[0].len).toBeGreaterThan(0)
    expect(r.episodes[0].crossVsLow).toBeGreaterThan(0) // 해제가 저점보다 위
    expect(r.current).toBeNull()
  })
  it('하락 중이면 current에 시작·일수', () => {
    const r = bearEpisodes([...ramp(100, 100, 60), ...ramp(100, 50, 60)])
    expect(r.current.days).toBeGreaterThan(0)
  })
})

describe('doubleBottom — 최근 두 저점과 목선', () => {
  const bar = (low, high = low * 1.05) => ({ low, high, close: low * 1.02 })
  it('두 저점 사이 최고가가 목선, 2차 저점 비교', () => {
    const bars = [...Array(10).fill(0).map(() => bar(120)), bar(100), bar(105), bar(110, 130), bar(108), bar(106), bar(104), bar(103), bar(102.5), bar(110), bar(112)]
    const w = doubleBottom(bars, 45, 5)
    expect(w.first.low).toBe(100)
    expect(w.second.low).toBe(102.5)
    expect(w.neck).toBe(130)
    expect(w.higherLow).toBe(true)
  })
  it('저점이 하나뿐(나머지가 붙어 있음)이면 null', () => {
    expect(doubleBottom([bar(100), bar(101), bar(102)], 45, 5)).toBeNull()
  })
  it('단순 V자(150→100→148)는 W자가 아니다 — 2차 저점이 국소 저점이 아니면 null', () => {
    const v = [...ramp(150, 100, 23), ...ramp(100, 148, 23).slice(1)].map((p) => ({ low: p, high: p * 1.01, close: p }))
    expect(doubleBottom(v, 45, 5)).toBeNull()
  })
  it('목선이 두 저점보다 3% 이상 높지 않으면(밋밋한 바닥) null', () => {
    const flat = [bar(110), bar(100, 101), bar(101, 102), bar(101, 102), bar(101, 102), bar(101, 102), bar(100.5, 101.5), bar(101, 102), bar(101, 102)]
    expect(doubleBottom(flat, 45, 5)).toBeNull()
  })
  it('목선 돌파는 마감된 봉(끝에서 두 번째) 종가로 따로 본다', () => {
    const base = [...Array(10).fill(0).map(() => bar(120)), bar(100), bar(105), bar(110, 130), bar(108), bar(106), bar(104), bar(103), bar(102.5), bar(110)]
    const live = doubleBottom([...base, { low: 112, high: 135, close: 133 }], 45, 5)
    expect(live.broken).toBe(true)
    expect(live.closedAbove).toBe(false)
    const closed = doubleBottom([...base, { low: 112, high: 135, close: 133 }, { low: 128, high: 134, close: 131 }], 45, 5)
    expect(closed.closedAbove).toBe(true)
  })
})

describe('daysToCross — 일정 추세가 이어질 때 교차까지', () => {
  it('횡보·하락이면 교차 없음(null)', () => {
    expect(daysToCross(36.8, 51.7, 32.6, 0)).toBeNull()
    expect(daysToCross(36.8, 51.7, 32.6, -0.01)).toBeNull()
  })
  it('상승이 빠를수록 빨리 교차', () => {
    const a = daysToCross(36.8, 51.7, 32.6, 0.01), b = daysToCross(36.8, 51.7, 32.6, 0.02)
    expect(a.days).toBeGreaterThan(b.days)
    expect(b.price).toBeGreaterThan(32.6)
  })
  it('이미 e20 ≥ e50이면 0일', () => expect(daysToCross(10, 9, 10, 0).days).toBe(0))
  it('현재가가 EMA50 위면 횡보만 해도 교차한다', () => expect(daysToCross(90, 100, 101, 0).days).toBeGreaterThan(0))
})

describe('priceToCrossWithin', () => {
  it('N일 안에 교차하려면 그 가격을 유지해야 한다 — 짧을수록 높다', () => {
    const p14 = priceToCrossWithin(36.8, 51.7, 14), p60 = priceToCrossWithin(36.8, 51.7, 60)
    expect(p14).toBeGreaterThan(p60)
    expect(daysToCross(36.8, 51.7, p60, 0).days).toBeLessThanOrEqual(60)
  })
})

describe('corrBeta', () => {
  it('같은 수열은 상관 1·베타 1, 두 배는 베타 2', () => {
    const x = [0.01, -0.02, 0.03, 0, -0.01]
    expect(corrBeta(x, x).corr).toBeCloseTo(1)
    expect(corrBeta(x.map((v) => v * 2), x).beta).toBeCloseTo(2)
  })
})
