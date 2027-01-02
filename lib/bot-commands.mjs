// 텔레그램 봇 명령 파싱·심볼 해석·응답 포맷 (순수 로직).
const ALIASES = {
  scan: 'scan',
  coin: 'coin', c: 'coin', 코인: 'coin',
  status: 'status', s: 'status',
  strategy: 'strategy', 전략: 'strategy',
  positions: 'positions', 포지션: 'positions',
  scorecard: 'scorecard', 스코어카드: 'scorecard',
  paper: 'paper', 모의: 'paper', 모의매매: 'paper',
  help: 'help',
}

// '/명령@봇 인자' 또는 '명령 인자' → { cmd, arg }. 미지 /명령 → help. 그 외 → null.
export function parseCommand(text) {
  const t = String(text ?? '').trim()
  const slash = t.startsWith('/')
  const body = slash ? t.slice(1) : t
  const sp = body.search(/\s/)
  let head = sp === -1 ? body : body.slice(0, sp)
  const arg = sp === -1 ? '' : body.slice(sp + 1).trim()
  head = head.split('@')[0].toLowerCase() // '/scan@bot' → 'scan'
  const cmd = ALIASES[head]
  // 슬래시 없이 'help'·'c SOL'처럼 쳐도 받는다(봇 전용 1:1 채팅). 첫 단어가 명령어가 아니면 일반 대화로 무시.
  if (!cmd) return slash ? { cmd: 'help', arg: '' } : null
  return { cmd, arg }
}

// 심볼/한글명/KRW- 쿼리를 마켓으로 해석. 미존재 시 부분일치 후보.
export function resolveSymbol(query, markets) {
  const q = String(query ?? '').trim()
  if (!q) return { notFound: true, suggestions: [] }
  const up = q.toUpperCase()
  const symOf = (m) => m.market.split('-')[1]
  const exact = markets.find((m) =>
    m.market.toUpperCase() === up ||
    symOf(m).toUpperCase() === up ||
    m.korean_name === q)
  if (exact) return { market: exact.market, korean_name: exact.korean_name }
  const suggestions = markets
    .filter((m) => m.korean_name.includes(q) || symOf(m).toUpperCase().includes(up))
    .slice(0, 3)
    .map((m) => `${m.korean_name}(${symOf(m)})`)
  return { notFound: true, suggestions }
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const fmtP = (n) => {
  if (n == null) return '-'
  const a = Math.abs(n)
  if (a >= 1000) return Math.round(n).toLocaleString('ko-KR')       // 큰 금액은 반올림
  if (a >= 1) return Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
  return Number(n).toPrecision(3)                                   // 1원 미만 코인
}
const pct = (x) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`)
const ratio = (x) => (x == null ? '-' : Number(x).toFixed(2)) // 샤프 등 비율(연율화 없음)
const sym = (m) => m.replace('KRW-', '')

export function formatCoin({ korean_name, market, price, indicators: i, quietBottom, designation, pos90 }) {
  const shown = price ?? i.price // 실시간가 우선, 없으면 확정 종가
  const macdMark = i.macd == null ? '-' : i.macd.hist >= 0 ? '▲' : '▼'
  const lines = [`<b>${esc(korean_name)}</b> (${sym(market)}) · ${fmtP(shown)}원`]
  lines.push(`RSI ${i.rsi?.toFixed(1) ?? '-'} · Stoch K ${i.stoch?.k?.toFixed(1) ?? '-'} · MACD ${macdMark} · 거래량 ${i.volRatio?.toFixed(2) ?? '-'}배`)
  lines.push(`EMA20 ${fmtP(i.ema20)} / EMA50 ${fmtP(i.ema50)} · 90일 위치 ${Math.round(pos90)}%`)
  if (quietBottom) lines.push('🎯 <b>조용한바닥 시그니처 충족</b> (과매도+조용)')
  if (designation?.warning) lines.push('⚠️ <b>업비트 투자유의 지정</b>')
  else if (designation?.cautions?.length) lines.push(`⚠️ 주의: ${esc(designation.cautions.join(', '))}`)
  return lines.join('\n')
}

export function formatStatus({ ratio, trend, buyCount, sellCount, topBuy, kimchi, funding }) {
  const emoji = trend === 'bull' && ratio >= 0.5 ? '🟢' : (trend === 'bear' || ratio < 0.3) ? '🔴' : '🟡'
  const top = (topBuy || []).slice(0, 3).map((b, idx) => `${idx + 1}. ${esc(b.korean_name)}(${sym(b.market)}) ${b.score.toFixed(1)}점`).join('\n') || '없음'
  const kBand = { overheat: '과열🔴', discount: '디스카운트🔵', normal: '보통🟡' }[kimchi?.band] || ''
  const kLine = kimchi?.btcPremium != null
    ? `\n🇰🇷 김치프 ${kimchi.btcPremium >= 0 ? '+' : ''}${(kimchi.btcPremium * 100).toFixed(2)}% ${kBand}`
    : ''
  const fLine = funding?.medianRate != null
    ? `\n⚡ 시장 펀딩 ${funding.medianRate >= 0 ? '+' : ''}${(funding.medianRate * 100).toFixed(4)}%`
    : ''
  return `${emoji} <b>시장 요약</b>\n시장심리 ${ratio} · 매수 ${buyCount}/매도 ${sellCount}${kLine}${fLine}\n\n<b>상위 매수</b> (참고용)\n${top}`
}

export function formatStrategy({ n, sl, tp, time, open, noData, winRate, avgRet, openList, risk }) {
  const wr = winRate == null ? '-' : `${Math.round(winRate * 100)}%`
  const lines = [
    `🎯 <b>조용한바닥 전략</b>`,
    `청산 승률 ${wr} (평균 ${pct(avgRet)})`,
    `SL ${sl} · TP ${tp} · 시간 ${time} · 보유 ${open}${noData ? ` · 데이터없음 ${noData}` : ''} · 전체 ${n}`,
  ]
  if (risk?.n >= 2) lines.push(`📉 실현곡선: MDD ${pct(risk.mdd)}${risk.slots ? ` (슬롯 ${risk.slots}개 분할)` : ''} · 샤프 ${ratio(risk.sharpe)} (per-trade, n=${risk.n})`)
  // 2026-10-08 퀀트 QA: 18개월 재생에서 같은 날 전 종목을 같은 규칙으로 산 것 대비 +0.26%p, t=0.49
  lines.push('⚠️ 시장 대비 우위 미확인(18개월 재생 t=0.49) — 수익 대부분은 시장 반등')
  const head = lines.join('\n')
  const list = (openList || []).map((e) => `• ${esc(e.korean_name)}(${sym(e.market)}) ${pct(e.ret1)}`).join('\n')
  return list ? `${head}\n\n<b>보유 중</b>\n${list}` : head
}

export function formatPositions(list) {
  if (!list || !list.length) return '📁 보유 포지션 없음'
  const rows = list.map((p) => {
    const near = p.toSLPct != null ? ` · 손절까지 ${p.toSLPct.toFixed(1)}%` : ''
    return `• <b>${esc(p.korean_name)}</b>(${sym(p.market)}) ${fmtP(p.price)}원 · 손절 ${fmtP(p.stopLoss)}${near}`
  })
  return `📁 <b>보유 포지션</b>\n${rows.join('\n')}`
}

export function formatScorecard({ h1, h3, h7, total, pendingCount, risk }) {
  const pp = (v) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}%p`
  const net = (h) => h?.winRateNet != null ? ` · 비용후 ${Math.round(h.winRateNet * 100)}%` : ''
  const exc = (h) => h?.excMean != null ? `
   시장대비 ${pp(h.excMean)}${h.excT != null ? ` (t=${h.excT.toFixed(2)}, ${h.excDays}일)` : ''}` : ''
  const row = (label, h) => `${label}: ${h?.n ? Math.round(h.winRate * 100) + '%' : '-'}${net(h)} (평균 ${pct(h?.avgRet)}, 샤프 ${ratio(h?.sharpe)}, n=${h?.n ?? 0})${exc(h)}`
  const lines = [`📊 <b>픽 스코어카드</b>`, row('+1일', h1), row('+3일', h3), row('+7일', h7)]
  if ([h1, h3, h7].some((h) => h?.excMean != null)) lines.push('<i>시장대비 = 같은 날 KRW 전 종목 평균을 뺀 값. |t|&lt;2면 우연과 구별 안 됨. 비용 = 왕복 0.3%</i>')
  if (risk?.n >= 2) lines.push(`📉 리스크(+1일곡선): MDD ${pct(risk.mdd)} · 샤프 ${ratio(risk.sharpe)} (n=${risk.n})`)
  lines.push(`\n에피소드 ${total} · 채점대기 ${pendingCount}`)
  return lines.join('\n')
}

