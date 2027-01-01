// 사전 등록 통과 기준의 과거 통과율(추세 규칙·늘 현금·날짜를 민 가짜 매매).
// 2026-12-31 종가까지의 측정에 맞춘 코드(기간 상수 T1). 결과 요약은 README.md
import {readFileSync} from 'node:fs'
const L=JSON.parse(readFileSync(new URL('../../../data/research/long.json',import.meta.url))),ud=s=>Date.parse(s)/864e5,T0=ud('2021-01-01'),N=ud('2027-01-01')-T0+1
const A=['KRW-BTC','KRW-ETH'].map(m=>{const o=[],c=[];for(const r of L[m]){o[r[0]-T0]=r[1];c[r[0]-T0]=r[4]}let x=null;const e=[];for(let i=0;i<N;i++){x=x==null?c[i]:x+(c[i]-x)*2/51;e[i]=x}return{o,c,sig:c.map((v,i)=>v>e[i])}})
// mode: trend | hold | half (50% cash, 50% coins bought once)
const run=(a,b,mode,sigs)=>{const e=[.5,.5],on=[false,false];let cash=0;if(mode==='half'){e[0]=e[1]=.25;cash=.5}let pk=1,dd=0,ex=0;for(let i=a;i<b;i++){A.forEach((s,k)=>{const w=mode!=='trend'||(sigs?sigs[k](i):s.sig[i]);if(w!==on[k]){e[k]*=.9985;on[k]=w}if(w){e[k]*=s.o[i+2]/s.o[i+1];ex+=.5}});const t=e[0]+e[1]+cash;pk=Math.max(pk,t);dd=Math.min(dd,t/pk-1)}return{r:e[0]+e[1]+cash-1,dd,ex:ex/(b-a)}}
const i0=ud('2021-08-01')-T0,end=N-2,W=365,p=x=>(x*100).toFixed(0)+'%',S=[];for(let a=i0;a+W<=end;a+=5)S.push(a)
const H=S.map(a=>run(a,a+W,'hold')),F=S.map(a=>run(a,a+W,'half'))
const rule=(t,h,f)=>{const pass=t.dd>=.75*h.dd&&t.r>f.r&&t.r>0,fail=t.dd<=h.dd||t.r<f.r-.1;return pass?'pass':fail?'fail':'open'}
const rate=R=>{const c={pass:0,fail:0,open:0};R.forEach((t,j)=>c[rule(t,H[j],F[j])]++);return Object.entries(c).map(([k,v])=>k+' '+p(v/R.length)).join(' ')}
const T=S.map(a=>run(a,a+W,'trend'));console.log('avg exposure',p(T.reduce((a,x)=>a+x.ex,0)/T.length),'windows',S.length);console.log('trend',rate(T));console.log('always cash',rate(S.map(()=>({r:0,dd:-1e-9}))));console.log('half itself',rate(F))
// placebo: same on/off pattern shifted in time
const n=end-i0,acc=[];for(let sh=60;sh<n-60;sh+=40){const sg=A.map(s=>i=>s.sig[i0+((i-i0+sh)%n)]);acc.push(...S.map((a,j)=>rule(run(a,a+W,'trend',sg),H[j],F[j])))}console.log('shifted placebo',['pass','fail','open'].map(k=>k+' '+p(acc.filter(x=>x===k).length/acc.length)).join(' '))
for(const y of[2022,2023,2024,2025,2026]){const a=ud(y+'-01-01')-T0,b=Math.min(a+365,end),t=run(a,b,'trend'),h=run(a,b,'hold'),f=run(a,b,'half');console.log(y,'trend',p(t.r),p(t.dd),'half',p(f.r),p(f.dd),'hold',p(h.r),p(h.dd),rule(t,h,f))}
