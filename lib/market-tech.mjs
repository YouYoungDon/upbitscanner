// 시장 상태 보고·종목 점검용 순수 계산(연구 스크립트 전용 — 스캐너·모의매매 규칙에는 쓰지 않는다).
// EMA는 indicators.mjs와 같은 정의(첫 값 시드) — btcRegime의 bear(e20<e50) 판정과 맞춘다.
import { calcEMA } from './indicators.mjs'

const K20 = 2 / 21, K50 = 2 / 51

export function emaGap(closes) {
  const e20 = calcEMA(closes, 20).at(-1), e50 = calcEMA(closes, 50).at(-1)
  return { e20, e50, gap: e20 / e50 - 1 }
}

// 하락배열(e20<e50) 구간들. warm봉 이전은 EMA가 덜 익어 건너뛴다.
// 끝난 구간: 길이·가장 깊은 간격·저점→해제 일수·해제가/저점. 진행 중이면 current.
export function bearEpisodes(closes, warm = 50) {
  const e20 = calcEMA(closes, 20), e50 = calcEMA(closes, 50)
  const episodes = []
  let ep = null
  for (let i = warm; i < closes.length; i++) {
    const bear = e20[i] < e50[i]
    if (bear) {
      ep ??= { start: i, low: closes[i], lowI: i, minGap: 0 }
      if (closes[i] < ep.low) { ep.low = closes[i]; ep.lowI = i }
      ep.minGap = Math.min(ep.minGap, e20[i] / e50[i] - 1)
    } else if (ep) {
      episodes.push({ start: ep.start, end: i, len: i - ep.start, minGap: ep.minGap, lowToCross: i - ep.lowI, crossVsLow: closes[i] / ep.low - 1 })
      ep = null
    }
  }
  const current = ep ? { start: ep.start, days: closes.length - 1 - ep.start, minGap: ep.minGap, low: ep.low, lowI: ep.lowI } : null
  return { episodes, current }
}

// 최근 lookback봉의 두 저점과 그 사이 최고가(목선).
// 1차 = 구간 최저, 2차 = 1차에서 minSep봉 이상 떨어진 국소 저점(앞뒤 k봉 중 최저) 가운데 가장 낮은 것.
// 단순 V자(2차가 국소 저점이 아님)나 목선이 두 저점보다 minRise 미만으로 높은 밋밋한 바닥이면 null.
// broken = 마지막 봉(진행 중일 수 있음) 종가 기준, closedAbove = 끝에서 두 번째(마감된) 봉 종가 기준.
// bars: [{low, high, close}] 오래된 순.
export function doubleBottom(bars, lookback = 45, minSep = 5, { k = 2, minRise = 0.03 } = {}) {
  const off = Math.max(0, bars.length - lookback)
  const w = bars.slice(off)
  if (w.length < 3) return null
  let a = 0
  for (let i = 1; i < w.length; i++) if (w[i].low < w[a].low) a = i
  const localMin = (i) => {
    for (let j = Math.max(0, i - k); j <= Math.min(w.length - 1, i + k); j++) if (j !== i && w[j].low < w[i].low) return false
    return true
  }
  let b = -1
  for (let i = 0; i < w.length; i++) if (Math.abs(i - a) >= minSep && localMin(i) && (b < 0 || w[i].low < w[b].low)) b = i
  if (b < 0) return null
  const [i1, i2] = a < b ? [a, b] : [b, a]
  let neck = -Infinity
  for (let i = i1 + 1; i < i2; i++) neck = Math.max(neck, w[i].high)
  if (!Number.isFinite(neck) || neck / Math.max(w[i1].low, w[i2].low) - 1 < minRise) return null
  const last = w.at(-1).close, prev = w.at(-2)?.close
  return {
    first: { i: off + i1, low: w[i1].low }, second: { i: off + i2, low: w[i2].low }, neck,
    higherLow: w[i2].low > w[i1].low, broken: last > neck, closedAbove: prev > neck, toNeck: neck / last - 1,
  }
}

// 오늘 EMA에서 가격이 매일 drift씩 움직이면 며칠 뒤 e20 ≥ e50이 되나(maxDays 안에 없으면 null).
export function daysToCross(e20, e50, price, drift, maxDays = 400) {
  let a = e20, b = e50, p = price
  for (let n = 0; n <= maxDays; n++) {
    if (a >= b) return { days: n, price: p }
    p *= 1 + drift
    a = p * K20 + a * (1 - K20)
    b = p * K50 + b * (1 - K50)
  }
  return null
}

// 내일부터 가격 P를 유지해 N일 안에 교차하려면 필요한 최소 P(이분 탐색).
export function priceToCrossWithin(e20, e50, n) {
  let lo = 0, hi = Math.max(e20, e50) * 10
  for (let it = 0; it < 60; it++) {
    const P = (lo + hi) / 2
    let a = e20, b = e50
    for (let j = 0; j < n; j++) { a = P * K20 + a * (1 - K20); b = P * K50 + b * (1 - K50) }
    if (a >= b) hi = P; else lo = P
  }
  return hi
}

export function corrBeta(x, y) {
  const n = Math.min(x.length, y.length)
  const mx = x.slice(0, n).reduce((s, v) => s + v, 0) / n, my = y.slice(0, n).reduce((s, v) => s + v, 0) / n
  let cov = 0, vx = 0, vy = 0
  for (let i = 0; i < n; i++) { cov += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2 }
  return { corr: cov / Math.sqrt(vx * vy), beta: cov / vy }
}
