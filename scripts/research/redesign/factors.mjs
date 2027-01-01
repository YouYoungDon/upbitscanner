// 지표 15개 상·하위 20%와 시장 타이밍 규칙 7개. 인자: [최소 거래대금 억=5] [진입 지연일=0]
// 2026-12-31 종가까지의 측정에 맞춘 코드(기간 상수 T1). 결과 요약은 README.md
// Protocol fixed before seeing output. Signal at D close, enter D+1 open, exit D+1+h open. Cost .3% round trip.
// A 2021-03..2023-12 select (|t|>=3) ; B 2024..2025 validate (same sign, |t|>=1.65) ; C 2026 (same sign).
import {readFileSync} from 'node:fs'
const {hacT}=await import('../../../lib/perf-metrics.mjs')
const L=JSON.parse(readFileSync(new URL('../../../data/research/long.json',import.meta.url))),MINV=Number(process.argv[2]||5)*1e8,DELAY=Number(process.argv[3]||0)
const ud=s=>Date.parse(s)/864e5,T0=ud('2021-01-01'),T1=ud('2027-01-01'),N=T1-T0+1 // last bar (2027-01-01) used for its open only
const PER={A:[ud('2021-03-01'),ud('2024-01-01')],B:[ud('2024-01-01'),ud('2026-01-01')],C:[ud('2026-01-01'),T1]}
const ST=new Set(['KRW-USDT','KRW-USDC','KRW-USD1','KRW-USDS','KRW-USDE']),avg=a=>a.reduce((x,y)=>x+y,0)/a.length,P=v=>v==null||!isFinite(v)?'-':(v*100).toFixed(2)
const M={}
for(const[m,b]of Object.entries(L)){if(ST.has(m)||b.length<70)continue
 const full=b[0][0]>T0+5 // true listing date known
 const c=Array(N),o=Array(N),h=Array(N),v=Array(N),age=Array(N);let k=0
 for(const r of b){const i=r[0]-T0;if(i<0||i>=N)continue;o[i]=r[1];h[i]=r[2];c[i]=r[4];v[i]=r[5];age[i]=full?++k:9999}
 const ema=n=>{const e=Array(N);let x=null;for(let i=0;i<N;i++){if(c[i]==null)continue;x=x==null?c[i]:x+(c[i]-x)*2/(n+1);e[i]=x}return e}
 M[m]={c,o,h,v,age,e20:ema(20),e50:ema(50)}}
const win=(a,i,n)=>{if(i-n+1<0)return null;const r=[];for(let j=i-n+1;j<=i;j++){if(a[j]==null)return null;r.push(a[j])}return r}
const F={rev1:x=>x.c[x.i]/x.c[x.i-1]-1,mom7:x=>x.c[x.i]/x.c[x.i-7]-1,mom14:x=>x.c[x.i]/x.c[x.i-14]-1,mom30:x=>x.c[x.i]/x.c[x.i-30]-1,mom60:x=>x.c[x.i]/x.c[x.i-60]-1,
 mom30skip7:x=>x.c[x.i-7]/x.c[x.i-37]-1,vol30:x=>{const r=x.rets;const m=avg(r);return Math.sqrt(avg(r.map(y=>(y-m)**2)))},max30:x=>Math.max(...x.rets),volspike:x=>x.v[x.i]/(avg(x.v20)||1),vtrend:x=>avg(x.v20.slice(-5))/avg(x.v20),
 size:x=>avg(x.v20),hi60:x=>x.c[x.i]/Math.max(...x.h60),emagap:x=>x.e20[x.i]/x.e50[x.i]-1,rsi14:x=>{let u=0,d=0;for(const r of x.rets.slice(-14))r>0?u+=r:d-=r;return u+d?u/(u+d):.5},age:x=>x.age[x.i]}
const HZ=[7,28],out={};const ew=Array(N).fill(null),breadth=Array(N).fill(null),cnt=Array(N).fill(0)
for(let i=61;i<N-1;i++){const U=[];for(const m in M){const s=M[m];const c61=win(s.c,i,61);if(!c61)continue;const v20=win(s.v,i,20);const sv=[...v20].sort((a,b)=>a-b);if(sv[10]<MINV)continue
  const h60=win(s.h,i,60),rets=c61.slice(-31).map((y,j,a)=>j?y/a[j-1]-1:0).slice(1);const x={...s,i,v20,h60,rets};const r={m};for(const f in F)r[f]=F[f](x);if(s.age[i]===9999)r.age=9999
  r.n1=s.o[i+2]!=null&&s.o[i+1]!=null?s.o[i+2]/s.o[i+1]-1:null
  for(const H of HZ){const a=s.o[i+1+DELAY],b=s.o[i+1+DELAY+H];r['r'+H]=a&&b?b/a-1:null}U.push(r)}
 cnt[i]=U.length;if(U.length<20)continue
 const n1=U.map(r=>r.n1).filter(v=>v!=null);if(n1.length)ew[i]=avg(n1);breadth[i]=U.filter(r=>r.emagap>0).length/U.length
 for(const H of HZ){const V=U.filter(r=>r['r'+H]!=null);if(V.length<20)continue;const mk=avg(V.map(r=>r['r'+H]))
  for(const f in F){const s=[...V].sort((a,b)=>a[f]-b[f]);const q=Math.floor(s.length/5);const w=a=>avg(a.map(r=>r['r'+H]))-mk;
   ((out[f]??={})[H]??=[]).push({d:i+T0,lo:w(s.slice(0,q)),hi:w(s.slice(-q))})}}}
