import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readTrendState, requireWatch, backupFile, BACKUP_KEEP } from '../lib/trend-file.mjs'
import { loadTrendView } from '../lib/trend-hold.mjs'
import { formatPaper } from '../lib/bot-commands.mjs'
import { parseWatchRecords } from '../lib/base-watch.mjs'

let dir
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'trend-file-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const put = (s, f = 'trend-hold.json') => writeFileSync(join(dir, f), s)

describe('readTrendState — 1년 장부가 조용히 새로 시작되지 않게', () => {
  it('정상 장부를 읽는다', async () => {
    put('{"books":{},"equity":[]}')
    expect(await readTrendState({ dir })).toEqual({ books: {}, equity: [] })
  })
  it('없으면 백업 위치를 알려 주며 실패하고, 새로 시작한다고 명시했을 때만 null', async () => {
    await expect(readTrendState({ dir })).rejects.toThrow(/trend-hold\.json.*없.*data\/archive\/trend-hold/)
    expect(await readTrendState({ dir, allowNew: true })).toBeNull()
  })
  it('깨졌거나 장부 모양이 아니면 새로 시작한다고 해도 실패한다', async () => {
    for (const s of ['{"books":{', '', 'null', '{}']) {
      put(s)
      await expect(readTrendState({ dir })).rejects.toThrow(/읽지 못/)
      await expect(readTrendState({ dir, allowNew: true })).rejects.toThrow(/읽지 못/)
    }
  })
})

describe('관찰 기록', () => {
  it('비었으면 새로 시작한다고 명시했을 때만 통과', () => {
    expect(() => requireWatch([])).toThrow(/base-watch\.jsonl/)
    expect(requireWatch([], { allowNew: true })).toEqual([])
    expect(requireWatch([{ day: 1 }])).toEqual([{ day: 1 }])
  })
  it('깨진 줄은 몇 번째 줄인지 알려 준다', () => {
    expect(parseWatchRecords('{"day":1}\n{"day":2}\n')).toEqual([{ day: 1 }, { day: 2 }])
    expect(() => parseWatchRecords('{"day":1}\n{"da')).toThrow(/base-watch\.jsonl\) 2번째 줄/)
  })
})

describe('backupFile — 날짜별 백업', () => {
  it('하루 한 파일, 최근 것만 남기고 다른 파일의 백업은 건드리지 않는다', () => {
    put('w', 'base-watch.jsonl')
    backupFile('base-watch.jsonl', { dir, now: 0 })
    for (let d = 0; d < BACKUP_KEEP + 3; d++) { put(`v${d}`); backupFile('trend-hold.json', { dir, now: Date.UTC(2027, 0, 2 + d) }) }
    const files = readdirSync(join(dir, 'archive', 'trend-hold')).sort(), mine = files.filter((f) => f.endsWith('trend-hold.json'))
    expect(mine).toHaveLength(BACKUP_KEEP)
    expect(mine[0]).toBe('2027-01-05-trend-hold.json')
    expect(readFileSync(join(dir, 'archive', 'trend-hold', mine.at(-1)), 'utf8')).toBe(`v${BACKUP_KEEP + 2}`)
    expect(files).toContain('1970-01-01-base-watch.jsonl')
  })
  it('원본이 없으면 아무것도 하지 않는다', () => {
    backupFile('trend-hold.json', { dir, now: 0 })
    expect(existsSync(join(dir, 'archive'))).toBe(false)
  })
})

describe('loadTrendView — 실패를 "시작 전"으로 보이지 않는다', () => {
  const book = () => ({ cash: 0, qty: 1 }), M = (f) => ({ 'KRW-BTC': f(), 'KRW-ETH': f() })
  const state = { startDay: 20820, startedAt: 'x', lastRun: 'x', lastDay: {}, signals: {}, trades: [], missed: [], equity: [{ day: 20820, trend: 1e7, hold: 1e7, half: 1e7 }],
    books: { trend: M(book), hold: M(book), half: { reserve: 0, ...M(book) } } }
  const getTicker = async () => [{ market: 'KRW-BTC', trade_price: 1 }, { market: 'KRW-ETH', trade_price: 1 }]
  const fail = (m) => async () => { throw new Error(m) }

  it('장부를 못 읽으면 error를 주고, 봇도 그대로 알린다', async () => {
    const v = await loadTrendView({ readState: fail('장부 없음'), readWatch: async () => null, getTicker })
    expect(v).toEqual({ error: '장부 없음' })
    expect(formatPaper(v)).toContain('장부 없음')
    expect(formatPaper(v)).not.toContain('아직 시작되지 않았습니다')
  })
  it('관찰 기록만 깨지면 장부는 정상으로 보이고 관찰 쪽에만 오류를 준다', async () => {
    const v = await loadTrendView({ readState: async () => state, readWatch: fail('2번째 줄'), getTicker })
    expect(v.books.trend.equity).toBe(2)
    expect(v.watch).toEqual({ error: '2번째 줄' })
  })
})
