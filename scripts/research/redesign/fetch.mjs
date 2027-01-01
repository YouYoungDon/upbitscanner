// 원화 전 종목 일봉(2021-01-01~)을 data/research/long.json에 저장. 약 3분 30초(초당 8회 이하), 정시 스캔 시각은 피해서 실행.
// 2026-12-31 종가까지의 측정에 맞춘 코드(기간 상수 T1). 결과 요약은 README.md
// all KRW daily bars back to 2021-01-01, [utcDay,o,h,l,c,valueKRW]; paced under the 10 req/s limit
import {writeFileSync} from 'node:fs'
const sl=ms=>new Promise(r=>setTimeout(r,ms)),fail=[];let next=0
const slot=async()=>{const n=Date.now();next=Math.max(next+130,n);await sl(next-n)}
const get=async u=>{for(let i=0;i<6;i++){await slot();try{const r=await fetch('https://api.upbit.com/v1'+u);if(r.ok)return await r.json();if(r.status!==429)break}catch{}await sl(800*(i+1))}fail.push(u);return null}
const START='2021-01-01',ms=(await get('/market/all')).filter(m=>m.market.startsWith('KRW-')).map(m=>m.market),out={};let q=[...ms]
const one=async m=>{let to='',raw=[];for(;;){const r=await get(`/candles/days?market=${m}&count=200${to&&'&to='+to}`);if(!r?.length)break;raw.push(...r);const o=r.at(-1).candle_date_time_utc;if(r.length<200||o.slice(0,10)<=START)break;to=encodeURIComponent(o+'Z')}
 const seen=new Map;for(const c of raw)seen.set(Date.parse(c.candle_date_time_utc+'Z')/864e5,c);out[m]=[...seen].sort((a,b)=>a[0]-b[0]).map(([d,c])=>[d,c.opening_price,c.high_price,c.low_price,c.trade_price,c.candle_acc_trade_price])}
await Promise.all(Array.from({length:6},async()=>{while(q.length)await one(q.shift())}))
writeFileSync(new URL('../../../data/research/long.json',import.meta.url),JSON.stringify(out));const a=Object.values(out);console.log('markets',a.length,'bars',a.reduce((s,x)=>s+x.length,0),'from 2021:',a.filter(x=>x[0]?.[0]<=18640).length,'fail',fail.length,fail.slice(0,3))
