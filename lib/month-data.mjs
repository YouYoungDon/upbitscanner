// 월말 결산용 표. 원본(data/)은 읽기만 하고, 달마다 reports/<YYYY-MM>/에 CSV로 다시 만든다.
// 시각은 한국 시각, 비율은 %. 아직 없는 값은 0이 아니라 빈칸이다.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const KST = 9 * 3600_000, DAY = 86400_000, SLOT = 3 * 3600_000
const iso = (ms) => new Date(ms).toISOString()
const pct = (v) => (Number.isFinite(v) ? +(v * 100).toFixed(2) : null)
const dayStr = (d) => iso(d * DAY).slice(0, 10) // 업비트 일봉 번호(UTC 일수) → 그 봉이 시작한 날짜(09:00 KST)

export function kst(ts) {
  const s = iso(Date.parse(ts) + KST)
  return { date: s.slice(0, 10), time: s.slice(11, 19) }
}
export const monthOf = (ms) => iso(ms + KST).slice(0, 7)
export function monthRange(month) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!m) throw new Error(`달은 2027-01처럼 쓴다: ${month}`)
  return [Date.UTC(+m[1], +m[2] - 1, 1) - KST, Date.UTC(+m[1], +m[2], 1) - KST]
}
export const prevMonth = (month) => monthOf(monthRange(month)[0] - 1)

