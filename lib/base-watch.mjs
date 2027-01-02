// 바닥 다지기 알트 관찰 목록 — 매수 신호가 아니다. 매일 기록해 1년 뒤 한 번 판정한다(순수 함수 + 기록 읽기).
// 설계: docs/superpowers/specs/2027-01-01-trend-hold-design.md 7장. 조건과 판정 기준은 시작한 뒤 바꾸지 않는다.
// 2021~2026년 재생(scripts/research/redesign/base.mjs)에서는 세 기간을 모두 통과하지 못했다.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_DIR } from './store.mjs'
import { clusteredT, hacT } from './perf-metrics.mjs'

export const WATCH = {
  FILE: 'base-watch.jsonl',
  HISTORY: 180, MIN_VALUE: 5e8, // 180일 이력, 20일 거래대금 중앙값 5억
  DROP: 0.5, RANGE: 0.3, // 180일 고점 대비 −50% 이하, 30일 고가/저가 − 1 ≤ 30%
  REPEAT_DAYS: 30, HOLD: 28,
  EVAL_DAYS: 365, MIN_DAYS: 40, T: 2, MIN_MEAN: 0.005,
  EXCLUDE: new Set(['KRW-BTC', 'KRW-USDS', 'KRW-USDE']), // 나머지 스테이블코인은 getMarkets가 거른다
}

const dayOf = (b) => Math.floor(b.time / 86400)
const upTo = (bars, day) => bars.filter((b) => dayOf(b) <= day)
const max = (a, k) => Math.max(...a.map((b) => b[k])), min = (a, k) => Math.min(...a.map((b) => b[k]))

// day까지 180일이 빠짐없이 있고 거래대금이 충분한가
export function isEligible(bars, day) {
  const w = bars.slice(-WATCH.HISTORY)
  if (w.length < WATCH.HISTORY || dayOf(w.at(-1)) !== day || dayOf(w[0]) !== day - WATCH.HISTORY + 1) return false
  return w.slice(-20).map((b) => b.tradeValue).sort((a, b) => a - b)[10] >= WATCH.MIN_VALUE
}

// 마지막 봉 기준 바닥 다지기 모양이면 { range, drop }, 아니면 null
export function baseShape(bars) {
  const close = bars.at(-1).close
  const drop = close / max(bars.slice(-180), 'high') - 1
  if (drop > -WATCH.DROP) return null
  const m = bars.slice(-30), range = max(m, 'high') / min(m, 'low') - 1
  if (range > WATCH.RANGE) return null
  return min(bars.slice(-15), 'low') > min(bars.slice(-120, -15), 'low') ? { range, drop } : null
}

// 하루치 기록. barsByMarket[m] = 확정 일봉(null = 조회 실패). prev = 앞선 기록들.
// 상장폐지되면 시세가 사라지므로 대상이 아닌 종목의 시가·종가도 모두 남긴다.
export function dayRecord(barsByMarket, day, prev) {
  const recent = new Set(prev.filter((r) => r.day >= day - WATCH.REPEAT_DAYS && r.day < day).flatMap((r) => r.hits.map((h) => h.market)))
  const px = {}, eligible = [], hits = []
  let failed = 0
  for (const [market, all] of Object.entries(barsByMarket)) {
    if (!all) { failed++; continue }
    const bars = upTo(all, day), last = bars.at(-1)
    if (!last || dayOf(last) !== day) continue
    px[market] = [last.open, last.close]
    if (!isEligible(bars, day)) continue
    eligible.push(market)
    const s = baseShape(bars)
    if (s && !recent.has(market)) hits.push({ market, close: last.close, range: s.range, drop: s.drop, value: last.tradeValue })
  }
  return { day, complete: failed === 0, failed, px, eligible, hits }
}

// 마지막 기록 뒤 빠진 날(오늘 처리할 날 포함). 기록이 없으면 그날 하루만.
export function missingDays(records, day) {
  const last = records.at(-1)?.day
  if (last == null) return [day]
  return Array.from({ length: Math.max(0, day - last) }, (_, i) => last + 1 + i)
}

// 기록일마다 (바닥 종목 평균 − 같은 날 대상 전체 평균), 다음 날 시가 → 28일 뒤 시가. 첫 365일의 기록만 쓴다.
export function watchOutcome(records) {
  const byDay = new Map(records.map((r) => [r.day, r]))
  const first = records[0]?.day, last = records.at(-1)?.day
  const ret = (m, d) => {
    const a = byDay.get(d + 1)?.px[m]?.[0]
    if (!a) return null
    const exit = d + 1 + WATCH.HOLD, b = byDay.get(exit)?.px[m]?.[0]
    if (b) return b / a - 1
    for (let k = exit - 1; k > d; k--) { const c = byDay.get(k)?.px[m]?.[1]; if (c) return c / a - 1 } // 상장폐지: 마지막 거래 가격
    return null
  }
  const rows = []
  let pending = 0
  for (const r of records) {
    if (!r.hits.length || !r.complete || r.day >= first + WATCH.EVAL_DAYS) continue
    if (!byDay.has(r.day + 1 + WATCH.HOLD)) { pending += r.hits.length; continue }
    const all = r.eligible.map((m) => ret(m, r.day)).filter((v) => v != null)
    if (!all.length) continue
    const base = all.reduce((a, b) => a + b, 0) / all.length
    for (const h of r.hits) { const v = ret(h.market, r.day); if (v != null) rows.push({ day: r.day, v: v - base }) }
  }
  const c = clusteredT(rows), days = [...new Set(rows.map((x) => x.day))].sort((a, b) => a - b)
  const means = days.map((d) => clusteredT(rows.filter((x) => x.day === d)).mean)
  const tHac = means.length > 1 ? hacT(means, WATCH.HOLD) : null
  const done = last != null && last >= first + WATCH.EVAL_DAYS + WATCH.HOLD
  const works = c.days >= WATCH.MIN_DAYS && c.t >= WATCH.T && tHac >= WATCH.T && c.mean >= WATCH.MIN_MEAN
  return { n: rows.length, days: c.days, mean: c.mean, t: c.t, tHac, pending, verdict: !done ? 'running' : works ? 'works' : 'no-signal' }
}

export async function readWatchRecords() {
  let raw
  try { raw = await readFile(join(DATA_DIR, WATCH.FILE), 'utf8') } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  return parseWatchRecords(raw)
}

export function parseWatchRecords(raw) {
  return raw.split('\n').filter(Boolean).map((l, i) => {
    try { return JSON.parse(l) } catch { throw new Error(`관찰 기록(${WATCH.FILE}) ${i + 1}번째 줄을 읽지 못했습니다`) }
  })
}

// 화면용: 최근 30일 안에 기록된 종목(최신순)과 지금까지의 결과
export function watchSummary(records) {
  if (!records.length) return null
  const day = records.at(-1).day
  return { day, outcome: watchOutcome(records), hits: records.filter((r) => r.day > day - WATCH.REPEAT_DAYS).flatMap((r) => r.hits.map((h) => ({ ...h, day: r.day }))).reverse() }
}
