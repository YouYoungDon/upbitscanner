// 보유 포지션 손절선 도달 알림(3시간 스캔마다). 시세를 못 받거나 전송이 실패하면 조용히 넘기지 않고 로그에 남긴다.
import { evalPositions } from './positions.mjs'

// send가 없으면(텔레그램 미설정) 콘솔에만 남긴다.
export async function runPositionAlerts(positions, { getTicker, send, log = console.log, error = console.error }) {
  if (!positions.length) return
  const rows = await getTicker(positions.map((p) => p.market)) || []
  const evaluated = evalPositions(positions, Object.fromEntries(rows.map((t) => [t.market, t.trade_price])))
  const missing = evaluated.filter((p) => p.price == null)
  if (missing.length) error('⚠️ 보유 종목 시세 없음 — 손절선 확인 못 함:', missing.map((p) => `${p.korean_name}(${p.market})`).join(', '))
  const hit = evaluated.filter((p) => p.hitSL)
  if (!hit.length) return
  log('⚠️ 손절선 도달:', hit.map((p) => `${p.korean_name}(${p.price}≤${p.stopLoss})`).join(', '))
  if (!send) return
  const lines = hit.map((p) => `• ${p.korean_name}(${p.market.replace('KRW-', '')}) ${p.price} ≤ SL ${p.stopLoss} (${p.plPct}%)`)
  if (!(await send(`⚠️ 손절선 도달\n\n${lines.join('\n')}`))) error('❌ 손절 알림 전송 실패 — 다음 스캔에서 다시 보냅니다')
}
