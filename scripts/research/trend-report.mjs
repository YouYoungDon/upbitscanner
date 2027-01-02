// 추세 보유 장부·바닥 다지기 관찰 보고서(읽기 전용, API 호출 없음): npm run trend:report
import { readTrendState } from '../../lib/trend-file.mjs'
import { TREND, evaluateTrend } from '../../lib/trend-hold.mjs'
import { WATCH, readWatchRecords, watchOutcome } from '../../lib/base-watch.mjs'

const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '-' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
const date = (d) => new Date(d * 86400_000).toISOString().slice(0, 10)
const KO = { running: '⏳ 진행 중', pass: '✅ 통과 — 소액 실전을 논의할 자격', fail: '⛔ 실패 — 규칙 접기', open: '⏸ 미결 — 730일까지 한 번 연장', expired: '⏹ 730일에도 미결 — 접기' }

const st = await readTrendState().catch((e) => { console.log(`⚠️ ${e.message}`); return null })
if (!st) process.exitCode = 1
else {
  const e = evaluateTrend(st), sells = st.trades.filter((t) => t.side === 'sell')
  console.log(`[추세 보유] 시작 ${date(st.startDay)} · ${e.day}일째 / ${TREND.EVAL_DAYS}일 · 기록 ${st.equity.length}일 · ${KO[e.verdict]}`)
  for (const [k, n] of [['trend', '추세 보유'], ['hold', '계속 보유'], ['half', '절반 보유']]) console.log(`  ${n}: 수익 ${pct(e[k].ret)} · 최대 낙폭 -${(e[k].mdd * 100).toFixed(1)}%`)
  console.log(`  기준: 낙폭 ≤ 계속 보유의 ${TREND.DD_RATIO}배 · 수익 > 절반 보유 · 수익 > 0%`)
  console.log(`  매매 ${st.trades.length}건 · 청산 ${sells.length}건 중 이익 ${sells.filter((t) => t.net > 0).length}건 · 놓친 구간 ${st.missed.length}건`)
  for (const m of TREND.MARKETS) { const s = st.signals[m]; console.log(`  ${m}: ${st.books.trend[m].qty > 0 ? '보유' : '현금'}${s ? ` · ${date(s.day)} 종가 ${s.close.toLocaleString()} / EMA50 ${Math.round(s.ema).toLocaleString()}` : ''}`) }
}
const recs = await readWatchRecords()
if (!recs.length) console.log('\n바닥 다지기 관찰: 기록 없음')
else {
  const o = watchOutcome(recs)
  console.log(`\n[바닥 다지기 관찰 — 매수 신호 아님] ${date(recs[0].day)}~${date(recs.at(-1).day)} · ${recs.length}일(불완전 ${recs.filter((r) => !r.complete).length}일)`)
  console.log(`  28일 결과 ${o.n}건 · 기록일 ${o.days}/${WATCH.MIN_DAYS}일 · 대상 평균 대비 ${pct(o.mean, 2)} (t ${o.t?.toFixed(2) ?? '-'} / 겹침 보정 ${o.tHac?.toFixed(2) ?? '-'}) · 대기 ${o.pending}건`)
  console.log(`  ▶ ${{ running: '⏳ 진행 중', works: '✅ 의미 있음', 'no-signal': '⏹ 매수 신호로 쓰지 않음' }[o.verdict]}`)
}
