import { describe, it, expect } from 'vitest'
import { parseCommand, resolveSymbol, formatCoin, formatStatus, formatStrategy, formatPositions, formatScorecard, formatHelp, formatNotFound, formatPaper } from '../lib/bot-commands.mjs'

describe('parseCommand', () => {
  it('정식 명령·별칭 정규화', () => {
    expect(parseCommand('/scan')).toEqual({ cmd: 'scan', arg: '' })
    expect(parseCommand('/c SOPH')).toEqual({ cmd: 'coin', arg: 'SOPH' })
    expect(parseCommand('/코인 소폰')).toEqual({ cmd: 'coin', arg: '소폰' })
    expect(parseCommand('/s')).toEqual({ cmd: 'status', arg: '' })
    expect(parseCommand('/status')).toEqual({ cmd: 'status', arg: '' })
    expect(parseCommand('/전략')).toEqual({ cmd: 'strategy', arg: '' })
    expect(parseCommand('/포지션')).toEqual({ cmd: 'positions', arg: '' })
    expect(parseCommand('/스코어카드')).toEqual({ cmd: 'scorecard', arg: '' })
    expect(parseCommand('/help')).toEqual({ cmd: 'help', arg: '' })
  })
  it('@봇이름 접미사·앞뒤 공백 허용', () => {
    expect(parseCommand('  /scan@my_bot  ')).toEqual({ cmd: 'scan', arg: '' })
    expect(parseCommand('/코인@my_bot BTC')).toEqual({ cmd: 'coin', arg: 'BTC' })
  })
  it('미지 명령 → help로 안내', () => {
    expect(parseCommand('/xyz')).toEqual({ cmd: 'help', arg: '' })
  })
  it('슬래시 없는 일반 텍스트 → null(무시)', () => {
    expect(parseCommand('안녕')).toBeNull()
    expect(parseCommand('')).toBeNull()
    expect(parseCommand('코인이 많이 올랐네')).toBeNull()
  })
  it('슬래시 없이 첫 단어가 명령어면 명령으로 받는다', () => {
    expect(parseCommand('help')).toEqual({ cmd: 'help', arg: '' })
    expect(parseCommand('c SOL')).toEqual({ cmd: 'coin', arg: 'SOL' })
    expect(parseCommand('코인 솔라나')).toEqual({ cmd: 'coin', arg: '솔라나' })
    expect(parseCommand('S')).toEqual({ cmd: 'status', arg: '' })
  })
})

describe('resolveSymbol', () => {
  const markets = [
    { market: 'KRW-SOPH', korean_name: '소폰' },
    { market: 'KRW-BTC', korean_name: '비트코인' },
    { market: 'KRW-SONIC', korean_name: '소닉' },
  ]
  it('영문 심볼(대소문자 무시)', () => {
    expect(resolveSymbol('soph', markets)).toEqual({ market: 'KRW-SOPH', korean_name: '소폰' })
  })
  it('한글명', () => {
    expect(resolveSymbol('비트코인', markets)).toEqual({ market: 'KRW-BTC', korean_name: '비트코인' })
  })
  it('KRW- 프리픽스 그대로', () => {
    expect(resolveSymbol('KRW-BTC', markets)).toEqual({ market: 'KRW-BTC', korean_name: '비트코인' })
  })
  it('미존재 → 부분일치 후보 최대 3개', () => {
    const r = resolveSymbol('소', markets)
    expect(r.notFound).toBe(true)
    expect(r.suggestions).toEqual(expect.arrayContaining(['소폰(SOPH)', '소닉(SONIC)']))
  })
  it('완전 미매칭 → 빈 후보', () => {
    expect(resolveSymbol('zzzz', markets)).toEqual({ notFound: true, suggestions: [] })
  })
})

