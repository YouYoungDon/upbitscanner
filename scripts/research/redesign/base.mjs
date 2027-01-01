// 바닥 다지기 신호 9종의 7·28·60일 결과와 마지막 날 해당 종목.
// 2026-12-31 종가까지의 측정에 맞춘 코드(기간 상수 T1). 결과 요약은 README.md
// Quiet-base definitions fixed before seeing results. Signal at D close, enter D+1 open. First signal per coin per 30 days only.
import {readFileSync} from 'node:fs'
const R='../../../lib/';const {hacT,clusteredT}=await import(R+'perf-metrics.mjs');const S=await import(R+'strategy.mjs')
const cfg=JSON.parse(readFileSync(new URL('../../../data/strategy-config.json',import.meta.url))),names=Object.fromEntries((await (await import('../../../lib/upbit.mjs')).getMarkets()).map(m=>[m.market,m.korean_name]))
const L=JSON.parse(readFileSync(new URL('../../../data/research/long.json',import.meta.url))),ud=s=>Date.parse(s)/864e5,T0=ud('2021-01-01'),T1=ud('2027-01-01'),N=T1-T0+1,avg=a=>a.reduce((x,y)=>x+y,0)/a.length
const ST=new Set(['KRW-USDT','KRW-USDC','KRW-USD1','KRW-USDS','KRW-USDE','KRW-BTC'])
const M={};for(const m in L){const s={o:Array(N),h:Array(N),l:Array(N),c:Array(N),v:Array(N)};for(const r of L[m]){const i=r[0]-T0;if(i>=0&&i<N){s.o[i]=r[1];s.h[i]=r[2];s.l[i]=r[3];s.c[i]=r[4];s.v[i]=r[5]}}M[m]=s}
const ema=(c,n)=>{const e=[];let x=null;for(let i=0;i<N;i++){if(c[i]!=null)x=x==null?c[i]:x+(c[i]-x)*2/(n+1);e[i]=x}return e};const be=ema(M['KRW-BTC'].c,50),on=i=>M['KRW-BTC'].c[i]>be[i]
const mx=(a,x,y)=>{let r=-Infinity;for(let j=x;j<=y;j++)r=Math.max(r,a[j]);return r},mn=(a,x,y)=>{let r=Infinity;for(let j=x;j<=y;j++)r=Math.min(r,a[j]);return r},av=(a,x,y)=>{let r=0;for(let j=x;j<=y;j++)r+=a[j];return r/(y-x+1)}
const med20=(s,i)=>[...s.v.slice(i-19,i+1)].sort((a,b)=>a-b)[10]
const q=(s,i,rng)=>{ // fell >=50% from 180d high, 30d range <= rng, no new 120d low in last 15 days
 if(s.c[i]/mx(s.h,i-179,i)-1>-.5)return false;if(mx(s.h,i-29,i)/mn(s.l,i-29,i)-1>rng)return false;return mn(s.l,i-14,i)>mn(s.l,i-119,i-15)}
