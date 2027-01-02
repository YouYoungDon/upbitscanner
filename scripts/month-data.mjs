// 월말 결산용 표 만들기(원본은 읽기만). 평소에는 scorecard.mjs가 매일 09:10에 부른다.
// 수동: npm run month [2027-01]  — 생략하면 이번 달과 지난달
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MOMENTUM_ARCHIVE, readArchive } from '../lib/archive.mjs'
import { DATA_DIR, readJson } from '../lib/store.mjs'
import { getDayCandles, candlesToOhlcv } from '../lib/upbit.mjs'
import { confirmedOhlcvAsOf } from '../lib/ohlcv.mjs'
import { buildTables, monthOf, monthRange, prevMonth, readme, slotCoverage, writeTables } from '../lib/month-data.mjs'

const OUT = join(DATA_DIR, '..', 'reports')

// 큰 jsonl에서 필요한 기간만 파싱한다. 반등 아카이브는 줄 맨 앞이 timestamp라 파싱 전에 거른다.
async function readLines(name, keep) {
  const file = join(DATA_DIR, name), out = []
  if (!existsSync(file)) return out
  for await (const l of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
    const ts = /^\{"(?:timestamp|ts)":"([^"]+)"/.exec(l)?.[1]
    if (!l.trim() || (ts && !keep(Date.parse(ts)))) continue
    try { out.push(JSON.parse(l)) } catch { console.warn(`${name}: 깨진 줄 건너뜀`) }
  }
  return out
}

export async function buildMonths(months, now = Date.now()) {
  const ranges = months.map(monthRange)
  const keep = (t) => ranges.some(([a, b]) => t >= a && t < b)
  const [scans, news, watch] = await Promise.all([readLines('scan-archive.jsonl', keep), readLines('news-log.jsonl', keep), readLines('base-watch.jsonl', () => true)])
  // 보관 파일이 생기기 전 기록까지 합친다(timestamp로 중복 제거)
  const momentum = [...new Map([...readArchive(MOMENTUM_ARCHIVE), ...((await readJson('momentum-log.json', { scans: [] })).scans ?? [])].map((s) => [s.timestamp, s])).values()]
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1))
  const trendFile = join(DATA_DIR, 'trend-hold.json')
  const problems = []
  const majors = {}
  for (const m of ['KRW-BTC', 'KRW-ETH']) {
    const c = await getDayCandles(m, 200)
    if (c) majors[m] = Object.fromEntries(confirmedOhlcvAsOf(candlesToOhlcv(c), now).map((b) => [Math.floor(b.time / 86400), [b.open, b.close]]))
    else problems.push(`${m} 일봉 조회 실패 — 다음 갱신 때 채워짐`)
  }
  const src = {
    scans, news, watch, momentum, majors,
    episodes: (await readJson('scorecard.json', { episodes: [] })).episodes ?? [],
    baseline: (await readJson('market-baseline.json', { daily: {} })).daily ?? {},
    trend: existsSync(trendFile) ? JSON.parse(readFileSync(trendFile, 'utf8')) : null,
    weeks: (await readJson('weekly-analysis.json', { weeks: [] })).weeks ?? [],
  }
  const all = []
  for (const month of months) {
    const tables = buildTables(month, src), dir = join(OUT, month)
    const bad = [...problems, ...writeTables(dir, tables)]
    const cover = { rebound: slotCoverage(month, scans.map((s) => s.timestamp), now), momentum: slotCoverage(month, momentum.map((s) => s.timestamp), now) }
    writeFileSync(join(dir, '안내.md'), readme(month, tables, cover, now, bad), 'utf8')
    console.log(`월별 자료 ${month}: ${tables.map((t) => `${t.name} ${t.rows.length}`).join(' · ')} / 스캔 반등 ${cover.rebound.got}/${cover.rebound.expected} 모멘텀 ${cover.momentum.got}/${cover.momentum.expected}`)
    for (const b of bad) console.warn(`⚠️ ${month} ${b}`)
    all.push(...bad)
  }
  return all
}

export const recentMonths = (now = Date.now()) => { const m = monthOf(now); return [prevMonth(m), m] }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bad = await buildMonths(process.argv[2] ? [process.argv[2]] : recentMonths())
  if (bad.length) process.exitCode = 1
}
