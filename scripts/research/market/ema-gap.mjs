// 연구: BTC·알트의 EMA20/EMA50 간격 구간별로 하락배열 해제(교차)까지 걸린 기간·해제 시 가격 변화(2026-12-23).
// 결론 요약: BTC는 해제 때 늘 저점 +9.5% 이상(반등 동반), 알트는 간격 -15%보다 깊으면 54~60%가 더 낮은 가격에 해제(횡보 해제).
// 읽기 전용(업비트 공개 API, 캐시는 OS 임시 폴더). 사용: node scripts/research/market/ema-gap.mjs [--refresh]
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const CACHE = join(tmpdir(), 'upbit-ema-gap-cache.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function days(market, maxPages) {
  const out = []; let to
  for (let p = 0; p < maxPages; p++) {
    const u = `https://api.upbit.com/v1/candles/days?market=${market}&count=200${to ? `&to=${encodeURIComponent(to)}` : ''}`
    let got
    for (let i = 0; i < 4; i++) { const r = await fetch(u); if (r.ok) { got = await r.json(); break } await sleep(600 * (i + 1)) }
    await sleep(130)
    if (!got?.length) break
    out.push(...got); to = got.at(-1).candle_date_time_utc + 'Z'
    if (got.length < 200) break
  }
  const seen = new Set()
  return out.filter((c) => !seen.has(c.candle_date_time_utc) && seen.add(c.candle_date_time_utc)).reverse()
    .map((c) => ({ d: c.candle_date_time_kst.slice(0, 10), c: c.trade_price }))
}
function ema(xs, n) { const k = 2 / (n + 1); let e = xs[0]; return xs.map((x, i) => (e = i ? x * k + e * (1 - k) : x)) }

// 하락배열 일마다: 간격 g = e20/e50-1, 해제까지 일수, 해제일 가격/그날 가격, 해제일 가격/그날 이후 최저
function analyze(bars, warm = 60) {
  const cl = bars.map((b) => b.c), e20 = ema(cl, 20), e50 = ema(cl, 50)
  const obs = [], episodes = []
  let ep = null
  for (let i = warm; i < bars.length; i++) {
    const bear = e20[i] < e50[i]
    if (bear && !ep) ep = { start: i, low: cl[i], lowI: i, minGap: 0, minGapI: i }
    if (bear) {
      const g = e20[i] / e50[i] - 1
      if (cl[i] < ep.low) { ep.low = cl[i]; ep.lowI = i }
      if (g < ep.minGap) { ep.minGap = g; ep.minGapI = i }
      obs.push({ i, g })
    }
    if (!bear && ep) { ep.end = i; episodes.push(ep); ep = null }
  }
  const crossAt = new Map(episodes.map((e) => [e.start, e.end]))
  const res = []
  for (const o of obs) {
    const e = episodes.find((x) => x.start <= o.i && x.end > o.i)
    if (!e) { res.push({ ...o, open: true }); continue }
    let low = Infinity; for (let j = o.i; j <= e.end; j++) low = Math.min(low, cl[j])
    res.push({ ...o, wait: e.end - o.i, chg: cl[e.end] / cl[o.i] - 1, fromLow: cl[e.end] / low - 1 })
  }
  const epi = episodes.map((e) => ({
    start: bars[e.start].d, end: bars[e.end].d, len: e.end - e.start, minGap: e.minGap,
    lowToCross: e.end - e.lowI, crossVsLow: cl[e.end] / e.low - 1, crossVsDeepest: cl[e.end] / cl[e.minGapI] - 1,
    crossVsStart: cl[e.end] / cl[e.start] - 1,
  }))
  const cur = ep ? { since: bars[ep.start].d, days: bars.length - 1 - ep.start, gap: e20.at(-1) / e50.at(-1) - 1, minGap: ep.minGap, minGapD: bars[ep.minGapI].d, low: ep.low, lowD: bars[ep.lowI].d, last: cl.at(-1) } : null
  return { res, epi, cur }
}

const BUCKETS = [[-0.05, 0], [-0.10, -0.05], [-0.15, -0.10], [-0.20, -0.15], [-1, -0.20]]
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN }
const pct = (v) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%` : '-')
function table(rows, label) {
  console.log(`\n### ${label} — 하락배열 일별 관측(간격 구간별)`)
  console.log('간격 | 관측 | 7일내 해제 | 14일내 | 30일내 | 60일내 | 해제까지 중간 | 해제일 가격변화(중간) | 가격이 더 낮은 채 해제 | 이후 저점 대비(중간)')
  for (const [lo, hi] of BUCKETS) {
    const r = rows.filter((x) => x.g >= lo && x.g < hi)
    const done = r.filter((x) => !x.open)
    if (!r.length) { console.log(`${pct(lo)}~${pct(hi)} | 0`); continue }
    const within = (n) => `${Math.round((done.filter((x) => x.wait <= n).length / r.length) * 100)}%`
    console.log(`${pct(lo)}~${pct(hi)} | ${r.length} | ${within(7)} | ${within(14)} | ${within(30)} | ${within(60)} | ${med(done.map((x) => x.wait))}일 | ${pct(med(done.map((x) => x.chg)))} | ${Math.round((done.filter((x) => x.chg < 0).length / Math.max(done.length, 1)) * 100)}% | ${pct(med(done.map((x) => x.fromLow)))}`)
  }
}

const cache = existsSync(CACHE) && !process.argv.includes('--refresh') ? JSON.parse(readFileSync(CACHE, 'utf8')) : {}
const btc = cache['KRW-BTC'] ??= await days('KRW-BTC', 15)
const uni = JSON.parse(readFileSync(`${repo}/data/monitor-log.json`, 'utf8')).scans.at(-1).universe
for (const m of uni) if (!cache[m]) cache[m] = await days(m, 4)
writeFileSync(CACHE, JSON.stringify(cache))

const B = analyze(btc)
console.log(`BTC 일봉 ${btc.length}개 (${btc[0].d} ~ ${btc.at(-1).d})`)
table(B.res, 'BTC')
console.log('\n### BTC 하락배열 구간(20일 이상)')
console.log('시작 | 해제 | 길이 | 가장 깊은 간격 | 저점→해제 | 해제가/저점 | 해제가/가장 깊던 날 | 해제가/시작일')
for (const e of B.epi.filter((e) => e.len >= 20)) console.log(`${e.start} | ${e.end} | ${e.len}일 | ${pct(e.minGap)} | ${e.lowToCross}일 | ${pct(e.crossVsLow)} | ${pct(e.crossVsDeepest)} | ${pct(e.crossVsStart)}`)
console.log('\n### BTC 현재', JSON.stringify({ ...B.cur, gap: pct(B.cur?.gap), minGap: pct(B.cur?.minGap) }))

const alt = []; let altCur = []
for (const m of uni) {
  const bars = cache[m]; if (!bars || bars.length < 300) continue
  const a = analyze(bars); alt.push(...a.res)
  if (a.cur) altCur.push({ m, gap: a.cur.gap, days: a.cur.days })
}
table(alt, `알트(현재 유니버스 중 일봉 300개 이상 ${uni.filter((m) => cache[m]?.length >= 300).length}종목, 생존 편향 있음)`)
const g = altCur.map((x) => x.gap)
console.log(`\n### 알트 현재: 하락배열 ${altCur.length}/${uni.filter((m) => cache[m]?.length >= 300).length}종목 · 간격 중간 ${pct(med(g))} · -20% 이하 ${g.filter((x) => x < -0.2).length}종목 · -10% 이하 ${g.filter((x) => x < -0.1).length}종목`)
