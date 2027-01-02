// 24시간 거래대금 상위 알트의 4시간봉 1년·1시간봉 100일을 data/research/score-h4.json, score-h1.json에 저장. 50종목이면 약 2분 30초, 정시 스캔 시각은 피한다.
// 인자: [종목 수=50]
// top-50 alts by 24h value: 4h bars for 1 year, 1h bars for 100 days; 7.5 req/s
import {writeFileSync} from 'node:fs'
const sl=ms=>new Promise(r=>setTimeout(r,ms));let next=0,fail=0
const get=async u=>{for(let i=0;i<6;i++){const n=Date.now();next=Math.max(next+133,n);await sl(next-n);try{const r=await fetch('https://api.upbit.com/v1'+u);if(r.ok)return await r.json()}catch{}await sl(700*(i+1))}fail++;return null}
const mk=(await get('/market/all')).map(x=>x.market).filter(m=>m.startsWith('KRW-')&&!/USDT|USDC|USDS|USDE|USD1|DAI|TUSD/.test(m))
const top=(await get('/ticker?markets='+mk.join(','))).sort((a,b)=>b.acc_trade_price_24h-a.acc_trade_price_24h).slice(0,Number(process.argv[2]||50)).map(x=>x.market)
for(const[unit,pages,f]of[[240,11,'score-h4.json'],[60,12,'score-h1.json']]){const out={};let q=[...top];await Promise.all(Array.from({length:6},async()=>{while(q.length){const m=q.shift(),s=new Map;let to='';for(let p=0;p<pages;p++){const r=await get(`/candles/minutes/${unit}?market=${m}&count=200${to&&'&to='+to}`);if(!r?.length)break;for(const c of r)s.set(Date.parse(c.candle_date_time_utc+'Z')/1e3,c);if(r.length<200)break;to=encodeURIComponent(r.at(-1).candle_date_time_utc+'Z')}out[m]=[...s].sort((a,b)=>a[0]-b[0]).map(([t,c])=>[t,c.opening_price,c.high_price,c.low_price,c.trade_price,c.candle_acc_trade_price])}}));writeFileSync(new URL(f,new URL('../../../data/research/',import.meta.url)),JSON.stringify(out))}
console.log('fail',fail)
