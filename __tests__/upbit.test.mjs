import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getMarkets, getDayCandles, getTicker, candlesToOhlcv } from '../lib/upbit.mjs'

beforeEach(() => { vi.restoreAllMocks() })
afterEach(() => { vi.restoreAllMocks() })

function mockFetch(data, ok = true) {
  global.fetch = vi.fn().mockResolvedValue({ ok, json: async () => data })
}

describe('getMarkets', () => {
  it('KRW 마켓만, 스테이블코인 제외', async () => {
    mockFetch([
      { market: 'KRW-BTC', korean_name: '비트코인' },
      { market: 'KRW-USDT', korean_name: '테더' },
      { market: 'BTC-ETH', korean_name: '이더' },
    ])
    const r = await getMarkets()
    expect(r.map((m) => m.market)).toEqual(['KRW-BTC'])
  })
})

describe('candlesToOhlcv', () => {
  it('업비트 캔들을 과거→최신 ohlcv로 변환', () => {
    const candles = [
      { trade_price: 3, high_price: 3, low_price: 2, candle_acc_trade_volume: 30 },
      { trade_price: 1, high_price: 1, low_price: 0, candle_acc_trade_volume: 10 },
    ]
    const o = candlesToOhlcv(candles)
    expect(o[0].close).toBe(1)
    expect(o[1].close).toBe(3)
  })
})

describe('getDayCandles', () => {
  it('실패 응답 시 null', async () => {
    mockFetch(null, false)
    expect(await getDayCandles('KRW-BTC')).toBeNull()
  })
})

describe('getTicker', () => {
  it('마켓 배열을 콤마로 합쳐 호출', async () => {
    mockFetch([{ market: 'KRW-BTC', trade_price: 100 }])
    const r = await getTicker(['KRW-BTC'])
    expect(r[0].trade_price).toBe(100)
  })

  // 업비트는 묶음에 모르는 마켓이 하나만 있어도 404로 전부 거절한다(상장폐지된 보유 종목이 손절 알림을 멈추던 버그).
  const upbit = (listed) => vi.fn(async (url) => {
    if (url.includes('/market/all')) return listed ? { ok: true, status: 200, json: async () => listed.map((market) => ({ market })) } : { ok: false, status: 400 }
    const asked = url.split('markets=')[1].split(',')
    if (asked.some((m) => m === 'KRW-GONE')) return { ok: false, status: 404 }
    return { ok: true, status: 200, json: async () => asked.map((market) => ({ market, trade_price: 1 })) }
  })
  it('없는 마켓이 섞이면 그것만 빼고 다시 조회한다', async () => {
    global.fetch = upbit(['KRW-BTC', 'KRW-USDT'])
    const r = await getTicker(['KRW-BTC', 'KRW-GONE', 'KRW-USDT'])
    expect(r.map((x) => x.market)).toEqual(['KRW-BTC', 'KRW-USDT'])
  })
  it('한 종목 조회나 마켓 목록도 못 받은 경우는 null', async () => {
    global.fetch = upbit(['KRW-BTC'])
    expect(await getTicker(['KRW-GONE'])).toBeNull()
    global.fetch = upbit(null)
    expect(await getTicker(['KRW-BTC', 'KRW-GONE'])).toBeNull()
  })
  it('404가 아닌 실패는 마켓 목록을 묻지 않고 null', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 400 }))
    expect(await getTicker(['KRW-BTC', 'KRW-GONE'])).toBeNull()
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
})
