// 추세 보유 모의 장부 — BTC·ETH를 절반씩, 확정 일봉 종가가 EMA50 위일 때만 보유한다(순수 함수).
// 설계·사전 등록 기준: docs/superpowers/specs/2027-01-01-trend-hold-design.md. 시작한 뒤에는 TREND와 evaluateTrend를 바꾸지 않는다.
// 대조 장부 둘: hold = 첫날 사서 계속 보유, half = 절반만 사서 계속 보유(추세 규칙의 평균 투자 비중이 51%라 "덜 투자한 효과"를 가려낸다).
import { calcEMA } from './indicators.mjs'
import { confirmedOhlcvAsOf } from './ohlcv.mjs'
import { vwapFill } from './paper.mjs'

const DAY = 86400_000
export const utcDay = (ms) => Math.floor(ms / DAY)

export const TREND = {
  MARKETS: ['KRW-BTC', 'KRW-ETH'],
  EMA: 50,
  MIN_BARS: 150, // EMA50이 초기값 영향에서 벗어나는 길이(200개면 전체 이력과 신호가 3,956번 중 2번만 달랐다)
  FEE: 0.0005,
  START_CASH: 10_000_000,
  EVAL_DAYS: 365,
  DD_RATIO: 0.75, // 통과: 낙폭 ≤ 계속 보유의 0.75배
  FAIL_GAP: 0.10, // 실패: 절반 보유보다 10%p 넘게 낮음
}
const EPS = 1e-9

// 일봉(ohlcv, 오래된→최신) → 어제 확정봉 기준 신호. 어제 봉이 없으면 null(오래된 봉으로 매매하지 않는다).
export function trendSignal(ohlcv, now) {
  const bars = confirmedOhlcvAsOf(ohlcv, now)
  if (bars.length < TREND.MIN_BARS) return null
  const last = bars.at(-1), day = Math.floor(last.time / 86400)
  if (day !== utcDay(now) - 1) return null
  const ema = calcEMA(bars.map((b) => b.close), TREND.EMA).at(-1)
  return Number.isFinite(ema) ? { day, close: last.close, ema, on: last.close > ema } : null
}

const buy = (ob, cash) => {
  const f = vwapFill(ob?.asks, { krw: cash / (1 + TREND.FEE) })
  return f.filled ? f : null
}
const bid = (ob) => ob?.bids?.[0]?.price ?? null

function start(orderbooks, now) {
  const slot = TREND.START_CASH / TREND.MARKETS.length
  const books = { trend: {}, hold: {}, half: { reserve: TREND.START_CASH / 2 } }
  for (const m of TREND.MARKETS) {
    const full = buy(orderbooks?.[m], slot), part = buy(orderbooks?.[m], slot / 2)
    if (!full || !part || bid(orderbooks[m]) == null) return null // 세 장부를 같은 시각에 시작할 수 있을 때만
    books.trend[m] = { cash: slot, qty: 0 }
    books.hold[m] = { cash: 0, qty: full.qty }
    books.half[m] = { cash: 0, qty: part.qty }
  }
  return { version: 1, rules: TREND, startedAt: new Date(now).toISOString(), startDay: utcDay(now), lastDay: {}, signals: {}, books, trades: [], missed: [], equity: [] }
}

const bookValue = (book, priceOf) => (book.reserve ?? 0) + TREND.MARKETS.reduce((s, m) => s + book[m].cash + book[m].qty * priceOf(m), 0)

// 한 번 실행. signals[m] = trendSignal 결과(null = 이번엔 건너뜀). 같은 확정봉은 한 번만 처리한다. 입력 상태는 바꾸지 않는다.
export function stepTrend(prev, { signals, orderbooks, now }) {
  const state = prev ? structuredClone(prev) : start(orderbooks, now)
  const trades = []
  if (!state) return { state: null, trades }
  for (const m of TREND.MARKETS) {
    const s = signals?.[m], ob = orderbooks?.[m], last = state.lastDay[m]
    if (!s || (last != null && s.day <= last)) continue
    const pos = state.books.trend[m]
    if (s.on && pos.qty === 0) {
      const f = buy(ob, pos.cash)
      if (!f) continue // 처리하지 않은 채로 두면 다음 시도가 이어받는다
      trades.push({ at: now, market: m, side: 'buy', price: f.price, qty: f.qty, krw: pos.cash, signalDay: s.day })
      Object.assign(pos, { entryPrice: f.price, entryAt: now, entryCost: pos.cash, qty: f.qty, cash: 0 })
    } else if (!s.on && pos.qty > 0) {
      const f = vwapFill(ob?.bids, { qty: pos.qty })
      if (!f.filled) continue
      const cash = f.krw * (1 - TREND.FEE)
      trades.push({ at: now, market: m, side: 'sell', price: f.price, qty: pos.qty, krw: cash, net: cash / pos.entryCost - 1, signalDay: s.day })
      state.books.trend[m] = { cash, qty: 0 }
    }
    if (last != null && s.day > last + 1) state.missed.push({ market: m, from: last + 1, to: s.day - 1 })
    state.lastDay[m] = s.day
    state.signals[m] = { day: s.day, close: s.close, ema: s.ema, on: s.on }
  }
  state.trades.push(...trades)
  const today = utcDay(now)
  if (state.equity.at(-1)?.day !== today && TREND.MARKETS.every((m) => bid(orderbooks?.[m]) != null)) {
    const px = (m) => bid(orderbooks[m])
    state.equity.push({ day: today, at: now, ...Object.fromEntries(Object.entries(state.books).map(([k, b]) => [k, Math.round(bookValue(b, px))])) })
  }
  state.lastRun = new Date(now).toISOString()
  return { state, trades }
}