const qb={};for(const m in M){const b=L[m];if(!S.quietBottomSeries)break;try{const ser=S.quietBottomSeries(b.map(r=>({time:r[0]*86400,open:r[1],high:r[2],low:r[3],close:r[4],volume:r[5]/r[4]})),cfg);qb[m]=new Set;ser.forEach((x,k)=>{const f=typeof x==='object'?(x?.signal??x?.hit??x?.ok):x;if(f)qb[m].add(b[k][0]-T0)})}catch(e){qb.err=e.message}}
const DEF={'base range<=20%':(s,i)=>q(s,i,.2),'base range<=30%':(s,i)=>q(s,i,.3),'base range<=40%':(s,i)=>q(s,i,.4),'30% + volume dry':(s,i)=>q(s,i,.3)&&av(s.v,i-19,i)<.7*av(s.v,i-89,i),'30% + higher low':(s,i)=>q(s,i,.3)&&mn(s.l,i-9,i)>mn(s.l,i-29,i-10)*1.02,
'30% + volume rising':(s,i)=>q(s,i,.3)&&av(s.v,i-4,i)>1.5*av(s.v,i-29,i-5),'breakout of 30% base':(s,i)=>q(s,i-1,.3)&&s.c[i]>mx(s.h,i-30,i-1),'breakout + volume 2x':(s,i)=>q(s,i-1,.3)&&s.c[i]>mx(s.h,i-30,i-1)&&s.v[i]>2*av(s.v,i-20,i-1),'live quiet-bottom':(s,i,m)=>qb[m]?.has(i)}
const PER={A:['2021-01-01','2024-01-01'],B:['2024-01-01','2026-01-01'],C:['2026-01-01','2027-01-01']},ok=[]
for(let i=180;i<N-1;i++){ok[i]=[];for(const m in M){const s=M[m];if(ST.has(m)||s.c[i]==null||s.c[i-180]==null||s.o[i+1]==null)continue;let g=true;for(let j=i-180;j<i;j++)if(s.c[j]==null){g=false;break}if(g&&med20(s,i)>=5e8)ok[i].push(m)}}
const ret=(m,i,H)=>{const a=M[m].o[i+1],b=M[m].o[i+1+H];return a&&b?b/a-1:null},mk={};const mkt=(i,H)=>mk[i+'_'+H]??=(()=>{const r=ok[i].map(m=>ret(m,i,H)).filter(x=>x!=null);return avg(r)})()
console.log('live quiet-bottom err',qb.err??'none','| min turnover 5억, excess vs all eligible alts, %, n events (day-cluster t)')
const base={};for(const H of [7,28,60])console.log('market avg '+H+'d',Object.entries(PER).map(([p,[a,b]])=>{const r=[];for(let i=Math.max(180,ud(a)-T0);i<ud(b)-T0-H-1;i++)if(ok[i].length>9)r.push(mkt(i,H));return p+' '+(avg(r)*100).toFixed(1)}).join(' '))
for(const d in DEF){const ev=[],last={};for(let i=181;i<N-1;i++)for(const m of ok[i])if((last[m]??-99)<i-30&&DEF[d](M[m],i,m)){last[m]=i;ev.push([m,i])}
 for(const H of [7,28,60]){const f=(a,b,g=()=>1)=>{const r=ev.filter(([m,i])=>i+T0>=ud(a)&&i+T0<ud(b)&&g(i)).map(([m,i])=>{const x=ret(m,i,H);return x==null||ok[i].length<10?null:{day:i,v:x-mkt(i,H),x}}).filter(Boolean);if(r.length<15)return`n${r.length}`;const c=clusteredT(r);return`n${r.length} ${(c.mean*100).toFixed(1)}(${c.t.toFixed(1)}) abs ${(avg(r.map(x=>x.x))*100).toFixed(0)} win ${(r.filter(x=>x.x>.003).length/r.length*100).toFixed(0)}`}
 console.log((H===7?d:'').padEnd(22),(H+'d').padStart(3),Object.entries(PER).map(([p,[a,b]])=>p+' '+f(a,b)).join(' | '),H===28?' || BTC up: '+f('2021-01-01','2027-01-01',on)+' ; BTC down: '+f('2021-01-01','2027-01-01',i=>!on(i)):'')}}
const i=N-2;const nowU=Object.keys(M).filter(m=>{const s=M[m];if(ST.has(m))return 0;for(let j=i-179;j<=i;j++)if(s.c[j]==null)return 0;return 1});console.log('\nNOW (12-31 close) of',nowU.length,'coins with 180d history')
for(const r of [.2,.3,.4])console.log('range<=',r,nowU.filter(m=>q(M[m],i,r)).length)
console.log(nowU.filter(m=>q(M[m],i,.4)||qb[m]?.has(i)).map(m=>{const s=M[m];return{n:names[m]??m,rng:mx(s.h,i-29,i)/mn(s.l,i-29,i)-1,dd:s.c[i]/mx(s.h,i-179,i)-1,tv:med20(s,i)/1e8,vr:av(s.v,i-19,i)/av(s.v,i-89,i),hl:DEF['30% + higher low'](s,i)}}).sort((a,b)=>a.rng-b.rng).map(x=>`${x.n} range${(x.rng*100).toFixed(0)}% dd${(x.dd*100).toFixed(0)}% ${x.tv.toFixed(1)}억 v20/90 ${x.vr.toFixed(2)}${x.hl?' HL':''}`).join('\n'))
