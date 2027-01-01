// 모의매매 거래 집계 — 보관한 장부를 읽는 리포트(scripts/research/paper-report.mjs)용 순수 함수.
// 평균은 두 가지를 따로 낸다: tradeMean = 거래 단순 평균, dayMean = 진입일별로 묶은 평균(군집 t의 기준).
// 같은 날 진입한 거래는 시장 하나에 같이 움직이므로(10-13 09시 손절 6건 동시 발생) 판정은 dayMean·t로 한다.
import { clusteredT } from './perf-metrics.mjs'
import { baselineReturn } from './market-baseline.mjs'

const DAY = 86400_000
const utcDay = (ms) => Math.floor(ms / DAY)

// 청산 거래 목록 → 승률·평균(거래/진입일)·군집 t·시장 대비 초과·손익. daily = market-baseline.json의 daily.
export function summarizeTrades(trades, daily) {
  const rows = (trades ?? []).map((c) => {
    const d0 = utcDay(c.entryAt), n = utcDay(c.exitAt) - d0
    const m = n === 0 ? 0 : baselineReturn(daily, d0, n)
    return { ...c, day: d0, exc: m == null ? null : c.net - m }
  })
  const n = rows.length
  if (!n) return { n: 0 }
  const nets = rows.map((r) => r.net).sort((a, b) => a - b)
  const day = clusteredT(rows.map((r) => ({ day: r.day, v: r.net })))
  const exc = clusteredT(rows.filter((r) => r.exc != null).map((r) => ({ day: r.day, v: r.exc })))
  return {
    n,
    win: rows.filter((r) => r.net > 0).length / n,
    tradeMean: nets.reduce((a, b) => a + b, 0) / n,
    dayMean: day.mean, dayT: day.t, days: day.days,
    median: nets[Math.floor(n / 2)],
    excMean: exc.mean, excT: exc.t, excDays: exc.days,
    pnl: rows.reduce((s, r) => s + r.pnl, 0),
    byType: rows.reduce((a, r) => ({ ...a, [r.exitType]: (a[r.exitType] || 0) + 1 }), {}),
  }
}