export function formatHelp() {
  return [
    '🤖 <b>업비트 스캐너 봇</b>',
    '/scan — 지금 스캔 실행',
    '/코인 &lt;심볼&gt; (/c) — 코인 분석 (예: /코인 SOPH)',
    '/status (/s) — 시장 요약',
    '/전략 — 조용한바닥 전략 성적',
    '/포지션 — 보유 포지션',
    '/스코어카드 — 픽 성과',
    '/모의 — 추세 보유 모의 장부',
    '/help — 이 목록',
  ].join('\n')
}

// 추세 보유 모의 장부 현황(/api/paper, lib/trend-hold trendView) → 텔레그램 HTML. 바닥 다지기 목록은 매수 추천처럼 읽히지 않게 넣지 않는다.
export function formatPaper(view) {
  if (view?.error) return `⚠️ 추세 보유 모의 장부를 불러오지 못했습니다\n${esc(view.error)}`
  if (!view || view.empty || !view.books) return '🧪 추세 보유 모의 장부가 아직 시작되지 않았습니다 (매일 09:05 실행)'
  const p2 = (x) => (x == null ? '-' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`)
  const won = (x) => `${Math.round(x).toLocaleString('ko-KR')}원`
  const lines = ['🧪 <b>추세 보유 모의매매</b>', `${view.day}일째 / ${view.evalDays}일`]
  if (view.pricesMissing) lines.push('⚠️ 현재가 조회 실패 — 마지막 기록 기준')
  for (const [k, n] of [['trend', '추세 보유'], ['hold', '계속 보유'], ['half', '절반 보유']]) {
    const b = view.books[k]
    lines.push(`${k === 'trend' ? `<b>${n}</b>` : n} ${won(b.equity)} (${p2(b.ret)}) · 최대 낙폭 -${(b.mdd * 100).toFixed(1)}%`)
  }
  lines.push('')
  for (const c of view.coins) {
    const s = c.signal ? ` · 어제 종가 ${won(c.signal.close)} / EMA50 ${won(c.signal.ema)}` : ''
    lines.push(`${esc(c.market.replace('KRW-', ''))}: ${c.holding ? `보유 ${p2(c.ret)}` : '현금'}${s}`)
  }
  return lines.join('\n')
}

export function formatNotFound(query, suggestions) {
  const s = suggestions?.length ? `\n혹시 이거? ${suggestions.map(esc).join(', ')}` : ''
  return `❓ "${esc(query)}" 코인을 못 찾았어요.${s}`
}
