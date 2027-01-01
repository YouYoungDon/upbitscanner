// EMA 기간별 민감도, 알트 바구니, 우리 픽에서 위험 종목을 뺀 결과.
// 2026-12-31 종가까지의 측정에 맞춘 코드(기간 상수 T1). 결과 요약은 README.md
import {readFileSync} from 'node:fs'
const R='../../../lib/',D=new URL('../../../data/',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')
const {hacT,clusteredT}=await import(R+'perf-metrics.mjs');const {ruleRows}=await import(R+'verdict.mjs')
const L=JSON.parse(readFileSync(new URL('../../../data/research/long.json',import.meta.url))),ud=s=>Date.parse(s)/864e5,T0=ud('2021-01-01'),T1=ud('2027-01-01'),N=T1-T0+1
const ST=new Set(['KRW-USDT','KRW-USDC','KRW-USD1','KRW-USDS','KRW-USDE']),avg=a=>a.reduce((x,y)=>x+y,0)/a.length
const M={};for(const m in L){if(ST.has(m))continue;const s={o:Array(N),c:Array(N),v:Array(N)};for(const r of L[m]){const i=r[0]-T0;if(i>=0&&i<N){s.o[i]=r[1];s.c[i]=r[4];s.v[i]=r[5]}}M[m]=s}
const ema=(c,n)=>{const e=[];let x=null;for(let i=0;i<N;i++){if(c[i]!=null)x=x==null?c[i]:x+(c[i]-x)*2/(n+1);e[i]=x}return e}
const PER={A:['2021-08-01','2024-01-01'],B:['2024-01-01','2026-01-01'],C:['2026-01-01','2027-01-01'],ALL:['2021-08-01','2027-01-01']}
const perf=(f)=>Object.entries(PER).map(([p,[a,b]])=>{let e=1,pk=1,dd=0,prev=null;for(let i=ud(a)-T0;i<ud(b)-T0-1;i++){const{r,turn}=f(i,prev);prev=f;e*=(1+r)*(1-.0015*turn);pk=Math.max(pk,e);dd=Math.min(dd,e/pk-1)}return`${p} ${((e-1)*100).toFixed(0)}%/${(dd*100).toFixed(0)}`}).join('  ')
const single=(m,sig,delay=0)=>{let on=false;const s=M[m];return i=>{const w=sig(i-delay);const t=w!==on?1:0;on=w;return{r:on?s.o[i+2]/s.o[i+1]-1:0,turn:t}}}
console.log('return/MDD after .15% per side');for(const m of ['KRW-BTC','KRW-ETH']){console.log(m,'hold',perf(single(m,()=>true)));for(const n of [20,30,50,70,100,150]){const e=ema(M[m].c,n);console.log(m,'close>EMA'+n,perf(single(m,i=>M[m].c[i]>e[i])),n===50?' | 1 day late '+perf(single(m,i=>M[m].c[i]>e[i],1)):'')}}
const be=ema(M['KRW-BTC'].c,50),on=i=>M['KRW-BTC'].c[i]>be[i]
const feat=i=>{const U=[];for(const m in M){const s=M[m];if(s.c[i-30]==null||s.c[i-60]==null||s.c[i]==null||s.o[i+1]==null)continue;const v=s.v.slice(i-19,i+1);if([...v].sort((a,b)=>a-b)[10]<5e8)continue;const r=[];for(let j=i-29;j<=i;j++)r.push(s.c[j]/s.c[j-1]-1);const a=avg(r);U.push({m,rev1:r.at(-1),vol:Math.sqrt(avg(r.map(x=>(x-a)**2))),vs:s.v[i]/avg(v)})}
 const q=(k,p)=>[...U].sort((a,b)=>a[k]-b[k])[Math.floor(U.length*p)]?.[k];const c={r:q('rev1',.2),v:q('vol',.8),s:q('vs',.8),lv:q('vol',.2)};for(const x of U){x.bad=x.rev1<c.r||x.vol>=c.v||x.vs>=c.s;x.why=[x.rev1<c.r&&'전날급락',x.vol>=c.v&&'고변동',x.vs>=c.s&&'거래폭증'].filter(Boolean);x.low=x.vol<c.lv}return U}
const fc={},ft=i=>fc[i]??=feat(i)
// weekly rebalanced equal-weight basket, gated by BTC trend daily
const basket=(pick,gate)=>{let w={},k=0;return i=>{const g=!gate||on(i);let turn=0;if(!g){turn=Object.keys(w).length?1:0;w={};k=0}else if(k++%7===0){const s=ft(i).filter(pick).map(x=>x.m),nw=Object.fromEntries(s.map(m=>[m,1/s.length]));for(const m of new Set([...Object.keys(w),...s]))turn+=Math.abs((nw[m]||0)-(w[m]||0));w=nw}
 let r=0;for(const m in w){const a=M[m].o[i+1],b=M[m].o[i+2];if(a&&b)r+=w[m]*(b/a-1)}return{r,turn}}}
for(const[n,p]of[['all',()=>true],['excl risky',x=>!x.bad],['lowvol 20%',x=>x.low]])for(const g of[false,true])console.log('alt basket',n,g?'+BTC trend':'always',perf(basket(p,g)))
// our own picks
const eps=JSON.parse(readFileSync(D+'scorecard.json')).episodes,daily=JSON.parse(readFileSync(D+'market-baseline.json')).daily,tag=new Map
for(const e of eps){const i=Math.floor(Date.parse(e.entryTs)/864e5)-T0-1;tag.set(e,ft(i).find(x=>x.m===e.market))}
const show=(n,f)=>console.log(n.padEnd(14),[['<10-08','2026-06-01T00:00:00Z','2026-10-08T00:00:00Z'],['>=10-08','2026-10-08T00:00:00Z',null]].map(([l,from,to])=>{const o={from,to},bad=new Set(ruleRows(eps,daily,o).openDays),r=ruleRows(eps.filter(f),daily,o).rows.filter(x=>!bad.has(x.day)),c=clusteredT(r);return`${l} n${r.length} ${(c.mean*100).toFixed(2)}% t${c.t?.toFixed(1)}`}).join(' | '))
console.log('\nour picks, rule excess after cost');show('all',()=>true);show('ranked',e=>tag.get(e));show('risky',e=>tag.get(e)?.bad);show('kept',e=>tag.get(e)&&!tag.get(e).bad);for(const w of['전날급락','고변동','거래폭증'])show(w,e=>tag.get(e)?.why.includes(w))
console.log('BTC today close',M['KRW-BTC'].c[N-2],'EMA50',Math.round(be[N-2]),'on?',on(N-2))
