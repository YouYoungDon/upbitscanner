// "오늘까지 어때" 시장 상태 보고 — BTC·ETH 추세(EMA20/50 간격·W자 목선), 스캔 시장 심리 비율 추이, 알트 시장 폭.
// 읽기 전용: data/는 읽기만, 업비트 공개 API만 호출. 정시 스캔과 겹쳐도 로그를 쓰지 않아 경합 없음.
// 사용: node scripts/research/market/market-status.mjs [--no-breadth]
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { calcRSI } from '../../../lib/indicators.mjs'
import { getMarkets } from '../../../lib/upbit.mjs'
import { emaGap, bearEpisodes, doubleBottom, daysToCross } from '../../../lib/market-tech.mjs'
import { dayHistory, sleep, pct, median, neckStatus, LIVE_NOTE } from './day-history.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const won = (v) => (v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString()}만` : String(v))

async function trend(market) {
  const bars = await dayHistory(market, 1).catch(() => [])
  if (bars.length < 60) { console.log(`\n## ${market}: 일봉 ${bars.length}개 — 추세 계산 불가(API 실패 또는 데이터 부족)`); return }
  const cl = bars.map((b) => b.close), last = cl.at(-1)
  const now = emaGap(cl), wk = emaGap(cl.slice(0, -7))
  const speed = (now.gap - wk.gap) / 7 // 하루 간격 변화(+면 좁혀짐)
  const { current } = bearEpisodes(cl)
  const w = doubleBottom(bars, 45, 5)
  console.log(`\n## ${market} ${won(last)} · 7일 ${pct(last / cl.at(-8) - 1)} · 30일 ${pct(last / cl.at(-31) - 1)}`)
  console.log(`EMA20 ${won(now.e20)} / EMA50 ${won(now.e50)} · 간격 ${pct(now.gap)} ${LIVE_NOTE} (7일 전 ${pct(wk.gap)}, 하루 ${pct(speed, 2)}p)` +
    (now.gap < 0 && speed > 0 ? ` · 이 속도면 교차까지 약 ${Math.ceil(-now.gap / speed)}일` : ''))
  if (current) {
    const s = (dr) => { const r = daysToCross(now.e20, now.e50, last, dr); return r ? `${r.days}일(${won(r.price)})` : '안 됨' }
    console.log(`하락배열 ${current.days}일째(${bars[current.start].d}~) · 가장 깊은 간격 ${pct(current.minGap)} · 종가 저점 ${won(current.low)}(${bars[current.lowI].d}) 대비 ${pct(last / current.low - 1)}`)
    console.log(`교차 시나리오: 횡보 ${s(0)} · 매일 +0.5% ${s(0.005)} · +1% ${s(0.01)} · +2% ${s(0.02)}`)
  } else console.log('하락배열 아님(EMA20 ≥ EMA50)')
  if (w) console.log(`W자: 1차 저점 ${won(w.first.low)}(${bars[w.first.i].d}) · 목선 ${won(w.neck)} · 2차 저점 ${won(w.second.low)}(${bars[w.second.i].d}, ${w.higherLow ? '더 높음' : '더 낮음'}) · ${neckStatus(w)}`)
  else console.log('W자: 최근 45일에 뚜렷한 두 바닥 없음')
}

function regimeTrend() {
  const lines = readFileSync(join(ROOT, 'data', 'scan-archive.jsonl'), 'utf8').split('\n')
  const byDay = new Map()
  for (const l of lines.slice(-200)) {
    if (!l.trim()) continue
    let s; try { s = JSON.parse(l) } catch { continue }
    if (!s.regime) continue
    const d = new Date(Date.parse(s.timestamp) + 9 * 3600_000).toISOString().slice(5, 10)
    const a = byDay.get(d) ?? []; a.push(s); byDay.set(d, a)
  }
  console.log('\n## 반등 스캔 시장 심리(매수÷매도) — 수축: BTC 하락 추세 또는 비율 < 0.3')
  for (const [d, a] of [...byDay].slice(-8)) {
    const r = a.map((s) => s.regime.ratio), b = a.map((s) => (s.buy || []).length), se = a.map((s) => (s.sell || []).length)
    console.log(`${d} · ${a.length}회 · 비율 평균 ${(r.reduce((x, y) => x + y, 0) / r.length).toFixed(2)} · 매수 ${Math.min(...b)}~${Math.max(...b)} · 매도 ${Math.min(...se)}~${Math.max(...se)} · ${[...new Set(a.map((s) => `${s.regime.trend}/${s.regime.label}`))].join(',')}`)
  }
}

async function breadth() {
  const ms = (await getMarkets()).map((m) => m.market)
  const rows = []
  for (const m of ms) {
    const bars = await dayHistory(m, 1).catch(() => [])
    await sleep(110)
    if (bars.length < 60) continue
    const cl = bars.map((b) => b.close), last = cl.at(-1)
    const ma20 = cl.slice(-20).reduce((a, b) => a + b, 0) / 20
    rows.push({ rsi: calcRSI(cl), ma20: last > ma20, ch7: last / cl.at(-8) - 1, bear: emaGap(cl).gap < 0 })
  }
  const share = (f) => `${Math.round((rows.filter(f).length / rows.length) * 100)}%`
  console.log(`\n## 알트 시장 폭(${rows.length}종목, 스테이블 제외)`)
  console.log(`20일선 위 ${share((r) => r.ma20)} · 하락배열 ${share((r) => r.bear)} · RSI<30 ${share((r) => r.rsi < 30)} · RSI>50 ${share((r) => r.rsi > 50)} · RSI 중앙 ${median(rows.map((r) => r.rsi)).toFixed(1)} · 7일 중앙 ${pct(median(rows.map((r) => r.ch7)))} · 7일 상승 ${share((r) => r.ch7 > 0)}`)
}

console.log(`# 시장 상태 — ${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')} KST`)
await trend('KRW-BTC')
await trend('KRW-ETH')
regimeTrend()
if (!process.argv.includes('--no-breadth')) await breadth()
