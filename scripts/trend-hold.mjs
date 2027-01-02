// 추세 보유 모의 장부 + 바닥 다지기 관찰 기록 — 매일 09:05(재시도 09:35·12:35) UpbitTrendHold 작업이 실행한다.
// 규칙은 lib/trend-hold.mjs·lib/base-watch.mjs, 설계는 docs/superpowers/specs/2027-01-01-trend-hold-design.md.
// 장부를 먼저 저장하고 관찰 기록을 한다 — 관찰 쪽 실패가 장부에 영향을 주지 않게. --dry는 아무것도 쓰지 않는다.
// 장부·관찰 기록이 없으면 새로 시작하지 않고 실패한다. 정말 처음부터 시작할 때만 --new를 붙인다.
import '../lib/env.mjs'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDayCandles, getOrderbook, getMarkets, candlesToOhlcv } from '../lib/upbit.mjs'
import { confirmedOhlcvAsOf } from '../lib/ohlcv.mjs'
import { writeJson, withLock, DATA_DIR } from '../lib/store.mjs'
import { sendTelegram } from '../lib/notify.mjs'
import { TREND, trendSignal, stepTrend, isDoneToday, utcDay } from '../lib/trend-hold.mjs'
import { readTrendState, requireWatch, backupFile, TREND_FILE } from '../lib/trend-file.mjs'
import { WATCH, dayRecord, missingDays, readWatchRecords } from '../lib/base-watch.mjs'

const DRY = process.argv.includes('--dry')
const NEW = process.argv.includes('--new')
const LAST_TRY_HOUR = 3 // 12:00 KST(03:00 UTC) 이후 실행은 그날 마지막 시도 — 일부 종목을 못 받았어도 불완전 표시로 남긴다
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (s) => console.log(`${new Date().toISOString()} ${s}`)
const won = (v) => `${Math.round(v).toLocaleString('ko-KR')}원`
const NAME = { 'KRW-BTC': '비트코인', 'KRW-ETH': '이더리움' }

// 전송 실패를 로그에 남긴다(텔레그램 미설정이면 보내지 않는다)
async function notify(text) {
  if (!process.env.TELEGRAM_TOKEN || !process.env.TELEGRAM_CHAT_ID) return
  if (!(await sendTelegram(text))) say('❌ 텔레그램 전송 실패')
}

// 백업 실패는 장부 처리에 영향을 주지 않는다
function backup(name) {
  if (DRY) return
  try { backupFile(name) } catch (e) { say(`⚠️ ${name} 백업 실패: ${e.message}`) }
}

async function runBook() {
  const now = Date.now()
  const prev = await readTrendState({ allowNew: NEW })
  if (isDoneToday(prev, now)) return say('장부: 오늘 확정봉은 이미 처리함')
  const signals = {}
  for (const m of TREND.MARKETS) {
    const raw = await getDayCandles(m, 200)
    signals[m] = Array.isArray(raw) ? trendSignal(candlesToOhlcv(raw), now) : null
  }
  const orderbooks = await getOrderbook(TREND.MARKETS)
  const { state, trades } = stepTrend(prev, { signals, orderbooks, now })
  if (!state) return say('장부: 호가를 받지 못해 시작하지 않음 — 다음 시도에서 다시')
  if (!DRY) await writeJson(TREND_FILE, state)
  for (const m of TREND.MARKETS) {
    const s = signals[m]
    say(`${NAME[m]}: ${s ? `종가 ${won(s.close)} ${s.on ? '>' : '≤'} EMA50 ${won(s.ema)} → ${s.on ? '보유' : '현금'}` : '어제 확정봉을 받지 못함 — 이번엔 건너뜀'}`)
  }
  const eq = state.equity.at(-1)
  say(`장부${DRY ? '(저장 안 함)' : ''}: 추세 ${won(eq.trend)} · 계속 보유 ${won(eq.hold)} · 절반 보유 ${won(eq.half)} · 매매 ${trades.length}건${isDoneToday(state, now) ? '' : ' · ⚠️ 오늘 처리가 끝나지 않음'}`)
  if (trades.length && !DRY) {
    await notify(['🧪 추세 보유 모의매매 (실제 주문 아님)', ...trades.map((t) => t.side === 'buy'
      ? `🟢 ${NAME[t.market]} 매수 ${won(t.price)} — 종가가 EMA50 위로 올라옴`
      : `⚪ ${NAME[t.market]} 매도 ${won(t.price)} (${t.net >= 0 ? '+' : ''}${(t.net * 100).toFixed(1)}%) — 종가가 EMA50 아래로 내려가 현금 보유`)].join('\n'))
  }
}

async function runWatch() {
  const now = Date.now(), day = utcDay(now) - 1
  const records = requireWatch(await readWatchRecords(), { allowNew: NEW })
  const days = missingDays(records, day)
  if (!days.length) return say('관찰: 오늘 기록은 이미 있음')
  const markets = (await getMarkets()).map((m) => m.market).filter((m) => !WATCH.EXCLUDE.has(m))
  if (!markets.length) return say('관찰: 종목 목록을 받지 못함 — 다음 시도에서 다시')
  const bars = {}
  for (const m of markets) {
    const raw = await getDayCandles(m, 200)
    bars[m] = Array.isArray(raw) ? confirmedOhlcvAsOf(candlesToOhlcv(raw), now) : null
    await sleep(110) // 업비트 초당 10회 제한
  }
  const fresh = []
  for (const d of days) fresh.push(dayRecord(bars, d, [...records, ...fresh]))
  const last = fresh.at(-1)
  if (!last.complete && new Date(now).getUTCHours() < LAST_TRY_HOUR) return say(`관찰: ${last.failed}종목을 받지 못함 — 다음 시도에서 다시`)
  if (!DRY) appendFileSync(join(DATA_DIR, WATCH.FILE), fresh.map((r) => JSON.stringify(r) + '\n').join(''))
  say(`관찰${DRY ? '(저장 안 함)' : ''}: ${fresh.length}일 기록 · 대상 ${last.eligible.length}종목 · 바닥 다지기 ${last.hits.map((h) => h.market.replace('KRW-', '')).join(', ') || '없음'}${last.complete ? '' : ` · ⚠️ 불완전(${last.failed}종목 실패)`}`)
}

const main = async () => {
  try { await runBook() } catch (e) {
    if (!DRY) await notify(`⚠️ 추세 보유 모의 장부 실행 실패\n${e.message}`)
    throw e
  }
  backup(TREND_FILE)
  try { await runWatch(); backup(WATCH.FILE) } catch (e) { say(`관찰 실패(장부는 저장됨): ${e.message}`); process.exitCode = 1 }
}
// 재시도가 앞 실행과 겹치면 끼어들지 않고 이번 회차를 건너뛴다
try {
  if (DRY) await main()
  else await withLock('trend-hold', main, { timeoutMs: 5_000, staleMs: 20 * 60_000, onTimeout: 'throw', heartbeatMs: 60_000 })
} catch (e) {
  if (e.code !== 'LOCK_TIMEOUT') throw e
  say('다른 실행이 진행 중 — 이번 회차 건너뜀')
}
