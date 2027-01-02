import '../lib/env.mjs' // .env 로드(스케줄러 환경 캐시 미스 대비) — Telegram 알림 토큰 확보
import { getDayCandles, candlesToOhlcv } from '../lib/upbit.mjs'
import { confirmedOhlcvAsOf, ensureMinConfirmed } from '../lib/ohlcv.mjs'
import { scoreMomentum, MIN_MOMENTUM_SCORE, sameDayOverheat } from '../lib/momentum.mjs'
import { readJson, writeJson, rollingAppend, keepRecent, withLock } from '../lib/store.mjs'
import { getScanUniverse, BATCH, DELAY, sleep, liquidityPenalty, upbitDominancePenalty } from '../lib/scan-universe.mjs'
import { ensureCgData } from '../lib/cg-data.mjs'
import { sendTelegram } from '../lib/notify.mjs'
import { ensureEvents, applyEventDefense } from '../lib/exchange-events.mjs'
import { readPositions } from '../lib/positions.mjs'
import { ensureKimchi, splitPremiumHot } from '../lib/kimchi.mjs'
import { appendMissingScans } from '../lib/archive.mjs'

// 최근 15일 보관 — 주간 분석이 14일 창으로 +3/+7일 적중률을 본다. 30회(3.7일)였을 땐 그 칸이 늘 비었다(2026-10-19 QA).
// 횟수가 아니라 기간으로 자른다(수동 실행이 끼어도 14일이 남게). MAX_SCANS는 폭주 대비 상한일 뿐이다.
// 영구 기록은 momentum-archive.jsonl에 따로 쌓는다(월말 결산용, 2027-01-02부터).
const KEEP_MS = 15 * 86400_000
const MAX_SCANS = 400

