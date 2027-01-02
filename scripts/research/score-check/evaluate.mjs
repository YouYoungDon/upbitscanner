// 점수 구간별·신호별 이후 수익(같은 봉의 적격 종목 평균 대비, 날짜로 묶고 HAC t). 인자: <replay 출력> day|bar <HAC 시차,...>
import { readFileSync } from 'node:fs'
const { hacT } = await import('../../../lib/perf-metrics.mjs')
const [, , f, mode, lagS] = process.argv, O = JSON.parse(readFileSync(new URL('../../../data/research/' + f, import.meta.url))), H = O[0].r.length, lag = lagS.split(',').map(Number)
const dayOf = mode === 'day' ? (t) => t : (t) => Math.floor(t / 86400)
const D = (s) => Date.parse(s) / 864e5
const P = mode === 'day' ? [['21-23', D('2021-03-01'), D('2024-01-01')], ['24-25', D('2024-01-01'), D('2026-01-01')], ['2026', D('2026-01-01'), 1e9]] : (() => { const d = O.map((x) => dayOf(x.t)).sort((a, b) => a - b), mid = d[d.length >> 1]; return [['first', 0, mid], ['second', mid, 1e9]] })()
const W = (v) => Math.max(-0.5, Math.min(0.5, v)), G = new Map()
for (const x of O) { let g = G.get(x.t); if (!g) G.set(x.t, g = []); g.push(x) }
for (const g of G.values()) for (let h = 0; h < H; h++) { const v = g.filter((x) => x.r[h] != null), mu = v.reduce((s, x) => s + W(x.r[h]), 0) / v.length; for (const x of v) (x.x ??= [])[h] = W(x.r[h]) - mu }
const cell = (sel, h) => P.map(([n, a, b]) => {
  const rows = sel.filter((x) => { const d = dayOf(x.t); return d >= a && d < b && x.x?.[h] != null }).map((x) => ({ day: dayOf(x.t), v: x.x[h] }))
  const by = new Map(); for (const r of rows) { const q = by.get(r.day) ?? [0, 0]; q[0] += r.v; q[1]++; by.set(r.day, q) }
  const s = [...by].sort((p, q) => p[0] - q[0]).map(([, q]) => q[0] / q[1]), t = s.length > 9 ? hacT(s, lag[h]) : null, m = s.reduce((p, q) => p + q, 0) / (s.length || 1)
  return `${(m * 100).toFixed(2).padStart(6)}(${t == null ? ' -' : t.toFixed(1)})`.padEnd(13)
}).join('')
const line = (name, sel) => console.log(name.padEnd(24), String(sel.length).padStart(7), lag.map((_, h) => cell(sel, h)).join('| '))
console.log('periods', P.map((p) => p[0]).join(' '), '| horizons (bars)', lagS, '| mean excess % (HAC t)')
const bk = [[0, 0], [0.01, 2.99], [3, 5.99], [6, 8.99], [9, 99]]
for (const [k, nm] of [['B', 'buy'], ['S', 'sell'], ['wB', 'buy live-weights'], ['wS', 'sell live-weights']]) for (const [a, b] of bk) line(`${nm} ${a}~${b}`, O.filter((x) => x[k] >= a && x[k] <= b))
line('falling knife GC+bear', O.filter((x) => x.b.some((l) => l.includes('골든크로스')) && x.s.includes('EMA 하락배열')))
line('GC without bear', O.filter((x) => x.b.some((l) => l.includes('골든크로스')) && !x.s.includes('EMA 하락배열')))
console.log('-- rank IC of net score (buy-sell), and buy, sell')
const rank = (a) => { const i = a.map((v, k) => [v, k]).sort((p, q) => p[0] - q[0]), r = []; for (let s = 0; s < i.length;) { let e = s; while (e < i.length && i[e][0] === i[s][0]) e++; for (let k = s; k < e; k++) r[i[k][1]] = (s + e - 1) / 2; s = e } return r }
const corr = (a, b) => { const n = a.length, p = a.reduce((x, y) => x + y) / n, q = b.reduce((x, y) => x + y) / n; let u = 0, v = 0, w = 0; for (let i = 0; i < n; i++) { u += (a[i] - p) * (b[i] - q); v += (a[i] - p) ** 2; w += (b[i] - q) ** 2 } return v && w ? u / Math.sqrt(v * w) : null }
for (const [nm, fn] of [['net', (x) => x.B - x.S], ['net live-w', (x) => x.wB - x.wS], ['buy', (x) => x.B], ['sell', (x) => x.S]]) console.log(nm.padEnd(12), lag.map((lg, h) => P.map(([, a, b]) => {
  const s = [...G].filter(([t]) => dayOf(t) >= a && dayOf(t) < b).sort((p, q) => p[0] - q[0]).map(([, g]) => { const v = g.filter((x) => x.r[h] != null); return v.length >= 15 ? corr(rank(v.map(fn)), rank(v.map((x) => x.r[h]))) : null }).filter((v) => v != null)
  return `${(s.reduce((p, q) => p + q, 0) / s.length).toFixed(3)}(${hacT(s, lg)?.toFixed(1)})`.padEnd(13)
}).join('')).join('| '))
console.log('-- each signal'); const ks = new Map(); for (const x of O) for (const k of [...x.b.map((l) => 'B ' + l), ...x.s.map((l) => 'S ' + l)]) ks.set(k, 1)
for (const k of [...ks.keys()].sort()) { const [s, ...l] = k.split(' '), L = l.join(' '); line(k, O.filter((x) => (s === 'B' ? x.b : x.s).includes(L))) }
console.log('-- raw win rate, h index 0.. : all vs buy>=6 vs sell>=6'); for (let h = 0; h < H; h++) { const wr = (s) => { const v = s.filter((x) => x.r[h] != null); return (v.filter((x) => x.r[h] > 0).length / v.length * 100).toFixed(1) + '%' }; console.log(lag[h], P.map(([n, a, b]) => { const s = O.filter((x) => dayOf(x.t) >= a && dayOf(x.t) < b); return `${n}: ${wr(s)} / ${wr(s.filter((x) => x.B >= 6))} / ${wr(s.filter((x) => x.S >= 6))}` }).join('  ')) }
const dc = O.filter((x) => x.s.includes('MACD 데드크로스')).length, dd = O.filter((x) => x.s.includes('MACD 하락전환')).length, both = O.filter((x) => x.s.includes('MACD 하락전환') && x.s.includes('MACD 데드크로스')).length; console.log('dead cross', dc, 'down turn', dd, 'both', both)