describe('formatCoin', () => {
  it('지표·90일위치·유의지정·시그니처 포함', () => {
    const out = formatCoin({
      korean_name: '소폰', market: 'KRW-SOPH',
      indicators: { price: 5.02, rsi: 22.6, stoch: { k: 5.6 }, macd: { hist: -0.06 }, volRatio: 0.34, ema20: 6.4, ema50: 7.4 },
      quietBottom: { rsi: 22.6, stochK: 5.6, volRatio: 0.34 },
      designation: { warning: false, cautions: [] },
      pos90: 2,
    })
    expect(out).toContain('소폰')
    expect(out).toContain('SOPH')
    expect(out).toContain('5.02')
    expect(out).toContain('22.6')
    expect(out).toContain('90일')
    expect(out).toContain('조용한바닥')
  })
  it('유의지정 있으면 경고 표기', () => {
    const out = formatCoin({
      korean_name: '테스트', market: 'KRW-TT',
      indicators: { price: 100, rsi: 50, stoch: { k: 50 }, macd: { hist: 0 }, volRatio: 1, ema20: 100, ema50: 100 },
      quietBottom: null, designation: { warning: true, cautions: ['거래량급등'] }, pos90: 50,
    })
    expect(out).toContain('유의')
  })
  it('price(실시간가) 있으면 확정 종가 대신 그걸 표시', () => {
    const out = formatCoin({
      korean_name: '소폰', market: 'KRW-SOPH', price: 5.55,
      indicators: { price: 5.02, rsi: 30, stoch: { k: 10 }, macd: { hist: -0.1 }, volRatio: 1, ema20: 6, ema50: 7 },
      quietBottom: null, designation: { warning: false, cautions: [] }, pos90: 5,
    })
    expect(out).toContain('5.55')     // 실시간가
    expect(out).not.toContain('5.02') // 확정 종가는 헤더에 안 나옴
  })
  it('MACD null이면 하락(▼) 대신 "-"', () => {
    const out = formatCoin({
      korean_name: '신규', market: 'KRW-NEW',
      indicators: { price: 10, rsi: null, stoch: null, macd: null, volRatio: null, ema20: 10, ema50: 10 },
      quietBottom: null, designation: { warning: false, cautions: [] }, pos90: 0,
    })
    expect(out).toContain('MACD -')
    expect(out).not.toContain('▼')
  })
})

describe('formatStatus', () => {
  it('시장심리·매수매도·상위매수 포함', () => {
    const out = formatStatus({ ratio: 0.08, trend: 'bear', buyCount: 8, sellCount: 106, topBuy: [{ korean_name: '엘프', market: 'KRW-ELF', score: 16.9 }] })
    expect(out).toContain('0.08')
    expect(out).toContain('8')
    expect(out).toContain('엘프')
    expect(out).toContain('상위 매수</b> (참고용)')
  })
  it('kimchi 있으면 김치프 줄 (부호·밴드)', () => {
    const out = formatStatus({ ratio: 0.5, trend: 'neutral', buyCount: 10, sellCount: 20, topBuy: [], kimchi: { btcPremium: 0.042, band: 'overheat' } })
    expect(out).toContain('김치프')
    expect(out).toContain('+4.20%')
    expect(out).toContain('과열')
  })
  it('kimchi 없으면 김치프 줄 없음', () => {
    const out = formatStatus({ ratio: 0.5, trend: 'neutral', buyCount: 10, sellCount: 20, topBuy: [] })
    expect(out).not.toContain('김치프')
  })
  it('funding 있으면 시장 펀딩 줄', () => {
    const out = formatStatus({ ratio: 0.5, trend: 'neutral', buyCount: 10, sellCount: 20, topBuy: [], funding: { medianRate: 0.0003 } })
    expect(out).toContain('시장 펀딩')
    expect(out).toContain('+0.0300%')
  })
})