const st=(rows,k,H)=>{const v=rows.map(r=>r[k]);if(v.length<40)return'-';return`${P(avg(v)).padStart(6)}(${hacT(v,H*2).toFixed(1)})`}
console.log('universe size by yr',[2021,2022,2023,2024,2025,2026].map(y=>y+':'+Math.round(avg(cnt.slice(ud(y+'-03-01')-T0,ud(y+'-12-01')-T0)))).join(' '),'minTurnover억',MINV/1e8,'delay',DELAY)
console.log('excess vs universe %, (HAC t). lo=lowest quintile hi=highest');for(const H of HZ)for(const f in F){const c=k=>Object.values(PER).map(([a,b])=>st(out[f][H].filter(r=>r.d>=a&&r.d<b-(H+1)),k,H)).join(' ');console.log(String(H).padStart(2)+'d',f.padEnd(11),'lo A/B/C',c('lo'),' | hi',c('hi'))}
// timing
const btc=M['KRW-BTC'];const ma=(n,i)=>{const w=win(btc.c,i,n);return w?avg(w):null}
const TS={hold:()=>true,'btc>ema50':i=>btc.c[i]>btc.e50[i],'ema20>50':i=>btc.e20[i]>btc.e50[i],'btc>ma100':i=>btc.c[i]>ma(100,i),'btc>ma200':i=>{const x=ma(200,i);return x==null?null:btc.c[i]>x},'btcmom30':i=>btc.c[i]>btc.c[i-30],breadth50:i=>breadth[i]>.5,'ema20>50&breadth':i=>btc.e20[i]>btc.e50[i]&&breadth[i]>.5}
const btcN=Array(N).fill(null);for(let i=0;i<N-2;i++)btcN[i]=btc.o[i+2]/btc.o[i+1]-1
const sim=(sig,ser,a,b)=>{let e=1,pk=1,dd=0,prev=false,on=0,sw=0;const on_=[],off=[],diff=[];for(let i=a-T0;i<b-T0-1;i++){if(ser[i]==null)continue;const s=!!sig[i];let r=s?ser[i]:0;if(s!==prev){r-=.0015;sw++}prev=s;on+=s;(s?on_:off).push(ser[i]);diff.push(r-ser[i]);e*=1+r;pk=Math.max(pk,e);dd=Math.min(dd,e/pk-1)}const n=on_.length+off.length;return{e:e-1,dd,on:on/n,sw,on_:on_.length?avg(on_):null,off:off.length?avg(off):null,t:hacT(diff,20),n}}
console.log('\ntiming: total return / MDD / %invested / switches / avg daily on vs off %/ t(strategy-hold)')
const pers={...PER,ALL:[ud('2021-08-01'),T1]};for(const[nm,ser]of[['BTC',btcN],['EWalt',ew]])for(const k in TS){const sig=Array.from({length:N},(_,i)=>i<61?false:TS[k](i));console.log(nm,k.padEnd(17),Object.entries(pers).map(([p,[a,b]])=>{const r=sim(sig,ser,a,b);return`${p} ${(r.e*100).toFixed(0)}%/${(r.dd*100).toFixed(0)}/${(r.on*100).toFixed(0)}%/${r.sw}/${P(r.on_)}:${P(r.off)}/t${k==='hold'?'-':r.t?.toFixed(1)}`}).join(' | '))}
// null: circular shifts of the ema20>50 signal over ALL, same exposure and switching
for(const k of ['ema20>50','btc>ema50','breadth50'])for(const[nm,ser]of[['BTC',btcN],['EWalt',ew]]){const[a,b]=pers.ALL,i0=a-T0,n=b-a;const s=Array.from({length:n},(_,j)=>!!TS[k](i0+j));const real=sim(Array.from({length:N},(_,i)=>s[i-i0]),ser,a,b).e;let g=0,c=0;for(let sh=30;sh<n-30;sh+=5){c++;if(sim(Array.from({length:N},(_,i)=>s[(i-i0+sh+n)%n]),ser,a,b).e>=real)g++}console.log('shift test',nm,k,'p=',(g/c).toFixed(3),'of',c)}
