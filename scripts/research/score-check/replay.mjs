// 종목·봉마다 analyzeMarket(확정봉 200개, 개별분석 화면과 같은 방식)을 재생해 점수·신호·이후 수익을 저장한다. 워커 8개.
// 인자: <입력> <출력> <20봉 거래대금 중간값 하한(원)> <보유 봉 수,...>  파일은 모두 data/research/ 안의 이름
// wB·wS만 그때의 data/signal-weights.json(매주 바뀜)을 쓴다. B·S는 가중치 없는 점수다.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { readFileSync, writeFileSync } from 'node:fs'
const R = new URL('../../../', import.meta.url).href, DATA = new URL('data/research/', R)
const END = Date.parse('2027-01-01') / 864e5 // 일봉은 2027-01-01 시가까지만 쓴다. 나중에 다시 받아도 같은 기간을 잰다
if (isMainThread) {
  const [, , inp, out, minV, hs] = process.argv
  const L = JSON.parse(readFileSync(new URL(inp, DATA))), ms = Object.keys(L).filter((m) => !['KRW-BTC', 'KRW-USDT', 'KRW-USDC', 'KRW-USDS', 'KRW-USDE', 'KRW-USD1', 'KRW-DAI', 'KRW-TUSD'].includes(m))
  const N = 8, all = []
  await Promise.all(Array.from({ length: N }, (_, i) => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { inp, ms: ms.filter((_, k) => k % N === i), minV: +minV, hs: hs.split(',').map(Number) } })
    w.on('message', (r) => { for (const x of r) all.push(x) }); w.on('error', no); w.on('exit', ok)
  })))
  writeFileSync(new URL(out, DATA), JSON.stringify(all)); console.log(out, 'obs', all.length, 'coins', new Set(all.map((x) => x.m)).size)
} else {
  const { analyzeMarket } = await import(R + 'lib/analyze.mjs'), { keyOf } = await import(R + 'lib/signals.mjs'), { calcEMA } = await import(R + 'lib/indicators.mjs')
  const W = JSON.parse(readFileSync(new URL(R + 'data/signal-weights.json')))
  const { inp, ms, minV, hs } = workerData, L = JSON.parse(readFileSync(new URL(inp, DATA))), rows = []
  for (const m of ms) {
    const b = L[m].filter(([t]) => t > 1e6 || t <= END).map(([t, open, high, low, close, v]) => ({ t, open, high, low, close, volume: v / ((high + low + close) / 3) , v }))
    for (let i = 60; i < b.length - 1; i++) {
      const vs = b.slice(i - 19, i + 1).map((x) => x.v).sort((a, c) => a - c)[10]
      if (vs < minV) continue
      const a = analyzeMarket(b.slice(Math.max(0, i - 199), i + 1), {}), w = analyzeMarket(b.slice(Math.max(0, i - 199), i + 1), { weights: W })
      const e = b[i + 1].open, r = hs.map((h) => b[i + 1 + h] ? +(b[i + 1 + h].open / e - 1).toFixed(5) : null), I = a.indicators
      const key = (x) => keyOf(x.label) ?? x.label
      rows.push({ m, t: b[i].t, B: +a.buyScore.toFixed(2), S: +a.sellScore.toFixed(2), wB: +w.buyScore.toFixed(2), wS: +w.sellScore.toFixed(2), b: a.scoreBreakdown.buy.items.map(key), s: a.scoreBreakdown.sell.items.map(key), c: a.scoreBreakdown.buy.combos.map((x) => x.label), rsi: I.rsi, r })
    }
  }
  parentPort.postMessage(rows)
}