describe('formatStrategy', () => {
  it('승률·SL/TP·보유목록', () => {
    const out = formatStrategy({ n: 13, sl: 2, tp: 0, time: 5, open: 6, noData: 0, winRate: 0.143, avgRet: -0.045, openList: [{ korean_name: '칠리즈', market: 'KRW-CTZ', ret1: -0.005 }] })
    expect(out).toContain('13')
    expect(out).toContain('14%')
    expect(out).toContain('칠리즈')
  })
  it('risk 있으면 MDD·샤프 줄', () => {
    const out = formatStrategy({ n: 3, sl: 1, tp: 1, time: 1, open: 0, noData: 0, winRate: 0.667, avgRet: 0.037, risk: { mdd: -0.1, sharpe: 0.26, n: 3 } })
    expect(out).toContain('MDD')
    expect(out).toContain('-10.0%')
    expect(out).toContain('0.26')
  })
  it('risk 없으면 MDD 줄 없음', () => {
    const out = formatStrategy({ n: 3, sl: 1, tp: 1, time: 1, open: 0, noData: 0, winRate: 0.667, avgRet: 0.037 })
    expect(out).not.toContain('MDD')
  })
  it('risk n<2면 MDD 줄 숨김 (UI와 일치)', () => {
    const out = formatStrategy({ n: 1, sl: 1, tp: 0, time: 0, open: 0, noData: 0, winRate: 1, avgRet: 0.1, risk: { mdd: null, sharpe: null, n: 1 } })
    expect(out).not.toContain('MDD')
  })
})

describe('formatPositions', () => {
  it('빈 목록 안내', () => {
    expect(formatPositions([])).toContain('보유 포지션 없음')
  })
  it('종목·손절근접도', () => {
    const out = formatPositions([{ market: 'KRW-SOPH', korean_name: '소폰', price: 5.02, stopLoss: 5.54, toSLPct: -9.4 }])
    expect(out).toContain('소폰')
    expect(out).toContain('5.54')
  })
})

describe('formatScorecard', () => {
  it('지평선별 승률', () => {
    const out = formatScorecard({ h1: { winRate: 0.42, avgRet: 0.01, sharpe: 0.33, n: 401 }, h3: { winRate: 0.26, avgRet: -0.01, sharpe: null, n: 300 }, h7: { winRate: 0.16, avgRet: -0.02, sharpe: null, n: 200 }, total: 936, pendingCount: 20 })
    expect(out).toContain('42%')
    expect(out).toContain('936')
    expect(out).toContain('0.33') // h1 샤프
  })
  it('risk 있으면 MDD·샤프 줄', () => {
    const out = formatScorecard({ h1: { winRate: 0.42, avgRet: 0.01, sharpe: 0.33, n: 401 }, h3: { n: 0 }, h7: { n: 0 }, total: 936, pendingCount: 20, risk: { mdd: -0.03, sharpe: 0.33, n: 42 } })
    expect(out).toContain('MDD')
    expect(out).toContain('-3.0%')
  })
  it('risk n<2면 MDD 줄 숨김 (UI와 일치)', () => {
    const out = formatScorecard({ h1: { winRate: 0.42, avgRet: 0.01, sharpe: 0.33, n: 401 }, h3: { n: 0 }, h7: { n: 0 }, total: 936, pendingCount: 20, risk: { mdd: null, sharpe: null, n: 1 } })
    expect(out).not.toContain('MDD')
  })
})

describe('formatHelp / formatNotFound', () => {
  it('help는 명령어 나열', () => {
    const h = formatHelp()
    expect(h).toContain('/scan')
    expect(h).toContain('/코인')
  })
  it('notFound는 후보 제시', () => {
    expect(formatNotFound('소', ['소폰(SOPH)', '소닉(SONIC)'])).toContain('소폰(SOPH)')
  })
})

describe('비용·시장 기준선 표시 (2026-10-08 퀀트 QA)', () => {
  it('스코어카드: 비용 차감 승률과 시장 대비 초과·t를 함께 보여준다', () => {
    const h = { winRate: 0.6, winRateNet: 0.52, avgRet: 0.01, avgNet: 0.007, sharpe: 0.1, n: 100, excMean: -0.0017, excT: -0.56, excDays: 40 }
    const out = formatScorecard({ h1: h, h3: { n: 0 }, h7: { n: 0 }, total: 100, pendingCount: 0 })
    expect(out).toContain('비용후 52%')
    expect(out).toContain('시장대비 -0.17%p')
    expect(out).toContain('t=-0.56')
    expect(out).toContain('우연과 구별 안 됨') // |t|<2 안내
  })
  it('스코어카드: 초과 데이터가 없으면 시장대비 표기 생략', () => {
    const out = formatScorecard({ h1: { winRate: 0.42, avgRet: 0.01, sharpe: 0.33, n: 401 }, h3: { n: 0 }, h7: { n: 0 }, total: 936, pendingCount: 20 })
    expect(out).not.toContain('시장대비')
  })
  it('전략: 슬롯 분할 MDD와 검증 한계 문구', () => {
    const out = formatStrategy({ n: 3, sl: 1, tp: 1, time: 1, open: 0, noData: 0, winRate: 0.667, avgRet: 0.037, risk: { mdd: -0.03, sharpe: 0.26, n: 3, slots: 3 } })
    expect(out).toContain('슬롯 3')
    expect(out).toContain('시장 대비 우위 미확인')
  })
})

