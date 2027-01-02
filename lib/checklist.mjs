// 개별분석 화면의 "사기 전 확인" 체크리스트(순수 함수). 오를 코인을 고르는 점수가 아니라 피할 조건을 짚는다.
// 2027-01-02 재점검: 매수 점수는 이후 수익과 관계가 없었고(알트 286종목 일봉 26만 건), 아래 주의 조건만 세 기간 모두 시장보다 나빴다.
// 항상 확정 일봉으로 판단한다 — 4시간·1시간봉에서는 효과가 확인되지 않았다. 스캐너 점수에는 쓰지 않는다.
import { analyzeMarket } from './analyze.mjs'
import { calcVolRatio } from './indicators.mjs'
import { confirmedOhlcvAsOf } from './ohlcv.mjs'
import { trendSignal, utcDay } from './trend-hold.mjs'

export const CHECK = {
  VOLUME_X: 2,
  SELL_MIN: 6, // 가중치를 곱하지 않은 매도 점수. 매주 바뀌는 학습 가중치를 쓰면 측정한 성적과 어긋난다
  SELL_BARS: 61,
  MIN_VALUE: 5e8,
  // 이후 7일, 같은 날 알트 평균 대비 %p [2021~23, 2024~25, 2026]. 측정: scripts/research/score-check/
  PAST: { volumeUp: [-1.94, -1.80, -1.83], volumeDown: [-2.12, -1.59, -2.36], sell: [-1.10, -0.97, -1.08] },
}

const flag = (bad) => (bad ? 'caution' : 'ok')

// dayBars·btcBars: 일봉 ohlcv(오래된→최신, 진행 중인 봉 포함 가능). 조회에 실패했으면 null → '확인 불가'.
export function buildChecklist({ market, dayBars, btcBars, now }) {
  const isBtc = market === 'KRW-BTC'
  const bars = confirmedOhlcvAsOf(dayBars, now).slice(-200)
  const fresh = bars.length > 0 && Math.floor(bars.at(-1).time / 86400) === utcDay(now) - 1

  const own = isBtc || market === 'KRW-ETH'
  const t = trendSignal(own ? dayBars : btcBars, now)
  const items = [{ key: 'market', symbol: own ? market.slice(4) : 'BTC', status: t ? flag(!t.on) : 'unknown', close: t?.close ?? null, ema: t?.ema ?? null }]

  if (!isBtc) { // 거래량·매도 신호의 과거 성적은 BTC를 뺀 알트로 쟀다
    const ratio = fresh ? calcVolRatio(bars.map((b) => b.volume)) : null
    const up = ratio == null ? null : bars.at(-1).close > bars.at(-2).close
    items.push({ key: 'volume', status: ratio == null ? 'unknown' : flag(ratio >= CHECK.VOLUME_X), ratio, up, past: up ? CHECK.PAST.volumeUp : CHECK.PAST.volumeDown })

    const a = fresh && bars.length >= CHECK.SELL_BARS ? analyzeMarket(bars) : null
    items.push({ key: 'sell', status: a ? flag(a.sellScore >= CHECK.SELL_MIN) : 'unknown', score: a?.sellScore ?? null,
      signals: a ? a.scoreBreakdown.sell.items.map((x) => x.label) : [], past: CHECK.PAST.sell })
  }

  const value = bars.length >= 20 ? bars.slice(-20).map((b) => b.tradeValue).sort((x, y) => x - y)[10] : null
  items.push({ key: 'liquidity', status: Number.isFinite(value) ? flag(value < CHECK.MIN_VALUE) : 'unknown', value })

  const count = (s) => items.filter((x) => x.status === s).length
  return { items, cautions: count('caution'), unknown: count('unknown') }
}
