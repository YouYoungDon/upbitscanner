// 추세 보유 장부·관찰 기록 파일의 읽기와 백업. 두 기록은 2027-01-02에 시작한 1년짜리 사전 등록 실험이고 git에 없다.
// 그래서 파일이 없거나 깨졌을 때 조용히 새로 시작하지 않는다 — 되살리도록 알리고 멈춘다.
import { existsSync, mkdirSync, copyFileSync, readdirSync, unlinkSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DATA_DIR } from './store.mjs'

export const TREND_FILE = 'trend-hold.json'
export const BACKUP_DIR = 'archive/trend-hold'
export const BACKUP_KEEP = 14
const RESTORE = `data/${BACKUP_DIR} 백업에서 되살리세요`

// allowNew: 처음 시작할 때만 쓴다(scripts/trend-hold.mjs --new). 깨진 파일은 이때도 덮어쓰지 않는다.
export async function readTrendState({ dir = DATA_DIR, allowNew = false } = {}) {
  let raw
  try { raw = await readFile(join(dir, TREND_FILE), 'utf8') } catch (e) {
    if (e.code !== 'ENOENT') throw e
    if (allowNew) return null
    throw new Error(`장부 파일(${TREND_FILE})이 없습니다 — ${RESTORE}`)
  }
  let state = null
  try { state = JSON.parse(raw) } catch { /* 아래에서 알린다 */ }
  if (!state?.books) throw new Error(`장부 파일(${TREND_FILE})을 읽지 못했습니다 — ${RESTORE}`)
  return state
}

export function requireWatch(records, { allowNew = false } = {}) {
  if (!records.length && !allowNew) throw new Error(`관찰 기록(base-watch.jsonl)이 없습니다 — ${RESTORE}`)
  return records
}

// 날짜별 사본을 남기고 BACKUP_KEEP개보다 오래된 것은 지운다. 읽기에 성공한 파일에만 부른다.
export function backupFile(name, { dir = DATA_DIR, now = Date.now() } = {}) {
  const src = join(dir, name), to = join(dir, BACKUP_DIR)
  if (!existsSync(src)) return
  mkdirSync(to, { recursive: true })
  copyFileSync(src, join(to, `${new Date(now).toISOString().slice(0, 10)}-${name}`))
  const mine = readdirSync(to).filter((f) => /^\d{4}-\d\d-\d\d-/.test(f) && f.slice(11) === name).sort()
  for (const f of mine.slice(0, -BACKUP_KEEP)) unlinkSync(join(to, f))
}
