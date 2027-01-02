import { describe, it, expect, vi } from 'vitest'
import { runPositionAlerts } from '../lib/position-alerts.mjs'

const held = [
  { market: 'KRW-SHIB', korean_name: '시바이누', entry: 0.005, stopLoss: 0.0038 },
  { market: 'KRW-GONE', korean_name: '사라진코인', entry: 10, stopLoss: 5 },
]
const mk = (rows, over = {}) => ({
  getTicker: vi.fn(async () => rows), send: vi.fn(async () => true),
  log: vi.fn(), error: vi.fn(), ...over,
})
const text = (fn) => fn.mock.calls.map((c) => c.join(' ')).join('\n')

describe('runPositionAlerts', () => {
  it('보유가 없으면 조회하지 않는다', async () => {
    const d = mk([])
    await runPositionAlerts([], d)
    expect(d.getTicker).not.toHaveBeenCalled()
  })
  it('손절선에 닿으면 보낸다 — 한 종목 시세가 없어도 나머지는 알린다', async () => {
    const d = mk([{ market: 'KRW-SHIB', trade_price: 0.0037 }])
    await runPositionAlerts(held, d)
    expect(d.send).toHaveBeenCalledTimes(1)
    expect(d.send.mock.calls[0][0]).toContain('시바이누(SHIB) 0.0037 ≤ SL 0.0038')
    expect(text(d.error)).toContain('사라진코인')
  })
  it('시세 조회가 통째로 실패하면 기록을 남긴다', async () => {
    const d = mk(null)
    await runPositionAlerts(held, d)
    expect(d.send).not.toHaveBeenCalled()
    expect(text(d.error)).toMatch(/시바이누.*사라진코인/)
  })
  it('전송이 실패하면 기록을 남긴다', async () => {
    const d = mk([{ market: 'KRW-SHIB', trade_price: 0.0037 }, { market: 'KRW-GONE', trade_price: 9 }], { send: vi.fn(async () => false) })
    await runPositionAlerts(held, d)
    expect(text(d.error)).toContain('손절 알림 전송 실패')
  })
  it('손절선 위면 조용하다', async () => {
    const d = mk([{ market: 'KRW-SHIB', trade_price: 0.004 }, { market: 'KRW-GONE', trade_price: 9 }])
    await runPositionAlerts(held, d)
    expect(d.send).not.toHaveBeenCalled()
    expect(d.error).not.toHaveBeenCalled()
  })
})
