// 연구 스크립트 공용: 일봉을 쪽 넘겨 받아 오래된 순 [{d, open, high, low, close, value}]로. 읽기 전용(공개 API).
import { getDayCandles, getDayCandlesBefore } from '../../../lib/upbit.mjs'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function dayHistory(market, pages = 1) {
  const raw = []
  let got = await getDayCandles(market, 200)
  for (let p = 0; got?.length; p++) {
    raw.push(...got)
    if (got.length < 200 || p + 1 >= pages) break
    await sleep(130)
    got = await getDayCandlesBefore(market, got.at(-1).candle_date_time_utc + 'Z', 200)
  }
  const seen = new Set()
  return raw.filter((c) => !seen.has(c.candle_date_time_utc) && seen.add(c.candle_date_time_utc)).reverse().map((c) => ({
    d: c.candle_date_time_kst.slice(0, 10), open: c.opening_price, high: c.high_price, low: c.low_price, close: c.trade_price, value: c.candle_acc_trade_price,
  }))
}

export const pct = (v, digits = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(digits)}%` : '-')
export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN }
