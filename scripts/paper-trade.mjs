// 모의매매 1회 실행 — 매시 :10 스케줄(UpbitPaper) + 스캔 직후(lib/paper-trigger.mjs, 인자 --after-scan <소스>).
// 순서: 1단계(기존 3장부) 청산 → 진입, 2단계(1,000만 원 XL 3장부) 청산 → 진입, 평가금 기록. 장부 정의는 lib/paper-books.mjs.
// 1단계를 먼저 끝내는 이유: XL 보유가 수백 건이라 청산 확인이 길어도 기존 장부의 스캔 직후 진입이 밀리지 않게(11-05까지 규칙 고정).
// 장부: data/paper-trades.json (git 추적 — 스냅샷 커밋으로 백업), 이벤트 원장: data/paper-trades-log.jsonl(추가 전용).
// 규칙·체결 모델은 lib/paper.mjs 주석. 판정은 scripts/research/paper-report.mjs.
import '../lib/env.mjs'
import { existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { getOrderbook, getMinuteCandles, getTicker, getMarkets } from '../lib/upbit.mjs'
import { readJson, writeJson, withLock, DATA_DIR } from '../lib/store.mjs'
import { sendTelegram } from '../lib/notify.mjs'
import {
  PAPER, ensureBooks, vwapFill, exitRule, scanExit, stopFill, entryHourExit, selectEntries, openPosition, closePosition,
  quoteMarket, delistedExit, overdueWindow, delistedNotice,
} from '../lib/paper.mjs'
import { BOOKS, bookByKey, limitsOf, matchCount, equityPoint } from '../lib/paper-books.mjs'

const FILE = 'paper-trades.json'
const LOG = join(DATA_DIR, 'paper-trades-log.jsonl')
const MAX_EQUITY_POINTS = 24 * 120 // 매시 1점 + 스캔 직후 실행분(시간당 약 1.6점) → 실제 보관은 약 75일. 판정(11-05)까지는 충분
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (ev) => appendFileSync(LOG, JSON.stringify({ ...ev, logAt: new Date().toISOString() }) + '\n')

const KEYS = BOOKS.map((b) => b.key)
const XL_EXIT_BUDGET_MS = 2 * 60_000 // 2단계(XL) 청산 확인 시간 한도
const startCashOf = (k) => bookByKey(k)?.startCash // 기존 장부는 undefined → PAPER.START_CASH

async function loadState() {
  const nowIso = new Date().toISOString()
  if (!existsSync(join(DATA_DIR, FILE))) {
    return { version: 1, fillModel: PAPER.FILL_MODEL, startedAt: nowIso, params: PAPER, books: ensureBooks({}, KEYS, nowIso, startCashOf), equity: [] }
  }
  const st = await readJson(FILE, null)
  // 파일이 있는데 못 읽으면 덮어쓰지 않고 멈춘다(기록 유실 방지).
  if (!st || !st.books) throw new Error(`${FILE} 읽기 실패 — 덮어쓰지 않고 중단`)
  ensureBooks(st.books, KEYS, nowIso, startCashOf)
  st.equity ||= []
  // 체결 모델이나 실험 설정이 바뀐 시각과 이전 설정을 남긴다 — 리포트가 변경 전/후를 나눠 본다
  // (실험 중간 규칙 변경이라 그대로 섞으면 안 된다). 포지션마다 fillModel도 따로 기록돼 있다.
  if ((st.fillModel ?? 1) !== PAPER.FILL_MODEL || JSON.stringify(st.params) !== JSON.stringify(PAPER)) {
    st.modelChanges = [...(st.modelChanges || []), { at: Date.now(), fillModel: PAPER.FILL_MODEL, prevParams: st.params }]
    st.fillModel = PAPER.FILL_MODEL
    st.params = PAPER
  }
  return st
}

// 업비트 캔들 원본(최신→오래된) → [{ t(ms 시작), open, high, low, close }] 오래된→최신
const toBars = (raw) => [...raw].reverse().map((c) => ({
  t: new Date(c.candle_date_time_utc + 'Z').getTime(), open: c.opening_price, high: c.high_price, low: c.low_price, close: c.trade_price,
}))

// 실행 안 조회 캐시 — 장부 6개가 같은 시장을 들고 있어도 한 번만 부른다(XL 보유 수백 건의 API 부담).
// 시간봉은 그 시장 보유 포지션 중 가장 오래된 진입을 덮는 길이로 한 번 받는다(sinceOf). scanExit는 진입 이전 봉을
// 건너뛰므로 포지션마다 따로 받던 때와 결과가 같다. 실패(null)도 캐시 — 같은 실행에서 같은 시장은 같은 "다음 회차 재확인".
// 시세 조회는 quoteMarket(별칭 → 새 코드) 기준. listed는 실행당 한 번 받는 상장 목록(실패면 빈 Set).
const cache = { hour: new Map(), minute: new Map(), sinceOf: new Map(), listed: null }
function resetCache(st) {
  cache.hour.clear(); cache.minute.clear(); cache.sinceOf.clear(); cache.listed = null
  for (const b of Object.values(st.books)) {
    for (const p of b.open) { const q = quoteMarket(p.market); cache.sinceOf.set(q, Math.min(cache.sinceOf.get(q) ?? Infinity, p.entryAt)) }
  }
}

// 200개(약 8일)를 넘게 필요하면 쪽을 넘겨 받는다 — 시세 조회 실패로 밀린 포지션도 진입 이후 봉을 다 보게(최대 HOUR_PAGES쪽).
// 정상 운영에선 보유가 7일 남짓이라 한 쪽이다. 어느 쪽이든 실패하면 이번 회차는 실패(null)로 — 일부 봉만으로 청산을
// 확정하면 앞쪽 손절을 놓친 채 영구 기록된다(minuteBars와 같은 원칙). 상한(약 33일)을 넘는 부분은 받은 데까지 쓴다.
const HOUR_PAGES = 4
async function hourCandles(market, sinceMs) {
  if (cache.hour.has(market)) return cache.hour.get(market)
  const since = Math.min(sinceMs, cache.sinceOf.get(market) ?? sinceMs)
  let need = Math.ceil((Date.now() - since) / 3600_000) + 2
  const raw = []
  let to
  for (let page = 0; page < HOUR_PAGES && need > 0; page++) {
    const got = await getMinuteCandles(market, 60, Math.min(200, need), to)
    await sleep(120)
    if (!Array.isArray(got)) { cache.hour.set(market, null); return null }
    raw.push(...got)
    need -= got.length
    if (got.length < 200) break
    to = got.at(-1).candle_date_time_utc + 'Z' // 가장 오래된 봉 — 그 이전 쪽
  }
  const seen = new Set()
  const bars = toBars(raw).filter((b) => !seen.has(b.t) && seen.add(b.t)) // 쪽 경계 중복 방어(업비트 to는 그 시각 제외)
  cache.hour.set(market, bars)
  return bars
}

// 시간 [hourStart, hourStart+1h) 의 1분봉. 실패 시 null.
async function minuteBars(market, hourStart) {
  const key = `${market}@${hourStart}`
  if (cache.minute.has(key)) return cache.minute.get(key)
  const raw = await getMinuteCandles(market, 1, 60, new Date(hourStart + 3600_000).toISOString())
  await sleep(120)
  const bars = Array.isArray(raw) ? toBars(raw).filter((m) => m.t >= hourStart && m.t < hourStart + 3600_000) : null
  if (bars) cache.minute.set(key, bars) // 성공만 캐시 — 실패를 캐시하면 같은 시장·시간의 다른 포지션 봉 안 손절이 1분봉 체결가 없이(손절가로) 확정된다
  return bars
}

const HOUR = 3600_000
const hourOf = (ms) => Math.floor(ms / HOUR) * HOUR

// 실패(빈 목록)는 캐시하지 않는다 — markEquity가 다시 받아 상폐 종목을 걸러야 ticker 요청 전체가 안 깨진다.
async function listedMarkets() {
  if (cache.listed) return cache.listed
  const s = new Set(((await getMarkets()) || []).map((m) => m.market))
  if (s.size) cache.listed = s
  return s
}

// 봉 안 손절 → 그 시간 1분봉으로 체결가를 다시 잡는다(stopFill). 조회 실패면 손절가(호가 내림).
async function refineStop(pos, exit, market = pos.market) {
  const minutes = await minuteBars(market, exit.at)
  const hit = minutes?.find((m) => m.low <= pos.stopLoss)
  return { ...exit, price: stopFill(pos.stopLoss, minutes), at: hit?.t ?? exit.at, minuteFill: !!hit }
}

// v2: 진입한 시간의 남은 분을 1분봉으로 확인. 그 시간이 다 지나고 아무 일 없으면 다시 보지 않게 표시한다.
// 조회에 실패하면 { pending: true } — 그 뒤 시간봉으로 넘어가면 진입 시간의 손절을 놓치고 더 늦은(좋은) 청산이
// 기록될 수 있어서, 이 포지션은 이번 회차를 통째로 건너뛰고 다음 회차에 다시 본다.
async function checkEntryHour(pos, now, market = pos.market) {
  if (pos.entryHourChecked) return null
  const h = hourOf(pos.entryAt)
  const bars = await minuteBars(market, h)
  if (!bars) return { pending: true }
  const exit = entryHourExit(pos, bars)
  if (exit) return { ...exit, minuteFill: true }
  if (now >= h + HOUR) pos.entryHourChecked = true // 거래 없는 분은 1분봉이 없다 — 빈 결과도 "아무 일 없음"
  return null
}

// budgetMs: 이 단계의 청산 확인 시간 한도(XL만). 넘으면 남은 포지션은 다음 회차에 본다 — 실행이 길어져 스캔 직후 실행이
// 잠금 대기(5분)를 넘기는 일을 막는다. 손절·익절·진입 시간 1분봉은 지난 봉 기록에서 첫 터치를 찾아 늦게 봐도 결과가 같지만,
// 기한 청산은 그때 호가로 체결해 늦으면 달라진다 — 그래서 기한이 된 포지션은 한도와 무관하게 본다.
// 한도가 있으면 장부를 섞어 진입이 오래된 포지션부터 본다(장부 순서대로 보면 늘 마지막 장부 random_xl만 미뤄져 대조가 기운다).
// 한도가 없는 1단계(기존 장부)는 예전과 같은 순서(장부 → 포지션)다.
async function checkExits(st, now, keys, budgetMs = Infinity) {
  const closed = []
  const t0 = Date.now()
  let deferred = 0
  const items = keys.flatMap((src) => st.books[src].open.map((pos) => [src, pos]))
  if (Number.isFinite(budgetMs)) items.sort((a, b) => a[1].entryAt - b[1].entryAt)
  for (const [src, pos] of items) {
    const book = st.books[src]
    const due = now >= pos.entryAt + pos.holdMax * 86400_000
    if (!due && Date.now() - t0 > budgetMs) { deferred++; continue }
    const q = quoteMarket(pos.market)
    const candles = await hourCandles(q, pos.entryAt)
    // 상폐·코드 변경 종목은 오류(null) 대신 빈 배열로 올 수도 있다 — 둘 다 상장 목록으로 확인한다
    const gone = !candles?.length ? delistedExit(pos, now, await listedMarkets()) : null
    if (!candles && !gone) { console.log(`  ${src} ${pos.market} 1시간봉 조회 실패 — 다음 회차에 재확인`); continue }
    if (gone) {
      console.log(`  ${src} ${pos.market} 상장 목록에 없음 — 기한 지나 마지막 가격으로 청산`)
      const c = closePosition(book, pos, gone)
      Object.assign(c, { thinBook: true, delisted: true }, q !== pos.market ? { quotedAs: q } : {})
      closed.push(c)
      log({ ev: 'close', ...c })
      continue
    }
    // 체결 모델은 포지션을 산 때의 것을 따른다(v1 포지션에 v2 규칙을 섞지 않는다)
    const v2 = (pos.fillModel ?? 1) >= 2
    let exit = v2 ? await checkEntryHour(pos, now, q) : null
    if (exit?.pending) { console.log(`  ${src} ${pos.market} 진입 시간 1분봉 조회 실패 — 다음 회차에 재확인`); continue }
    const od = overdueWindow(pos, candles, now) // 하루 넘게 밀린 포지션만 — 기한 뒤 봉은 보지 않는다
    if (!exit) exit = scanExit(pos, od ? od.bars : candles, v2)
    if (exit?.intraBar) exit = await refineStop(pos, exit, q)
    if (!exit && od?.fallback) exit = od.fallback
    if (!exit && now >= pos.entryAt + pos.holdMax * 86400_000) {
      const ob = (await getOrderbook([q]))?.[q]
      const f = ob ? vwapFill(ob.bids, { qty: pos.qty }) : null
      const last = candles.at(-1)?.close
      if (f?.filled) exit = { type: 'time', price: f.price, at: now }
      else if (last) exit = { type: 'time', price: last * (1 - PAPER.STOP_SLIP), at: now, thinBook: true }
    }
    if (!exit) continue
    const c = closePosition(book, pos, exit)
    if (exit.thinBook) c.thinBook = true
    if (exit.minuteFill != null) c.minuteFill = exit.minuteFill
    if (q !== pos.market) c.quotedAs = q
    if (exit.overdue) c.overdue = true
    closed.push(c)
    log({ ev: 'close', ...c })
  }
  if (deferred) console.log(`  청산 확인 시간 한도 — ${deferred}건은 다음 회차에 확인`)
  return closed
}

async function enterNew(st, now, defs, logs) {
  const opened = []
  for (const cfg of defs) {
    const src = cfg.key
    const book = st.books[src]
    const lim = limitsOf(cfg)
    book.lastScan ??= now - PAPER.MAX_SCAN_AGE_MS // 첫 실행: 최근 3시간 스캔만(과거 로그 전체를 stale로 세지 않게)
    const logData = (logs[cfg.file] ??= await readJson(cfg.file, { scans: [] }))
    const scans = (logData.scans || [])
      .map((s) => ({ at: new Date(s.timestamp).getTime(), picks: cfg.picksOf(s) || [] }))
      .filter((s) => Number.isFinite(s.at) && (book.lastScan == null || s.at > book.lastScan))
      .sort((a, b) => a.at - b.at)
    // 회차당 가장 최근 새 스캔 하나만 진입한다(정시 스캔은 3시간 간격이라 보통 하나). 수동 스캔이 겹쳐도
    // 한 번에 자본이 몰리지 않게 — 앞선 스캔은 건너뛴 것으로 센다.
    if (scans.length > 1) { book.skipped += scans.length - 1; book.lastScan = scans.at(-2).at }
    for (const scan of scans.slice(-1)) {
      book.lastScan = scan.at
      if (now - scan.at > PAPER.MAX_SCAN_AGE_MS) { book.skipped += 1; log({ ev: 'stale-scan', src, scanAt: scan.at }); continue }
      // 무작위 XL은 같은 스캔에서 짝 장부(main_xl)가 산 만큼만 — 같은 규모로 대조한다
      const maxPerScan = cfg.matchCount ? Math.min(lim.maxPerScan, matchCount(st, cfg.matchCount, scan.at)) : lim.maxPerScan
      const want = selectEntries(book, scan.picks, { maxPerScan, maxOpen: lim.maxOpen })
      if (!want.length) continue
      // 호가는 20종목씩 — XL이 한 스캔에 수십 종목을 사도 요청 하나의 실패가 스캔 전체를 체결 실패로 만들지 않게(기존 장부는 3종목이라 동일)
      const books = {}
      for (let i = 0; i < want.length; i += 20) Object.assign(books, (await getOrderbook(want.slice(i, i + 20).map((p) => p.market))) || {})
      const fillAt = Date.now() // 진입 시각은 호가를 받은 순간 — 청산 확인이 오래 걸려도 진입 전 분이 진입 뒤로 세지지 않게
      for (const pick of want) {
        const ob = books?.[pick.market]
        const fill = ob ? vwapFill(ob.asks, { krw: PAPER.POSITION_KRW }) : null
        if (!fill?.filled) { log({ ev: 'no-fill', src, market: pick.market }); continue }
        if (book.cash < fill.krw * (1 + PAPER.FEE)) { log({ ev: 'no-cash', src, market: pick.market }); continue }
        const pos = openPosition(book, pick, { source: src, fill, at: fillAt, scanAt: scan.at, rule: exitRule(pick, cfg.rule, fill.price) })
        opened.push(pos)
        log({ ev: 'open', ...pos })
      }
    }
  }
  return opened
}

async function markEquity(st, now) {
  // 상폐 종목이 하나라도 섞이면 업비트 ticker 요청 전체가 실패한다 — 상장 목록으로 거르고 100개씩 나눠 부른다.
  // 목록 조회가 실패(빈 배열)하면 거르지 않는다. 시세가 빠진 포지션은 equityPoint가 마지막으로 받은 가격을 쓴다.
  // 코드가 바뀐 종목은 새 코드(quoteMarket)로 받아 장부의 원래 코드에 매긴다.
  const listed = await listedMarkets()
  const held = [...new Set(Object.values(st.books).flatMap((b) => b.open.map((p) => p.market)))]
  const markets = [...new Set(held.map((m) => quoteMarket(m)))].filter((m) => !listed.size || listed.has(m))
  const quoted = {}
  for (let i = 0; i < markets.length; i += 100) for (const t of (await getTicker(markets.slice(i, i + 100))) || []) quoted[t.market] = t.trade_price
  const px = Object.fromEntries(held.filter((m) => quoted[quoteMarket(m)] != null).map((m) => [m, quoted[quoteMarket(m)]]))
  const point = equityPoint(st.books, px, now)
  st.equity = [...st.equity, point].slice(-MAX_EQUITY_POINTS)
  return point
}

async function main() {
  const i = process.argv.indexOf('--after-scan')
  if (i >= 0) console.log(`${new Date().toISOString()} 스캔 직후 실행 (${process.argv[i + 1] || '?'})`)
  // 스캔 직후 실행과 매시 :10 실행이 겹칠 수 있다. 앞 실행이 느려도 강제로 끼어들지 않고(장부 덮어쓰기 방지)
  // 5분 기다린 뒤에도 바쁘면 이번 회차를 건너뛴다 — 다음 회차가 같은 스캔(3시간 이내)을 이어서 처리한다.
  // 하트비트(1분)로 락을 갱신해서, API가 느려 20분(staleMs)을 넘겨도 살아 있는 실행의 락은 탈취되지 않는다.
  try {
    await withLock('paper-trades', run, { timeoutMs: 5 * 60_000, staleMs: 20 * 60_000, onTimeout: 'throw', heartbeatMs: 60_000 })
  } catch (e) {
    if (e.code !== 'LOCK_TIMEOUT') throw e
    console.log(`${new Date().toISOString()} 다른 모의매매 실행이 진행 중 — 이번 회차 건너뜀`)
  }
}

async function run() {
  const now = Date.now() // 잠금을 잡은 뒤의 시각 — 기다린 동안의 시간이 진입 시각에 섞이지 않게
  const st = await loadState()
  resetCache(st)
  const logs = {} // 여러 장부가 같은 monitor-log(약 10MB)를 쓴다 — 한 번만 읽고, 모든 장부가 같은 스냅샷을 본다
  const closed = [], opened = []
  for (const phase of [1, 2]) {
    const defs = BOOKS.filter((b) => b.phase === phase)
    closed.push(...await checkExits(st, now, defs.map((b) => b.key), phase === 2 ? XL_EXIT_BUDGET_MS : Infinity))
    opened.push(...await enterNew(st, now, defs, logs))
  }
  const eq = await markEquity(st, now)
  st.lastRun = new Date(now).toISOString()
  await writeJson(FILE, st)
  // 상장 목록에 없어 닫은 포지션 알림은 장부 저장 뒤 한 번에 — 저장 전에 죽으면 다음 회차에 다시 닫히며 알림이 겹친다
  const gone = closed.filter((c) => c.delisted)
  if (gone.length) await sendTelegram(gone.map((c) => delistedNotice(c.source, c)).join('\n')) // 실패해도 no-op(false)
  const pct = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}%`
  for (const c of closed) console.log(`청산 ${c.source} ${c.korean_name || c.market} ${c.exitType} ${pct(c.net)}`)
  for (const o of opened) console.log(`진입 ${o.source} ${o.korean_name || o.market} @${o.entryPrice} (스캔가 ${o.scanPrice})`)
  for (const [src, b] of Object.entries(st.books)) {
    console.log(`[${src}] 보유 ${b.open.length} · 청산 ${b.closed.length} · 현금 ${Math.round(b.cash)} · 평가 ${eq[src]} (${pct(eq[src] / (b.startCash ?? PAPER.START_CASH) - 1)})`)
  }
}

main().catch(async (e) => { console.error(e); await sendTelegram(`❌ 모의매매 실패: ${e.message}`); process.exit(1) })
