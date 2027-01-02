const BASE = 'https://api.upbit.com/v1'
const STABLES = new Set(['USDT', 'USDC', 'DAI', 'USD1', 'TUSD', 'BUSD'])

// 429/5xx/네트워크 오류 시 지수 백오프 재시도 (4xx는 즉시 포기 — 잘못된 요청).
async function get(url, retries = 2, onStatus) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
      if (r.ok) return await r.json()
      onStatus?.(r.status)
      if (attempt >= retries || (r.status < 500 && r.status !== 429)) return null
    } catch {
      if (attempt >= retries) return null
    }
    await new Promise((res) => setTimeout(res, 300 * (attempt + 1)))
  }
}

export async function getMarkets() {
  // isDetails=true → market_event(투자유의/주의) 플래그 포함
  const all = await get(`${BASE}/market/all?isDetails=true`)
  if (!all) return []
  return all
    .filter((m) => {
      if (!m.market.startsWith('KRW-')) return false
      const sym = m.market.split('-')[1]
      return !STABLES.has(sym)
    })
    .map((m) => {
      const ev = m.market_event || {}
      const caution = ev.caution && Object.values(ev.caution).some(Boolean)
      return { ...m, warning: !!ev.warning, caution: !!caution }
    })
}

export async function getDayCandles(market, count = 200) {
  return get(`${BASE}/candles/days?market=${market}&count=${count}`)
}

// 특정 시점(toIso, ISO8601) 이전 일봉 (시간별 적중률 계산용)
export async function getDayCandlesBefore(market, toIso, count = 1) {
  return get(`${BASE}/candles/days?market=${market}&count=${count}&to=${encodeURIComponent(toIso)}`)
}

// 분봉 (멀티 타임프레임용, unit=240 → 4시간봉)
// to(ISO, 선택): 그 시각 이전 캔들까지. 없으면 최신부터.
export async function getMinuteCandles(market, unit = 240, count = 60, to) {
  const toQ = to ? `&to=${encodeURIComponent(to)}` : ''
  return get(`${BASE}/candles/minutes/${unit}?market=${encodeURIComponent(market)}&count=${count}${toQ}`)
}

// 업비트는 묶음에 모르는 마켓(상장폐지 등)이 하나만 있어도 404로 전부 거절한다.
// 그때는 지금 상장된 것만 추려 한 번 더 조회한다 — 빠진 마켓은 결과에 없다.
export async function getTicker(markets) {
  const list = Array.isArray(markets) ? markets : String(markets).split(',')
  const fetchRows = (codes, onStatus) => get(`${BASE}/ticker?markets=${codes.join(',')}`, 2, onStatus)
  let status
  const rows = await fetchRows(list, (s) => { status = s })
  if (rows || status !== 404 || list.length < 2) return rows
  const listed = new Set((await get(`${BASE}/market/all`) || []).map((m) => m.market))
  const known = list.filter((m) => listed.has(m))
  return known.length && known.length < list.length ? fetchRows(known) : null
}

// 호가창(최대 15단계) → { [market]: { asks:[{price,size}], bids:[{price,size}] } }. 모의매매 체결용.
export async function getOrderbook(markets) {
  const list = Array.isArray(markets) ? markets.join(',') : markets
  const rows = await get(`${BASE}/orderbook?markets=${encodeURIComponent(list)}`)
  if (!Array.isArray(rows)) return null
  const out = {}
  for (const r of rows) {
    const u = r.orderbook_units || []
    out[r.market] = {
      asks: u.map((x) => ({ price: x.ask_price, size: x.ask_size })),
      bids: u.map((x) => ({ price: x.bid_price, size: x.bid_size })),
    }
  }
  return out
}

export function candlesToOhlcv(candles) {
  return [...candles].reverse().map((c) => ({
    time: c.candle_date_time_utc ? Math.floor(new Date(c.candle_date_time_utc + 'Z').getTime() / 1000) : undefined,
    open: c.opening_price,
    close: c.trade_price,
    high: c.high_price,
    low: c.low_price,
    volume: c.candle_acc_trade_volume,
    tradeValue: c.candle_acc_trade_price,
  }))
}
