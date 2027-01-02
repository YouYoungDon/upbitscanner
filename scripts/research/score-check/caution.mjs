// lib/checklist.mjs의 PAST(주의 조건의 과거 성적)를 낸 스크립트. 거래대금 중간값 하한 1억·5억 두 번, 1일 | 7일 뒤 성적을 세 기간으로 출력.
// PAST는 1억 쪽의 7일 값이다: volumeUp = "volume >=2x UP", sell = "sell>=6". volumeDown은 evaluate.mjs의 "S 거래량 급증" 7일 값.
// 먼저 replay.mjs로 score-obs-d.json을 만든다.
import {readFileSync} from 'node:fs'
const {hacT}=await import('../../../lib/perf-metrics.mjs')
const read=f=>JSON.parse(readFileSync(new URL('../../../data/research/'+f,import.meta.url)))
const O=read('score-obs-d.json'),L=read('long.json'),D=s=>Date.parse(s)/864e5,P=[[D('2021-03-01'),D('2024-01-01')],[D('2024-01-01'),D('2026-01-01')],[D('2026-01-01'),1e9]],W=v=>Math.max(-.5,Math.min(.5,v))
const idx={};for(const m in L)idx[m]=new Map(L[m].map((r,i)=>[r[0],i]))
for(const x of O){const i=idx[x.m].get(x.t),b=L[x.m];x.v20=b.slice(i-19,i+1).map(r=>r[5]).sort((a,c)=>a-c)[10];x.d1=b[i][4]/b[i-1][4]-1;x.V=x.s.includes('거래량 급증');x.vr=b[i][5]/(b.slice(i-20,i).reduce((s,r)=>s+r[5],0)/20)}
for(const mn of[1e8,5e8]){const U=O.filter(x=>x.v20>=mn),g=new Map;for(const x of U){const a=g.get(x.t)??g.set(x.t,[]).get(x.t);a.push(x)}
for(const a of g.values())for(const h of[0,1,2]){const v=a.filter(x=>x.r[h]!=null),mu=v.reduce((s,x)=>s+W(x.r[h]),0)/v.length;for(const x of a)(x.x??=[])[h]=x.r[h]==null?null:W(x.r[h])-mu}
console.log('== min 20d median value',mn/1e8,'억')
const line=(n,f)=>{const s=U.filter(f);console.log(n.padEnd(38),String(s.length).padStart(6),[0,1].map(h=>P.map(([a,b])=>{const q=new Map;for(const x of s)if(x.t>=a&&x.t<b&&x.x[h]!=null){const c=q.get(x.t)??[0,0];c[0]+=x.x[h];c[1]++;q.set(x.t,c)}const v=[...q].sort((a,b)=>a[0]-b[0]).map(([,c])=>c[0]/c[1]);return`${(v.reduce((a,b)=>a+b,0)/v.length*100).toFixed(2)}(${hacT(v,[1,7][h])?.toFixed(1)})`.padEnd(13)}).join('')).join('| '))}
line('sell>=6',x=>x.S>=6);line('sell>=6 with volume surge',x=>x.S>=6&&x.V);line('sell>=6 without volume surge',x=>x.S>=6&&!x.V);line('volume surge, sell<6',x=>x.S<6&&x.V)
line('volume 2-5x down',x=>x.V&&x.vr<5);line('volume >=5x down',x=>x.V&&x.vr>=5);line('volume >=2x UP (no label now)',x=>x.vr>=2&&x.d1>0);line('volume>=2x up 0-5%',x=>x.vr>=2&&x.d1>0&&x.d1<.05)
line('buy>=6 no volume surge',x=>x.B>=6&&!x.V);line('buy>=6 and sell>=6',x=>x.B>=6&&x.S>=6);line('buy>=6, sell<3',x=>x.B>=6&&x.S<3)}