describe('모의매매 명령', () => {
  it('모의·모의매매·paper 를 paper 명령으로 읽는다', () => {
    expect(parseCommand('모의')).toEqual({ cmd: 'paper', arg: '' })
    expect(parseCommand('/모의매매')).toEqual({ cmd: 'paper', arg: '' })
    expect(parseCommand('paper')).toEqual({ cmd: 'paper', arg: '' })
  })
  it('formatPaper: XL 장부 이름표', () => {
    const t = formatPaper({ books: { main_xl: { equity: 10_000_000, ret: 0, open: [], summary: { n: 0 }, closed: [] } } })
    expect(t).toContain('메인 1천만')
  })
  it('formatPaper: random 장부는 "무작위 대조"', () => {
    const t = formatPaper({ books: { random: { equity: 500000, ret: 0, open: [], summary: { n: 0 }, closed: [] } } })
    expect(t).toContain('무작위 대조')
  })
  it('formatPaper: 장부별 평가금·수익률·시장 대비·보유·손절 근접·최근 청산', () => {
    const view = {
      lastRun: '2026-10-19T11:10:01Z',
      books: {
        main: { equity: 474290, ret: -0.0514, market: -0.04, vsMarket: -0.0114, open: [
          { name: '헤데라', ret: -0.11, toStop: -0.01 }, { name: '솔라나', ret: 0.02, toStop: -0.13 } ],
          summary: { n: 22, win: 0.36, pnl: -40000 }, closed: [{ name: '애니메코인', exitType: 'tp', net: 0.12, exitAt: 1792000000000 }] },
        momentum: { equity: 494294, ret: -0.0114, market: -0.04, open: [], summary: { n: 0 }, closed: [] },
      },
    }
    const t = formatPaper(view)
    expect(t).toContain('메인')
    expect(t).toContain('474,290')
    expect(t).toContain('-5.14%')
    expect(t).toContain('시장 대비 -1.14%p(어제 마감)')
    expect(t).toContain('헤데라') // 손절선 2% 안쪽 경고
    expect(t).not.toMatch(/⚠️[^\n]*솔라나/)
    expect(t).toContain('애니메코인')
    expect(t).toContain('모멘텀')
  })
  it('formatPaper: 현재가를 못 받았으면 그렇다고 알린다', () => {
    const t = formatPaper({ pricesMissing: true, books: { main: { equity: 500000, ret: 0, market: null, vsMarket: null, open: [{ name: 'X', ret: null, toStop: null }], summary: { n: 0 }, closed: [] } } })
    expect(t).toContain('현재가 조회 실패')
  })
  it('formatPaper: 데이터 없으면 안내', () => {
    expect(formatPaper(null)).toContain('없')
    expect(formatPaper({ empty: true })).toContain('없')
  })
  it('도움말에 모의 명령이 있다', () => {
    expect(formatHelp()).toContain('/모의')
  })
})

describe('formatPaper — 텔레그램 4096자 제한(XL 장부 10-22~)', () => {
  it('손절선 2% 안쪽은 장부당 5개까지만, 나머지는 "외 N건"', () => {
    const open = Array.from({ length: 40 }, (_, i) => ({ name: `코인${i}`, ret: -0.1, toStop: -0.01 }))
    const books = Object.fromEntries(['main', 'momentum', 'random', 'main_xl', 'momentum_xl', 'random_xl'].map((k) => [k, { equity: 1, ret: 0, open, summary: { n: 0 }, closed: [] }]))
    const t = formatPaper({ books })
    expect(t).toContain('외 35건')
    expect(t).not.toContain('코인5,')
    expect(t.length).toBeLessThan(4096)
  })
})
