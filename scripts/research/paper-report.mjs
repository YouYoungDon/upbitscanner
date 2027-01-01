// 모의매매 판정 리포트 — 점검일(2026-11-05 무렵)에 실행: node scripts/research/paper-report.mjs
// 판정 4요건(memory quant-qa-2026-10-08): ① 같은 기간 시장 대비 초과 ② 진입일 군집 t ③ 비용 차감(여기선 실제
// 호가 체결+수수료+손절 슬리피지로 이미 반영) ④ 전/후반 분할. |t|≥2가 아니면 "엣지 없음"으로 읽는다.
// 시장 수익은 data/market-baseline.json(UTC 일 단위, 09:00 KST 종가 기준)으로 진입일 종가→청산일 종가를
// 근사한다 — 진입·청산이 장중이라 하루 안쪽 오차가 있다.
import { readJson } from '../../lib/store.mjs'
import { maxDrawdown } from '../../lib/perf-metrics.mjs'
import { summarizeTrades } from '../../lib/paper-summary.mjs'
import { baselineReturn } from '../../lib/market-baseline.mjs'
import { PAPER } from '../../lib/paper.mjs'
import { XL, PAPER_ARCHIVE } from '../../lib/paper-books.mjs'
import { VERDICT, ruleRows, decide, power, idealExit, fillGap, costFrom, vsRandom, SCORE_HYPOTHESIS, scoreRankDiff, REGIME_FILTER, regimeFilterRows, decideRegimeFilter, regimeFilterFinal, regimeFilterDeadlineDay } from '../../lib/verdict.mjs'
import { archiveRegimeLabels } from '../../lib/archive.mjs'
import { WEIGHTS_FREEZE } from '../../lib/weekly.mjs'
import { getDayCandles, candlesToOhlcv } from '../../lib/upbit.mjs'
import { confirmedOhlcvAsOf } from '../../lib/ohlcv.mjs'

