import { appendFileSync, readFileSync, existsSync, mkdirSync, createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const ARCHIVE = join(ROOT, 'data', 'scan-archive.jsonl')

// 스캔 1건을 jsonl 한 줄로 append (디렉토리 없으면 생성)
export function appendScan(scan, file = ARCHIVE) {
  const dir = dirname(file)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  appendFileSync(file, JSON.stringify(scan) + '\n', 'utf-8')
}

// 아카이브 전체를 스캔 배열로 (없으면 []). 깨진 줄은 건너뜀.
export function readArchive(file = ARCHIVE) {
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t) continue
    try { out.push(JSON.parse(t)) } catch { /* 깨진 줄 무시 */ }
  }
  return out
}

// 스캔별 요약 (입력 순서 유지). topBuy = score 내림차순 상위 3 종목명.
export function summarizeScans(scans) {
  return scans.map((s) => ({
    timestamp: s.timestamp,
    buyCount: (s.buy || []).length,
    sellCount: (s.sell || []).length,
    topBuy: [...(s.buy || [])].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 3).map((x) => x.korean_name),
  }))
}

// 지난 days일 내 스캔만 (입력 순서 유지). now 주입 가능(테스트용).
export function scansInLastDays(scans, days, now = Date.now()) {
  const cutoff = now - days * 86400000
  return scans.filter((s) => new Date(s.timestamp).getTime() >= cutoff)
}

// 특정 market 등장 이력 (시간순). 매수/매도 양쪽 검사.
export function coinHistory(scans, market) {
  const out = []
  for (const s of scans) {
    const b = (s.buy || []).find((x) => x.market === market)
    if (b) out.push({ timestamp: s.timestamp, side: 'buy', score: b.score, signals: b.signals, ...(b.strategy ? { strategy: b.strategy } : {}) })
    const se = (s.sell || []).find((x) => x.market === market)
    if (se) out.push({ timestamp: s.timestamp, side: 'sell', score: se.score, signals: se.signals })
  }
  return out
}

// 아카이브의 스캔 시각만 — 줄마다 전체를 파싱하지 않는다(파일이 수십 MB). timestamp가 맨 앞이 아니면 파싱으로 대체.
export function archiveTimestamps(file = ARCHIVE) {
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue
    const m = /^\{"timestamp":"([^"]+)"/.exec(line)
    if (m) { out.push(m[1]); continue }
    try { const t = JSON.parse(line).timestamp; if (t) out.push(t) } catch { /* 깨진 줄 무시 */ }
  }
  return out
}

// 스캔 시각 → 시장 상태 라벨(regime.label) Map. 아카이브가 100MB를 넘어 통째로 올리지 않고 줄 단위로 읽는다.
// regime은 평평한 객체({trend, ratio, label, emoji})라 정규식으로 꺼내고, 시각이 맨 앞이 아니면 파싱으로 대체한다.
// 파일이 없을 때도 null — 빈 Map이면 리포트가 전부 '연결 실패'로 세어 판정처럼 읽힌다.
export async function archiveRegimeLabels(file = ARCHIVE) {
  const out = new Map()
  if (!existsSync(file)) return null
  // 읽기 실패(스캐너가 쓰는 중 EBUSY 등)는 null — 리포트 전체가 멈추지 않게 호출하는 쪽이 이 줄만 건너뛴다.
  try {
    const rl = createInterface({ input: createReadStream(file, { encoding: 'utf-8' }), crlfDelay: Infinity })
    for await (const line of rl) {
      if (!line.includes('"regime":')) continue
      const ts = /^\{"timestamp":"([^"]+)"/.exec(line)?.[1]
      // "regime":이 두 번 이상이면(매수 항목 안에 생긴 경우) 정규식이 엉뚱한 걸 잡을 수 있어 파싱으로 넘긴다
      const label = line.indexOf('"regime":') === line.lastIndexOf('"regime":') ? /"regime":\{[^{}]*"label":"([^"]+)"/.exec(line)?.[1] : null
      if (ts && label) { out.set(ts, label); continue }
      try { const s = JSON.parse(line); if (s?.timestamp && s?.regime?.label) out.set(s.timestamp, s.regime.label) } catch { /* 깨진 줄 무시 */ }
    }
  } catch { return null }
  return out
}

// 모멘텀 스캔의 영구 기록. momentum-log.json은 15일만 남아 월말 결산 때 월초가 사라지므로 따로 쌓는다.
export const MOMENTUM_ARCHIVE = join(ROOT, 'data', 'momentum-archive.jsonl')

// 아카이브에 없는 스캔만 붙인다(timestamp 기준). 한 번 실패해도 다음 실행이 빠진 것까지 채운다. 붙인 건수를 돌려준다.
export function appendMissingScans(scans, file = MOMENTUM_ARCHIVE) {
  const have = new Set(readArchive(file).map((s) => s.timestamp))
  const add = scans.filter((s) => !have.has(s.timestamp))
  if (!add.length) return 0
  const torn = existsSync(file) && !/(^|\n)$/.test(readFileSync(file, 'utf-8')) // 쓰다 끊긴 줄에 이어 붙이지 않는다
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, (torn ? '\n' : '') + add.map((s) => JSON.stringify(s) + '\n').join(''), 'utf-8')
  return add.length
}
