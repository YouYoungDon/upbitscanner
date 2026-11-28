import { describe, it, expect } from 'vitest'
import { readableSignals, BUY_REFERENCE_NOTE, buyAlertHeader } from '../lib/signal-format.mjs'

describe('readableSignals', () => {
  it('골든크로스(Stoch·MACD)·거래량·지속을 근거로 추출', () => {
    const r = readableSignals(['Stoch 과매도 골든크로스 (11)', 'MACD 골든크로스', '거래량 급증 (10.0x)', '🔥지속 매수권 (3회+)'])
    expect(r.reasons).toContain('골든크로스(Stoch·MACD)')
    expect(r.reasons).toContain('거래량 10.0배')
    expect(r.reasons.some((x) => x.includes('지속'))).toBe(true)
  })
  it('추격주의·업비트비중을 경고로 분리', () => {
    const r = readableSignals(['거래량 급증 (43.4x)', '⚠️추격주의(급등후)', '⚠️업비트비중 53%'])
    expect(r.warns).toContain('추격주의(급등후)')
    expect(r.warns.some((x) => x.includes('업비트비중'))).toBe(true)
  })
  it('펀딩 과열은 경고, 스퀴즈연료는 근거', () => {
    const over = readableSignals(['⚡펀딩 과열'])
    expect(over.warns.some((x) => x.includes('펀딩 과열'))).toBe(true)
    const fuel = readableSignals(['과매도 반등', '⚡펀딩 스퀴즈연료(강)'])
    expect(fuel.reasons.some((x) => x.includes('스퀴즈연료'))).toBe(true)
  })
  it('스퀴즈연료 강/약 티어 구분 보존', () => {
    expect(readableSignals(['⚡펀딩 스퀴즈연료(강)']).reasons).toContain('⚡펀딩 스퀴즈연료(강)')
    expect(readableSignals(['⚡펀딩 스퀴즈연료']).reasons).toContain('⚡펀딩 스퀴즈연료')
    // 약 티어에 (강)이 섞여들어가지 않음
    expect(readableSignals(['⚡펀딩 스퀴즈연료']).reasons).not.toContain('⚡펀딩 스퀴즈연료(강)')
  })
  it('구조리스크는 경고로 — 래퍼를 벗기고 플래그만 노출(괄호 이중중첩 제거)', () => {
    const r = readableSignals(['⚠️구조리스크(언락오버행(유통 41%)·거래소 주의)'])
    expect(r.warns).toContain('언락오버행(유통 41%) · 거래소 주의')
    expect(r.warns.some((x) => x.includes('구조리스크'))).toBe(false) // 래퍼는 벗겨진다
  })
  it('구조리스크 플래그가 하나뿐이어도 정상', () => {
    expect(readableSignals(['⚠️구조리스크(거래소 주의)']).warns).toContain('거래소 주의')
  })
  it('구조리스크 형식이 예상과 다르면 원문 폴백(⚠️만 제거)', () => {
    expect(readableSignals(['⚠️구조리스크']).warns).toContain('구조리스크')
  })
  it('과매도만 있고 골든크로스 없으면 "과매도 반등"', () => {
    expect(readableSignals(['RSI 과매도 (29)']).reasons).toContain('과매도 반등')
  })
  it('🎯전략 태그 → strategy true', () => {
    expect(readableSignals(['🎯전략(조용한바닥)']).strategy).toBe(true)
  })
  it('빈 입력 안전', () => {
    expect(readableSignals(null)).toEqual({ reasons: [], warns: [], strategy: false })
  })
})

describe('buyAlertHeader', () => {
  it('제목·날짜 다음 줄에 참고용 표시(11-28 판정 실패)', () => {
    expect(BUY_REFERENCE_NOTE).toBe('ℹ️ 참고용 — 시장 대비 우위 없음 (11-28 판정)')
    const lines = buyAlertHeader('11월 28일 (토)', '09:00').split('\n')
    expect(lines[0]).toContain('업비트 매수 신호')
    expect(lines[1]).toContain('11월 28일 (토)')
    expect(lines[1]).toContain('09:00')
    expect(lines[2]).toBe(BUY_REFERENCE_NOTE)
  })
  it('날짜·시간은 HTML escape', () => {
    expect(buyAlertHeader('<a>', '&')).toContain('&lt;a&gt;')
    expect(buyAlertHeader('<a>', '&')).toContain('&amp;')
  })
})