const DAY = 86400_000
const utcDay = (ms) => Math.floor(ms / DAY)
const pct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '-' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`)
const tStr = (r) => (r.t == null ? '-' : r.t.toFixed(2))

const st = await readJson(`${PAPER_ARCHIVE}/paper-trades.json`, null)
if (!st) { console.log(`data/${PAPER_ARCHIVE}/paper-trades.json 없음`); process.exit(0) }
const daily = (await readJson('market-baseline.json', { daily: {} })).daily || {}

console.log(`[종료된 모의매매 기록] 시작 ${st.startedAt} · 마지막 실행 ${st.lastRun}`)
console.log(`규칙: 장부별 ${PAPER.START_CASH.toLocaleString()}원, 건당 ${PAPER.POSITION_KRW.toLocaleString()}원, 최대 ${PAPER.MAX_OPEN}건, 스캔당 ${PAPER.MAX_PER_SCAN}건(1천만 XL 장부: ${XL.startCash.toLocaleString()}원·최대 ${XL.maxOpen}건·스캔당 ${XL.maxPerScan}건), 수수료 ${PAPER.FEE * 100}%×2, 손절 슬리피지 ${PAPER.STOP_SLIP * 100}%`)

// ── 판정(스코어카드 기반, 설계 docs/superpowers/specs/2026-10-19-paper-verdict-design.md) ──
// 장부는 자금 제약으로 표본이 작아 판정은 메인 픽 전부(스코어카드)로 한다. 장부는 비용 보정·무작위 대조에 쓴다.
const dayStr = (d) => (d == null ? '-' : new Date(d * DAY).toISOString().slice(0, 10))
const VERDICT_KO = {
  pass: '✅ 통과 — 소액 실전 논의',
  fail: '⛔ 실패 — 반등 매수 신호를 참고용으로 내리고 재설계',
  inconclusive: '⏸ 판정 불가 — 판정 가능 예상일까지 연장',
}
const sc = await readJson('scorecard.json', null)
console.log('\n══ 판정 (메인 픽 전부 = 스코어카드, 손절·익절 규칙 수익 − 같은 기간 시장 − 비용) ══')
if (!sc?.episodes?.length) console.log('  스코어카드 없음 — npm run scorecard 후 다시 실행')
else if (!Object.keys(daily).length) console.log('  시장 기준선 없음 — npm run scorecard가 data/market-baseline.json을 만든다')
else {
  // 메인 장부 청산 거래마다 같은 스캔가·같은 손절/익절 %로 스코어카드 방식(일봉) 결과를 다시 계산해 실체결과 비교한다.
  // 판정 표본과 같은 이유로 일봉 결과가 다 나올 수 있는 거래만(스캔 후 8일) — 빨리 끝난 일봉 결과만 남으면 한쪽으로 치우친다.
  const nowDay = utcDay(Date.now())
  const allMainClosed = st.books.main?.closed ?? []
  const mainClosed = allMainClosed.filter((c) => utcDay(c.scanAt) + VERDICT.HOLD_WAIT_DAYS <= nowDay)
  const confirmedOf = {}
  for (const m of [...new Set(mainClosed.map((c) => c.market))]) {
    const raw = await getDayCandles(m, 200)
    if (Array.isArray(raw)) confirmedOf[m] = confirmedOhlcvAsOf(candlesToOhlcv(raw), Date.now())
    await new Promise((r) => setTimeout(r, 120))
  }
  const gap = fillGap(mainClosed.map((t) => ({ trade: t, ideal: idealExit(t, confirmedOf[t.market], Date.now())?.ret })))
  // 비용은 현재 체결 모델로 산 거래만으로 잰다 — v1은 손절 체결이 낙관적이라 바꾼 모델이다(lib/paper.mjs 주석).
  const gapNow = gap.byModel[PAPER.FILL_MODEL] ?? { n: 0, mean: null }
  const { cost, source } = costFrom(gapNow)
  const show = (label, from, to, { withPower = true } = {}) => {
    const { rows, dropped, running } = ruleRows(sc.episodes, daily, { from, to, cost })
    const r = decide(rows), p = power(rows)
    console.log(`\n[${label}] ${r.n}건 · 진입일 ${r.days}일 · 평균 ${pct(r.mean)} (t ${tStr(r)})` +
      `${running ? ` · 결과가 다 안 나온 진입일의 ${running}건 제외` : ''}${dropped ? ` · 기준선 없어 제외 ${dropped}건` : ''}`)
    console.log(`  전반 ${pct(r.halves.first)} / 후반 ${pct(r.halves.second)} · 점수 하위 ${pct(r.terciles.low)} / 중간 ${pct(r.terciles.mid)} / 상위 ${pct(r.terciles.high)}`)
    if (!withPower) return r
    const enough = p.need != null && p.days >= p.need
    console.log(`  검정력: |t|=2에 필요한 진입일 ${p.need ?? '-'}일(지금 ${p.days}일) · 판정 가능 예상 ${enough ? '지금 충분' : dayStr(p.etaDay)}`)
    return r
  }
  console.log(`비용 ${pct(cost)} (${source === 'measured' ? `실체결 차이 측정값, v${PAPER.FILL_MODEL} 짝 ${gapNow.n}건` : `기본 왕복 0.3% — v${PAPER.FILL_MODEL} 짝 ${gapNow.n}건 < ${VERDICT.MIN_PAIRS}건`})`)
  const r = show(`판정 표본 ${VERDICT.FROM.slice(0, 10)}~`, VERDICT.FROM, null)
  console.log(`  ▶ ${VERDICT_KO[r.verdict]} · ${r.reasons.join(' · ')}`)
  // 판정 자체는 위 전체 표본으로 낸다 — 아래는 가중치 동결 전후를 나눠 보는 참고
  show('참고: 가중치 동결 전', VERDICT.FROM, WEIGHTS_FREEZE.SPLIT_DAY, { withPower: false })
  show('참고: 가중치 동결 후', WEIGHTS_FREEZE.SPLIT_DAY, WEIGHTS_FREEZE.UNTIL, { withPower: false })
  const hyp = ruleRows(sc.episodes, daily, { from: SCORE_HYPOTHESIS.FROM, to: SCORE_HYPOTHESIS.TO, cost })
  const srd = scoreRankDiff(hyp.rows, { openDays: [...hyp.openDays, ...hyp.droppedDays] })
  const SRD_KO = { reversed: '⛔ 상위가 더 나쁨 — 점수 체계 재검토', works: '✅ 상위가 더 좋음', unresolved: '⏸ 미결' }
  console.log(`[사전 등록 가설 ${SCORE_HYPOTHESIS.FROM.slice(0, 10)}~] 점수 상위 − 하위 ${srd.mean == null ? '-' : pct(srd.mean)} (t ${srd.t == null ? '-' : srd.t.toFixed(2)} / 일반 t ${srd.tPlain == null ? '-' : srd.tPlain.toFixed(2)}, 진입일 ${srd.days}/${SCORE_HYPOTHESIS.MIN_DAYS}일) ▶ ${SRD_KO[srd.verdict]}`)
  console.log(`  진행 중 진입일 ${hyp.openDays.length}일(${hyp.running}건)${srd.pending ? ' — 앞 20일 안에 남아 있어 결론 보류' : ''} · 기준선 없음 ${hyp.dropped}건 · 뺀 날: 3건 미만 ${srd.thin}일, 점수 동일 ${srd.tied}일`)
  const models = Object.entries(gap.byModel).map(([m, b]) => `v${m} ${b.n}건 ${pct(b.mean)}`).join(' / ')
  console.log(`\n실체결 차이(장부 순수익 − 같은 스캔가 일봉 채점 수익): 짝 ${gap.n}건 · 평균 ${pct(gap.mean)} (t ${tStr(gap)}, ${gap.days}일)${models ? ` · ${models}` : ''}` +
    ` · 스캔 후 ${VERDICT.HOLD_WAIT_DAYS}일 안 된 ${allMainClosed.length - mainClosed.length}건 제외`)
  const vr = vsRandom(st.books.main?.closed ?? [], st.books.random?.closed ?? [], { open: [...(st.books.main?.open ?? []), ...(st.books.random?.open ?? [])] })
  console.log(`무작위 대조(보조 — 두 장부 모두 자금 제약): 결과가 다 나온 같은 스캔 ${vr.scans}회 · 메인 − 무작위 ${pct(vr.mean)} (t ${tStr(vr)}, ${vr.days}일)`)
  const vx = vsRandom(st.books.main_xl?.closed ?? [], st.books.random_xl?.closed ?? [], { open: [...(st.books.main_xl?.open ?? []), ...(st.books.random_xl?.open ?? [])] })
  console.log(`실체결 대조(1천만 XL — 자리 제약 없이 같은 스캔·같은 개수): 결과가 다 나온 같은 스캔 ${vx.scans}회 · 메인 − 무작위 ${pct(vx.mean)} (t ${tStr(vx)}, ${vx.days}일)`)
  // 하락장 쉬기 필터(사전 등록 docs/superpowers/specs/2026-11-28-regime-filter-design.md) — 절대 수익, 수축이면 0%
  const labelByTs = await archiveRegimeLabels()
  const mmdd = (iso) => iso.slice(5, 10), dayBefore = (iso) => new Date(Date.parse(iso) - DAY).toISOString()
  const rfLast = dayBefore(REGIME_FILTER.TO).slice(0, 10) // 마지막 진입일
  const RF_KO = {
    pass: '✅ 통과 — 새 장부·수축일 알림 억제 논의',
    fail: '⛔ 실패 — 필터 접기',
    inconclusive: `⏸ 판정 불가 — ${rfLast} 진입까지 계속`,
    expired: '⏹ 마감 — 판정 불가로 종료, 필터 접기',
  }
  const rfFinal = regimeFilterFinal()
  const showFilter = (label, from, to, { official }) => {
    const f = regimeFilterRows(sc.episodes, labelByTs, { from, to, cost })
    const r = decideRegimeFilter(f.rows, { final: official && rfFinal, running: f.running }), p = power(f.rows)
    const tHacStr = r.tHac == null ? '-' : r.tHac.toFixed(2)
    console.log(`\n[${label}] 쉬기 − 필터 없음 ${pct(r.mean)} (t ${tStr(r)} / 겹침 보정 t ${tHacStr}, 진입일 ${r.days}일, ${r.n}건) · 전반 ${pct(r.halves.first)} / 후반 ${pct(r.halves.second)}` +
      `${f.running ? ` · 결과가 다 안 나온 진입일의 ${f.running}건 제외` : ''}${f.unmatched ? ` · 시장 상태 연결 실패 ${f.unmatched}건 제외` : ''}`)
    console.log(`  절대 수익(비용 차감): 쉰 건(수축) ${pct(r.restMean)} · 들어간 건 ${pct(r.goMean)} (들어간 진입일 ${r.goDays}/${REGIME_FILTER.GO_MIN_DAYS}일)`)
    if (!official) return
    // 쉰 진입이 없으면 진입일 값이 전부 0이라 검정력이 '필요 0일'로 잘못 나온다
    if (!r.restN) console.log('  검정력: - (쉰 진입 없음)')
    else {
      const enough = p.need != null && p.days >= p.need
      console.log(`  검정력(일반 t 기준): |t|=2에 필요한 진입일 ${p.need ?? '-'}일(지금 ${p.days}일) · 판정 가능 예상 ${p.need == null ? '-' : enough ? '지금 충분' : p.etaDay > regimeFilterDeadlineDay() ? `${dayStr(p.etaDay)} — 마감 뒤라 판정 어려움` : dayStr(p.etaDay)}`)
    }
    console.log(`  ▶ ${RF_KO[r.verdict]} · ${r.reasons.join(' · ')}`)
  }
  if (!labelByTs) console.log('\n[사전 등록 필터] 시장 상태 읽기 실패(스캔 아카이브 없음·읽기 오류) — 이번 리포트에선 건너뜀, 다시 실행하면 된다')
  else {
    showFilter(`사전 등록 필터 ${REGIME_FILTER.FROM.slice(0, 10)}~${rfLast} 수축이면 쉬기, 절대 수익`, REGIME_FILTER.FROM, REGIME_FILTER.TO, { official: true })
    // 참고 줄은 신호 정리(10-08) 전후로 나눈다 — 다른 스캐너가 만든 매수가 섞이지 않게
    for (const [from, to] of [[REGIME_FILTER.PAST_FROM, VERDICT.FROM], [VERDICT.FROM, REGIME_FILTER.FROM]]) {
      showFilter(`참고: ${mmdd(from)}~${mmdd(dayBefore(to))} 수축이면 쉬기, 데이터를 본 뒤 — 판정에 안 씀`, from, to, { official: false })
    }
  }
  show('참고: 신호 정리 전 06-11~10-07, 판정에 안 씀', '2026-06-01T00:00:00Z', VERDICT.FROM)
  console.log('\n모멘텀은 스코어카드 대상이 아니라 아래 장부로만 본다(스캔당 픽 평균 약 1개 — 장부가 사실상 픽 전부, 표본 작음).')
}

function summarize(name, trades) {
  const s = summarizeTrades(trades, daily)
  if (!s.n) { console.log(`  ${name}: 청산 0건`); return }
  console.log(`  ${name}: ${s.n}건 · 승률 ${(s.win * 100).toFixed(0)}% · 거래 평균 ${pct(s.tradeMean)} · 진입일 평균 ${pct(s.dayMean)} (t ${tStr({ t: s.dayT })}, ${s.days}일) · 중앙값 ${pct(s.median)} · 손익 ${Math.round(s.pnl).toLocaleString()}원`)
  console.log(`     시장 대비 초과 ${pct(s.excMean)} (t ${tStr({ t: s.excT })}, ${s.excDays}일) · 청산 ${Object.entries(s.byType).map(([k, v]) => `${k} ${v}`).join(' / ')}`)
}

for (const [src, book] of Object.entries(st.books)) {
  console.log(`\n[${src}] 현금 ${Math.round(book.cash).toLocaleString()}원 · 보유 ${book.open.length}건 · 건너뛴 스캔 ${book.skipped}`)
  const closed = [...book.closed].sort((a, b) => a.entryAt - b.entryAt)
  summarize('전체', closed)
  // 체결 모델(lib/paper.mjs FILL_MODEL)이 다르면 규칙이 달라 섞지 않는다 — 포지션을 산 때의 모델(c.fillModel)로 나눈다
  const models = [...new Set(closed.map((c) => c.fillModel ?? 1))].sort()
  if (st.modelChanges?.length) for (const m of models) summarize(`체결 모델 v${m}`, closed.filter((c) => (c.fillModel ?? 1) === m))
  if (closed.length >= 4) {
    const mid = utcDay(closed[Math.floor(closed.length / 2)].entryAt)
    summarize('전반', closed.filter((c) => utcDay(c.entryAt) < mid))
    summarize('후반', closed.filter((c) => utcDay(c.entryAt) >= mid))
  }
  const eq = st.equity.map((p) => p[src]).filter(Number.isFinite)
  if (eq.length > 1) {
    const rets = eq.slice(1).map((v, i) => v / eq[i] - 1)
    console.log(`  평가금 ${eq.at(-1).toLocaleString()}원 (${pct(eq.at(-1) / (book.startCash ?? PAPER.START_CASH) - 1)}) · 시간별 평가 MDD ${pct(maxDrawdown(rets).mdd)}`)
  }
  // 같은 기간 시장(동일가중) 누적 — 장부 전체를 시장과 비교
  const d0 = utcDay(new Date(book.startedAt ?? st.startedAt).getTime()), d1 = utcDay(Date.parse(st.lastRun)) - 1 // 장부가 멈춘 날까지만. 나중에 생긴 장부는 자기 시작일부터
  const m = d1 > d0 ? baselineReturn(daily, d0, d1 - d0) : null
  if (m != null) console.log(`  같은 기간 시장(KRW 동일가중) ${pct(m)}`)
}