export const isDoneToday = (state, now) =>
  !!state && state.equity.at(-1)?.day === utcDay(now) && TREND.MARKETS.every((m) => state.lastDay[m] === utcDay(now) - 1)

// 평가금 기록 → 수익·최대 낙폭(원금부터, 낙폭은 양수)
function perf(points, key) {
  let peak = TREND.START_CASH, dd = 0
  for (const p of points) { peak = Math.max(peak, p[key]); dd = Math.max(dd, 1 - p[key] / peak) }
  return { ret: (points.at(-1)?.[key] ?? TREND.START_CASH) / TREND.START_CASH - 1, mdd: dd }
}

const conclude = ({ trend, hold, half }) => {
  if (trend.mdd >= hold.mdd - EPS || trend.ret < half.ret - TREND.FAIL_GAP - EPS) return 'fail'
  if (trend.mdd <= TREND.DD_RATIO * hold.mdd + EPS && trend.ret > half.ret + EPS && trend.ret > EPS) return 'pass'
  return 'open'
}

// 사전 등록 평가: 365일째에 한 번, 미결이면 730일 전체로 한 번 더. 결론은 그 시점까지의 기록으로만 내서 나중에 뒤집히지 않는다.
// verdict: running(365일 전) | pass | fail | open(연장 중) | expired(730일에도 미결)
export function evaluateTrend(state) {
  const eq = state?.equity ?? [], day = eq.length ? eq.at(-1).day - state.startDay : 0
  const upTo = (n) => {
    const pts = eq.filter((p) => p.day <= state.startDay + n)
    return { trend: perf(pts, 'trend'), hold: perf(pts, 'hold'), half: perf(pts, 'half') }
  }
  const n = TREND.EVAL_DAYS
  if (day < n) return { verdict: 'running', day, ...upTo(n) }
  const first = upTo(n), v = conclude(first)
  if (v !== 'open') return { verdict: v, day, ...first }
  const all = upTo(2 * n)
  if (day < 2 * n) return { verdict: 'open', day, ...all }
  const v2 = conclude(all)
  return { verdict: v2 === 'open' ? 'expired' : v2, day, ...all }
}

// 화면·봇용 묶음. priceOf에 없는 코인은 마지막 확정 종가로 매긴다.
export function trendView(state, priceOf = {}, watch = null) {
  if (!state) return { empty: true, watch }
  const px = (m) => priceOf[m] ?? state.signals[m]?.close ?? state.books.trend[m].entryPrice ?? 0
  const pricesMissing = TREND.MARKETS.some((m) => priceOf[m] == null)
  const ev = evaluateTrend(state)
  const books = Object.fromEntries(Object.entries(state.books).map(([k, b]) => {
    const equity = pricesMissing ? state.equity.at(-1)?.[k] ?? TREND.START_CASH : bookValue(b, px)
    return [k, { equity, ret: equity / TREND.START_CASH - 1, mdd: ev[k].mdd }]
  }))
  const coins = TREND.MARKETS.map((m) => {
    const p = state.books.trend[m], price = priceOf[m] ?? null
    return { market: m, price, holding: p.qty > 0, cash: p.cash, entryPrice: p.entryPrice ?? null, entryAt: p.entryAt ?? null,
      ret: p.qty > 0 && price != null ? price / p.entryPrice - 1 : null, signal: state.signals[m] ?? null }
  })
  return { startedAt: state.startedAt, lastRun: state.lastRun, startCash: TREND.START_CASH, evalDays: TREND.EVAL_DAYS, pricesMissing,
    verdict: ev.verdict, day: ev.day, books, coins, trades: [...state.trades].reverse(), missed: state.missed, equity: state.equity, watch }
}

// 장부·관찰 목록 + 현재가 → trendView. 대시보드(/api/paper)와 봇(/모의)이 같이 쓴다.
// 장부를 못 읽으면 { error } — "시작 전"으로 보이면 복구할 일을 기다릴 일로 오해한다. 관찰 기록의 실패는 watch.error로만 알린다.
export async function loadTrendView({ readState, readWatch, getTicker }) {
  let state
  try { state = await readState() } catch (e) { return { error: e.message } }
  const watch = await Promise.resolve().then(() => readWatch?.()).catch((e) => ({ error: e.message })) ?? null
  if (!state) return trendView(null, {}, watch)
  const t = await getTicker(TREND.MARKETS)
  return trendView(state, Object.fromEntries((Array.isArray(t) ? t : []).map((x) => [x.market, x.trade_price])), watch)
}
