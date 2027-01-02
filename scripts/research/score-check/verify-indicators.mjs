// 업비트 원본 봉으로 지표를 따로 계산해(공유 코드 없음) 실행 중인 대시보드(127.0.0.1:8787)의 값과 비교한다.
// 봉이 바뀌는 순간에 돌리면 한 봉 차이로 어긋날 수 있다.
const get=async u=>{await new Promise(r=>setTimeout(r,140));const r=await fetch(u);if(!r.ok)throw Error(r.status+u);return r.json()}
const ema=(x,n)=>{let e=x[0];return x.map((v,i)=>i?(e+=(v-e)*2/(n+1)):e)},sum=a=>a.reduce((p,q)=>p+q,0)
const rsi=(c,n=14)=>{const d=c.slice(1).map((v,i)=>v-c[i]);let g=sum(d.slice(0,n).map(v=>Math.max(v,0)))/n,l=sum(d.slice(0,n).map(v=>Math.max(-v,0)))/n;for(const v of d.slice(n)){g+=(Math.max(v,0)-g)/n;l+=(Math.max(-v,0)-l)/n}return 100*g/(g+l)}
const calc=b=>{const[,h,l,c,v]=[0,1,2,3,4].map(k=>b.map(x=>x[k])),n=c.length,a=ema(c,12),z=ema(c,26),m=a.map((p,i)=>p-z[i]),raw=[5,4,3,2,1].map(q=>{const i=n-q,H=Math.max(...h.slice(i-13,i+1)),L=Math.min(...l.slice(i-13,i+1));return 100*(c[i]-L)/(H-L)}),k=[0,1,2].map(i=>sum(raw.slice(i,i+3))/3);return{price:c[n-1],rsi:rsi(c),k:k[2],d:sum(k)/3,hist:m[n-1]-ema(m,9)[n-1],ema20:ema(c,20)[n-1],ema50:ema(c,50)[n-1],wr:raw[4]-100,vol:v[n-1]/(sum(v.slice(-21,-1))/20)}}
let bad=0;for(const m of['BTC','ETH','XPL','SHIB','ADA','SUI','XLM','AVAX','PENGU','DOGE'])for(const[tf,unit,hr]of[['day','days',24],['4h','minutes/240',4],['1h','minutes/60',1]]){
const A='https://api.upbit.com/v1/candles/'+unit+'?count=200&market=KRW-'+m,raw=(await get(A)).reverse(),old=(await get(A+'&to='+raw[0].candle_date_time_utc+'Z')).reverse(),o=await get(`http://127.0.0.1:8787/api/analyze?market=KRW-${m}&tf=${tf}`),i=o.indicators
const f=s=>s.map(x=>[x.opening_price,x.high_price,x.low_price,x.trade_price,x.candle_acc_trade_volume]),full=calc([...f(old),...f(raw)].slice(0,-1)),b1=(await get(A.replace('200','1')+'&to='+raw[0].candle_date_time_utc+'Z')).reverse(),mine=calc([...f(b1),...f(raw)].slice(0,-1))
const us={price:i.price,rsi:i.rsi,k:i.stoch.k,d:i.stoch.d,hist:i.macd.hist,ema20:i.ema20,ema50:i.ema50,wr:i.wr,vol:i.volRatio},rel=(a,b,k)=>Math.abs(a-b)/(['price','hist','ema20','ema50'].includes(k)?mine.price:k==='vol'?1:100)
const e=Object.keys(us).map(k=>[k,rel(us[k],mine[k],k)]).sort((a,b)=>b[1]-a[1])[0];if(e[1]>1e-3)bad++
const live=raw.at(-1).trade_price,span=(Date.parse(raw.at(-1).candle_date_time_utc)-Date.parse(raw[0].candle_date_time_utc))/36e5/hr+1
console.log(m.padEnd(6),tf.padEnd(4),`max diff ${e[0]} ${e[1].toExponential(1)} | 200 vs 400 bars rsi ${rel(mine.rsi,full.rsi,'rsi')*100|0}.. ${(Math.abs(mine.rsi-full.rsi)).toFixed(3)}p ema50 ${(rel(mine.ema50,full.ema50,'ema50')*100).toFixed(3)}% | shown ${i.price} live ${live} (${((live/i.price-1)*100).toFixed(1)}%) | hist ${i.macd.hist.toFixed(6)} ema50 ${i.ema50.toPrecision(6)} | missing ${span-raw.length} | buy ${o.buyScore.toFixed(1)} sell ${o.sellScore.toFixed(1)}`)}
console.log('mismatches',bad)
