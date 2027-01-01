// 종목 정밀 점검 — 추세·W자 구조·하락배열 해제 시나리오·BTC 동조성 + 우리 스캔·모의매매 기록.
// 읽기 전용(data/ 읽기만, 업비트 공개 API). 사용: node scripts/research/market/coin-check.mjs XPL SHIB ...
// (한글 이름도 된다: 플라즈마 — 업비트 korean_name과 정확히 같아야 함)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { calcRSI, calcEMA } from '../../../lib/indicators.mjs'
import { getMarkets, getTicker } from '../../../lib/upbit.mjs'
import { emaGap, bearEpisodes, doubleBottom, daysToCross, priceToCrossWithin, corrBeta } from '../../../lib/market-tech.mjs'
import { dayHistory, sleep, pct, neckStatus, LIVE_NOTE } from './day-history.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const args = process.argv.slice(2)
if (!args.length) { console.error('사용: coin-check.mjs <심볼|한글이름> ...'); process.exit(1) }

const jsonl = (f) => readFileSync(join(ROOT, 'data', f), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const archive = jsonl('scan-archive.jsonl'), plog = jsonl('archive/paper-2026/paper-trades-log.jsonl')
const markets = await getMarkets()
const btc = await dayHistory('KRW-BTC', 1).catch(() => []) // 실패하면 BTC 비교만 빠진다
const btcRet = new Map(btc.slice(1).map((b, i) => [b.d, b.close / btc[i].close - 1]))

for (const a of args) {
  try { await one(a) } catch (e) { console.log(`\n## ${a}: 분석 실패(${e.message}) — 다음 종목으로`) }
}

async function one(a) {
  const info = markets.find((m) => m.market === `KRW-${a.toUpperCase()}` || m.korean_name === a)
  if (!info) { console.log(`\n## ${a}: 업비트 KRW 마켓에서 못 찾음(스테이블 제외)`); return }
  const m = info.market
  const bars = await dayHistory(m, 3).catch(() => []); await sleep(150)
  if (bars.length < 2) { console.log(`\n## ${info.korean_name} (${m}): 일봉 데이터 없음(API 실패 또는 신규 상장)`); return }
  const t = (await getTicker([m]))?.[0]
  const cl = bars.map((b) => b.close), last = cl.at(-1), n = cl.length
  const g = emaGap(cl), ep = bearEpisodes(cl), w = doubleBottom(bars, 45, 5)
  const e200 = n >= 200 ? calcEMA(cl, 200).at(-1) : null
  const ma20 = n >= 20 ? cl.slice(-20).reduce((s, v) => s + v, 0) / 20 : null
  const hi = bars.reduce((x, b) => (b.high > x.high ? b : x)), lo = bars.reduce((x, b) => (b.low < x.low ? b : x))
  const v5 = n >= 21 ? bars.slice(-6, -1).reduce((s, b) => s + b.value, 0) / 5 : NaN, v20 = n >= 21 ? bars.slice(-21, -1).reduce((s, b) => s + b.value, 0) / 20 : NaN
  const recent = bars.slice(-61)
  const rets = recent.slice(1).map((b, i) => [b.d, b.close / recent[i].close - 1]).filter(([d]) => btcRet.has(d))
  const cb = rets.length >= 20 ? corrBeta(rets.map(([, r]) => r), rets.map(([d]) => btcRet.get(d))) : null
  const vol30 = rets.length >= 10 ? Math.sqrt(rets.slice(-30).reduce((s, [, r]) => s + r * r, 0) / Math.min(30, rets.length)) : NaN
  const ch = (k) => (n > k ? pct(last / cl[n - 1 - k] - 1) : '-')

  console.log(`\n## ${info.korean_name} (${m}) · 일봉 ${n}개(첫 ${bars[0].d})${info.warning ? ' · ⚠️투자유의' : ''}${info.caution ? ' · ⚠️주의' : ''}`)
  console.log(`가격 ${last} · 24h 거래대금 ${Math.round((t?.acc_trade_price_24h ?? 0) / 1e8)}억 · 7일 ${ch(7)} · 30일 ${ch(30)} · 90일 ${ch(90)} (BTC 7일 ${btc.length >= 8 ? pct(btc.at(-1).close / btc.at(-8).close - 1) : '-'})`)
  console.log(`기간 고점 ${hi.high}(${hi.d}) 대비 ${pct(last / hi.high - 1)} · 기간 저점 ${lo.low}(${lo.d}) 대비 ${pct(last / lo.low - 1)}`)
  console.log(`RSI ${calcRSI(cl)?.toFixed(1) ?? '-'} · MA20 ${ma20 ? `${last > ma20 ? '위' : '아래'}(${pct(last / ma20 - 1)})` : '-'} · EMA20/50 간격 ${n >= 50 ? `${pct(g.gap)} ${LIVE_NOTE}` : `- (일봉 ${n}개, 50개 미만)`} · EMA200 ${e200 ? pct(last / e200 - 1) : '-'} · 거래대금 5일/20일 ${Number.isFinite(v5 / v20) ? (v5 / v20).toFixed(2) + '배' : '-'}`)
  console.log(cb ? `BTC ${rets.length}일 상관 ${cb.corr.toFixed(2)} · 베타 ${cb.beta.toFixed(2)} · 일간 변동성(30일) ${(vol30 * 100).toFixed(1)}%` : `BTC 상관: 겹치는 일봉 ${rets.length}개 — 계산 생략`)
  if (w) console.log(`W자: 1차 저점 ${w.first.low}(${bars[w.first.i].d}) · 목선 ${w.neck} · 2차 저점 ${w.second.low}(${bars[w.second.i].d}, ${w.higherLow ? '더 높음 → W자 후보' : '더 낮음 → 하락 지속'}) · ${neckStatus(w)}`)
  else console.log('W자: 최근 45일에 뚜렷한 두 바닥 없음')
  if (ep.current) {
    const s = (dr) => { const r = daysToCross(g.e20, g.e50, last, dr); return r ? `${r.days}일(${r.price.toPrecision(3)})` : '안 됨' }
    console.log(`하락배열 ${ep.current.days}일째(${bars[ep.current.start].d}~) · 가장 깊은 간격 ${pct(ep.current.minGap)}`)
    console.log(`해제 시나리오: 횡보 ${s(0)} · 매일 +0.5% ${s(0.005)} · +1% ${s(0.01)} · +2% ${s(0.02)} · 30일 안 해제엔 ${priceToCrossWithin(g.e20, g.e50, 30).toPrecision(3)}(${pct(priceToCrossWithin(g.e20, g.e50, 30) / last - 1, 0)}) 유지 필요`)
  } else console.log(n > 60 ? '하락배열 아님(EMA20 ≥ EMA50)' : `하락배열 판정 불가(일봉 ${n}개 — EMA50이 덜 익음)`)
  const past = ep.episodes.filter((e) => e.len >= 10)
  if (past.length) console.log(`지난 하락배열: ${past.map((e) => `${bars[e.start].d}~${bars[e.end].d} ${e.len}일(해제가 저점 ${pct(e.crossVsLow, 0)})`).join(' · ')}`)

  let bN = 0, sN = 0, lastB, lastS, inUni = 0; const sigs = {}
  for (const s of archive) {
    if ((s.universe || []).includes(m)) inUni++
    const b = (s.buy || []).find((x) => x.market === m), se = (s.sell || []).find((x) => x.market === m)
    if (b) { bN++; lastB = s.timestamp; for (const x of b.signals || []) sigs[`매수:${x}`] = (sigs[`매수:${x}`] || 0) + 1 }
    if (se) { sN++; lastS = s.timestamp; for (const x of se.signals || []) sigs[`매도:${x}`] = (sigs[`매도:${x}`] || 0) + 1 }
  }
  const top = Object.entries(sigs).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => `${k} ${v}`).join(', ')
  console.log(`스캔(${archive.length}회 중 유니버스 ${inUni}회): 매수 ${bN}회(마지막 ${lastB?.slice(0, 10) ?? '-'}) · 매도 ${sN}회(마지막 ${lastS?.slice(0, 10) ?? '-'}) · ${top || '-'}`)
  const by = {}
  for (const e of plog) if (e.ev === 'close' && e.market === m) (by[e.source] ??= []).push(e)
  const open = plog.filter((e) => e.ev === 'open' && e.market === m).length
  console.log(`모의매매: 진입 ${open}건 · ` + (Object.entries(by).map(([k, v]) => `${k} ${v.length}건 평균 ${pct(v.reduce((s, e) => s + e.net, 0) / v.length)} (${v.map((e) => e.exitType).join('/')})`).join(' · ') || '청산 없음'))
}