async function main() {
  const { targets, nameOf, total, tradePrice, warnOf } = await getScanUniverse()
  if (!targets.length) { console.error('스캔 대상 없음 (마켓/유동성 조회 실패)'); process.exit(1) }
  console.log(`모멘텀 스캔 대상 ${targets.length}종목 (전체 ${total})`)

  const cg = await ensureCgData(targets, { allowFetch: false }) // 캐시만 읽기 (monitor가 갱신 주체)

  let picks = []
  const chase = [] // 당일 과열 → 추격주의(매수 목록 제외)
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH)
    await Promise.all(chunk.map(async (market) => {
      const candles = await getDayCandles(market, 201)
      if (!candles || candles.length < 61) return
      const ohlcv = candlesToOhlcv(candles)
      const confirmed = ensureMinConfirmed(confirmedOhlcvAsOf(ohlcv, Date.now()), 60)
      if (!confirmed) return
      let { score, signals } = scoreMomentum(confirmed)
      const { liqMult, lowLiq, label: liqLabel } = liquidityPenalty(tradePrice[market])
      if (liqMult < 1) { score = +(score * liqMult).toFixed(1); signals = [...signals, liqLabel] }
      // 업비트 단독 펌프 감점 (코인게코 글로벌 거래대금 대비 비중)
      const dom = upbitDominancePenalty(tradePrice[market], cg.byMarket[market]?.globalVolKrw)
      if (dom.mult < 1) { score = +(score * dom.mult).toFixed(1); signals = [...signals, dom.label] }
      const warn = warnOf[market]
      // 경고(상폐심사급)는 추세지속 후보에서 제외. 주의는 ⚠️배지로 표시만.
      if (score >= MIN_MOMENTUM_SCORE && warn !== 'warning') {
        const pick = { market, korean_name: nameOf[market], price: ohlcv.at(-1).close, priceBasis: 'live', score, signals } // 지금 가격(확정 종가는 최대 ~21h 묵음)
        if (lowLiq) pick.lowLiquidity = true
        if (dom.share != null) pick.dominance = { share: dom.share, mult: dom.mult }
        if (warn) pick.warn = warn
        // 당일 과열 픽은 매수 목록이 아니라 추격주의 목록으로(lib/momentum.mjs 근거 주석)
        const oh = sameDayOverheat(confirmed)
        if (oh.hot) chase.push({ ...pick, chase: oh.reason })
        else picks.push(pick)
      }
    }))
    await sleep(DELAY)
  }

  // 거래소 이벤트 방어 — 상폐 코인 제외·입출금중단/유의 감점+⚠️태그. 이벤트 알림은 monitor 전담(중복 방지).
  const events = await ensureEvents(targets, { positions: readPositions(), alerting: false }) // 알림은 monitor 전담
  const beforeDef = picks.length
  picks = applyEventDefense(picks, events.byMarket)
  console.log(`거래소이벤트 방어: 감시 ${Object.keys(events.byMarket).length}종목${events.reason ? ` (${events.reason})` : ''}, 제외 ${beforeDef - picks.length}건`)
  // 국내 과열(BTC 대비 프리미엄 +3%p↑) 픽도 추격주의로 — lib/kimchi.mjs splitPremiumHot 근거 주석.
  // 조회 실패면 아무것도 옮기지 않는다.
  const kimchi = await ensureKimchi(['KRW-BTC', ...picks.map((p) => p.market)])
  const split = splitPremiumHot(picks, kimchi)
  picks = split.keep
  for (const h of split.hot) chase.push({ ...h, chase: `국내 과열 김치프 BTC 대비 +${(h.kimchi.rel * 100).toFixed(1)}%p` })
  picks.sort((a, b) => b.score - a.score)

  // 락 안에서 fresh 재읽기 → 증가 → 쓰기. 수동 실행이 정시 실행과 겹쳐도 갱신유실 없음.
  let scanNum
  await withLock('momentum-log', async () => {
    const fresh = await readJson('momentum-log.json', { started: new Date().toISOString(), totalScans: 0, scans: [] })
    fresh.totalScans = (fresh.totalScans || 0) + 1
    fresh.scans = keepRecent(rollingAppend(fresh.scans || [], { timestamp: new Date().toISOString(), picks, chase }, MAX_SCANS), KEEP_MS)
    await writeJson('momentum-log.json', fresh)
    scanNum = fresh.totalScans
    try { appendMissingScans(fresh.scans) } catch (e) { console.error(`모멘텀 영구 기록 실패(다음 스캔이 채움): ${e.message}`) }
  })

  console.log(`모멘텀 스캔 #${scanNum} 완료 — 추세지속 ${picks.length}종목 (추격주의 ${chase.length}종목 제외 — 당일 과열·국내 과열)`)
  console.log('상위:', picks.slice(0, 5).map((p) => `${p.korean_name}(${p.score})`).join(', ') || '없음')

  await notifyTelegram(picks)
}

// Telegram 알림 (TELEGRAM_TOKEN, TELEGRAM_CHAT_ID 설정 시 추세지속 상위 5개 전송)
async function notifyTelegram(picks) {
  const TG_TOKEN = process.env.TELEGRAM_TOKEN
  const TG_CHAT_ID = process.env.TELEGRAM_CHAT_ID
  if (!TG_TOKEN || !TG_CHAT_ID || picks.length === 0) return
  const lines = picks.slice(0, 5).map((p) => `• ${p.korean_name}(${p.market.replace('KRW-', '')}) score ${p.score}${p.event ? ' ' + p.event.label : ''}`)
  const when = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })
  const msg = `🚀 모멘텀 스캔 ${when}\n추세지속 ${picks.length}개\n\n${lines.join('\n')}`
  try {
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TG_CHAT_ID, text: msg }),
      signal: AbortSignal.timeout(5_000),
    })
  } catch { /* 네트워크 오류 시 무시 */ }
}

main().catch(async (e) => { console.error(e); await sendTelegram(`❌ 모멘텀 스캔 실패: ${e.message}`); process.exit(1) })