// 값 안의 숫자를 뗀 신호 이름: "Stoch 과매도 (10)" → "Stoch 과매도"
export const signalName = (label) => String(label).replace(/\s*\(.*$/, '').replace(/\s*(?:×[\d.]+|\d+(?:%|봉))$/, '').trim() || String(label)

const EXIT = { sl: '손절', tp: '익절', time: '기간만료', 'no-data': '데이터없음', open: '진행중' }
const STATUS = { done: '완료', partial: '일부', pending: '대기' }

export function buildTables(month, { scans, momentum, episodes, baseline, trend, watch, weeks, news, majors }) {
  const [from, to] = monthRange(month)
  const inMonth = (ts) => { const t = Date.parse(ts); return t >= from && t < to }
  const dayIn = (d) => dayStr(d).startsWith(month)
  const names = new Map(), name = (x) => { if (x.korean_name) names.set(x.market, x.korean_name); return x.korean_name ?? null }
  const scanRows = [], sig = [], det = [], byDay = new Map()
  const dayOf = (d) => byDay.get(d) ?? byDay.set(d, { rebound: 0, momentum: 0, buy: 0, sell: 0, ratio: [], news: 0 }).get(d)

  const add = (s, kind, groups) => {
    const { date, time } = kst(s.timestamp), id = `${kind} ${date} ${time}`
    for (const [side, list] of groups) for (const p of list ?? []) {
      sig.push([id, date, time, p.market, name(p), side, p.price ?? null, p.score ?? null, (p.signals ?? []).length, p.chase ?? null])
      for (const l of p.signals ?? []) det.push([id, p.market, side, signalName(l), l])
    }
    return { id, date, time, d: dayOf(date) }
  }
  for (const s of scans.filter((x) => inMonth(x.timestamp))) {
    const { id, date, time, d } = add(s, '반등', [['매수', s.buy], ['매도', s.sell]])
    d.rebound++; d.buy += s.buy?.length ?? 0; d.sell += s.sell?.length ?? 0
    if (Number.isFinite(s.regime?.ratio)) d.ratio.push(s.regime.ratio)
    scanRows.push([id, date, time, '반등', s.buy?.length ?? 0, s.sell?.length ?? 0, null, s.regime?.label ?? null, pct(s.regime?.ratio), s.regime?.trend ?? null, pct(s.kimchi?.btcPremium), s.universe?.length ?? null])
  }
  for (const s of momentum.filter((x) => inMonth(x.timestamp))) {
    const { id, date, time, d } = add(s, '모멘텀', [['추세지속', s.picks], ['추격주의', s.chase]])
    d.momentum++
    scanRows.push([id, date, time, '모멘텀', s.picks?.length ?? 0, null, s.chase?.length ?? 0, null, null, null, null, null])
  }

  const eps = episodes.filter((e) => inMonth(e.entryTs)).map((e) => {
    const { date, time } = kst(e.entryTs)
    return [e.id, date, time, e.market, name(e), e.entryPrice ?? null, e.score ?? null, pct(e.ret1), pct(e.ret3), pct(e.ret7), pct(e.exc1), pct(e.exc3), pct(e.exc7), pct(e.mfe7), EXIT[e.exit?.reason] ?? e.exit?.reason ?? null, pct(e.exit?.ret), STATUS[e.status] ?? e.status ?? null]
  })

  const newsRows = news.filter((n) => inMonth(n.ts)).map((n) => {
    const { date, time } = kst(n.ts); dayOf(date).news++
    return [n.id, date, time, n.source, n.title, (n.markets ?? []).join(' '), n.important ? '예' : '아니오', n.kind ?? null, (n.tags ?? []).join(' '), n.url ?? null]
  })

  const px = []
  for (const [m, days] of Object.entries(majors)) for (const [d, [o, c]] of Object.entries(days)) if (dayIn(+d)) px.push([dayStr(+d), m, o, c])
  const hits = []
  for (const r of watch.filter((x) => dayIn(x.day))) {
    for (const [m, [o, c]] of Object.entries(r.px ?? {})) if (!majors[m]?.[r.day]) px.push([dayStr(r.day), m, o, c])
    for (const h of r.hits ?? []) hits.push([dayStr(r.day), h.market, h.close, pct(h.range), pct(h.drop), Math.round(h.value)])
  }
  px.sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1))

  const equity = new Map((trend?.equity ?? []).filter((e) => dayIn(e.day)).map((e) => [dayStr(e.day), e]))
  const base = new Map(Object.entries(baseline).filter(([d]) => dayIn(+d)).map(([d, v]) => [dayStr(+d), v]))
  const close = (m) => new Map(Object.entries(majors[m] ?? {}).filter(([d]) => dayIn(+d)).map(([d, v]) => [dayStr(+d), v[1]]))
  const btc = close('KRW-BTC'), eth = close('KRW-ETH')
  const daily = [...new Set([...byDay.keys(), ...equity.keys(), ...base.keys(), ...btc.keys()])].sort().map((d) => {
    const x = byDay.get(d), e = equity.get(d)
    return [d, btc.get(d) ?? null, eth.get(d) ?? null, pct(base.get(d)), x?.rebound ?? 0, x?.momentum ?? 0, x?.buy ?? 0, x?.sell ?? 0,
      x?.ratio.length ? pct(x.ratio.reduce((a, b) => a + b, 0) / x.ratio.length) : null, x?.news ?? 0, e?.trend ?? null, e?.hold ?? null, e?.half ?? null]
  })

  const trades = (trend?.trades ?? []).filter((t) => inMonth(iso(t.at))).map((t) => {
    const { date, time } = kst(iso(t.at))
    return [date, time, t.market, t.side === 'buy' ? '매수' : '매도', t.price, t.qty, Math.round(t.krw), pct(t.net), dayStr(t.signalDay)]
  })
  const weekRows = weeks.filter((w) => inMonth(w.timestamp)).map((w) => [kst(w.timestamp).date, w.predictions, pct(w.overallHitRate), w.sideStats?.buy?.predictions ?? null, pct(w.sideStats?.buy?.hitRate), w.sideStats?.sell?.predictions ?? null, pct(w.sideStats?.sell?.hitRate), w.momentum?.picks ?? null])

  const T = (name, desc, columns, rows) => ({ name, desc, columns, rows })
  return [
    T('일별', '하루 한 줄 요약. 결산은 여기서 시작', ['날짜', 'BTC 종가', 'ETH 종가', '알트 평균%', '반등 스캔', '모멘텀 스캔', '매수 신호', '매도 신호', '매수 비율 평균%', '뉴스', '추세 장부', '계속 보유', '절반 보유'], daily),
    T('매수성적', '반등 매수 신호의 이후 성적(초과% = 시장 평균 대비)', ['에피소드ID', '날짜', '시각', '마켓', '이름', '진입가', '점수', '1일 수익%', '3일 수익%', '7일 수익%', '1일 초과%', '3일 초과%', '7일 초과%', '7일 내 최고%', '청산', '청산 수익%', '채점'], eps),
    T('스캔', '스캔 한 번에 한 줄', ['스캔ID', '날짜', '시각', '종류', '매수', '매도', '추격주의', '시장 상태', '매수 비율%', 'BTC 추세', 'BTC 김프%', '대상 종목'], scanRows),
    T('신호', '스캔 × 코인에 한 줄', ['스캔ID', '날짜', '시각', '마켓', '이름', '구분', '가격', '점수', '신호 수', '추격주의 이유'], sig),
    T('신호상세', '신호 이름 하나에 한 줄. 스캔ID·마켓·구분으로 신호 표와 잇는다', ['스캔ID', '마켓', '구분', '신호', '원문'], det),
    T('코인', '마켓 코드와 이름', ['마켓', '이름'], [...names].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    T('일봉', '코인별 하루 시가·종가', ['날짜', '마켓', '시가', '종가'], px),
    T('추세매매', '추세 장부의 매매', ['날짜', '시각', '마켓', '구분', '가격', '수량', '금액', '순수익%', '신호 날짜'], trades),
    T('바닥관찰', '바닥 다지기 조건에 걸린 코인', ['날짜', '마켓', '종가', '30일 폭%', '고점 대비%', '거래대금'], hits),
    T('주간분석', '일요일 22:00 주간 분석', ['날짜', '예측 수', '적중률%', '매수 예측', '매수 적중률%', '매도 예측', '매도 적중률%', '모멘텀 픽'], weekRows),
    T('뉴스', '수집한 뉴스·공지', ['뉴스ID', '날짜', '시각', '출처', '제목', '관련 마켓', '중요', '종류', '태그', '주소'], newsRows),
  ]
}

const cell = (v) => {
  if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return ''
  if (typeof v === 'number') return String(v)
  let s = String(v).replace(/[\r\n]+/g, ' ')
  if (/^[=+\-@\t]/.test(s)) s = `'${s}` // 엑셀이 수식으로 실행하지 않게
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const toCsv = (columns, rows) => '\uFEFF' + [columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'

// 3시간 슬롯(00·03·…·21시) 중 지금까지 지난 것과 실제로 기록된 것. 슬롯 뒤 1시간 안의 기록만 그 슬롯으로 친다.
export function slotCoverage(month, timestamps, now) {
  const [from, to] = monthRange(month)
  const got = new Set(timestamps.map((t) => Date.parse(t)).filter((t) => (t - from) % SLOT < 3600_000).map((t) => Math.floor((t - from) / SLOT)))
  const expected = Math.max(0, Math.ceil((Math.min(now - 600_000, to) - from) / SLOT)), missing = [] // 막 시작한 스캔은 10분 기다린다
  let n = 0
  for (let i = 0; i < expected; i++) { if (got.has(i)) n++; else { const k = kst(iso(from + i * SLOT)); missing.push(`${k.date.slice(5)} ${k.time.slice(0, 5)}`) } }
  return { expected, got: n, missing }
}

// 원본은 쌓이기만 하므로 행이 줄었다면 원본이 잘린 것이다 → 기존 파일을 지킨다. 못 쓴 파일의 사유를 돌려준다.
export function writeTables(dir, tables) {
  mkdirSync(dir, { recursive: true })
  const problems = []
  for (const t of tables) {
    const file = join(dir, `${t.name}.csv`)
    try {
      const old = existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n').length - 1 : 0
      if (t.rows.length < old) { problems.push(`${t.name}.csv: 저장된 ${old}행보다 적은 ${t.rows.length}행이라 덮어쓰지 않음`); continue }
      writeFileSync(file + '.tmp', toCsv(t.columns, t.rows), 'utf8')
      renameSync(file + '.tmp', file)
    } catch (e) { problems.push(`${t.name}.csv: ${/EBUSY|EPERM|EACCES/.test(e.code) ? '엑셀 등에서 열려 있어 못 씀' : e.message}`) }
  }
  return problems
}

export function readme(month, tables, cover, now, problems = []) {
  const k = kst(iso(now)), done = now >= monthRange(month)[1]
  const line = (n, c) => `- ${n}: ${c.got}/${c.expected}회${c.missing.length ? ` · 빠짐 ${c.missing.slice(0, 10).join(', ')}${c.missing.length > 10 ? ` 외 ${c.missing.length - 10}` : ''}` : ''}`
  return `# ${month} 결산 자료${done ? '' : ' (진행 중)'}

${k.date} ${k.time} 갱신. 원본에서 자동으로 다시 만들므로 여기서 고친 내용은 다음 갱신 때 사라진다. 고칠 일이 있으면 복사해서 쓴다.

| 파일 | 내용 | 행 |
|---|---|---|
${tables.map((t) => `| ${t.name}.csv | ${t.desc} | ${t.rows.length.toLocaleString('en-US')} |`).join('\n')}

## 수집 현황

${line('반등 스캔', cover.rebound)}
${line('모멘텀 스캔', cover.momentum)}
${problems.map((p) => `- ⚠️ ${p}`).join('\n')}

## 읽는 법

- 시각은 한국 시각이다. 일봉·알트 평균·바닥관찰의 날짜는 그날 09:00에 시작해 다음 날 09:00에 끝나는 봉이고, 장부 금액은 그날 09:05 값이다.
- 빈칸은 0이 아니라 아직 없는 값이다. 7일 성적은 신호가 나온 지 8일쯤 지나야 찬다.
- 초과%는 같은 기간 시장 평균을 뺀 값이다.
`
}
