import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

// 2027-01-02 QA 회귀 가드 — public/app.js는 전역 브라우저 스크립트라 소스에서 함수를 꺼내 평가한다.
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'app.js'), 'utf8')
const fn = (name) => {
  const m = src.match(new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}'))
  if (!m) throw new Error('함수 추출 실패: ' + name)
  return new Function(`${m[0]}; return ${name}`)()
}

describe('findCoin — 기록 종목 검색', () => {
  const list = [
    { market: 'KRW-GEOD', korean_name: '지오드넷' },
    { market: 'KRW-SHIB', korean_name: '시바이누' },
    { market: 'KRW-BTC', korean_name: '비트코인' },
    { market: 'KRW-BTT', korean_name: '비트토렌트' },
  ]
  it('티커·소문자·KRW-형식·한글 이름', () => {
    const findCoin = fn('findCoin')
    for (const q of ['SHIB', 'shib', 'KRW-SHIB', '시바이누', ' 시바 ']) expect(findCoin(list, q)).toBe('KRW-SHIB')
  })
  it('정확히 같은 것이 먼저, 빈 값·없는 이름은 null', () => {
    const findCoin = fn('findCoin')
    expect(findCoin(list, 'BTC')).toBe('KRW-BTC')
    expect(findCoin(list, '')).toBeNull()
    expect(findCoin(list, '  ')).toBeNull()
    expect(findCoin(list, '없는코인')).toBeNull()
    expect(findCoin(null, 'BTC')).toBeNull()
  })
})

describe('가격 표시·문구', () => {
  it('코인 가격에 3자리로 반올림하는 fmt를 쓰지 않는다', () => {
    expect(src).not.toMatch(/\$\{fmt\((p|e|t)\.(price|entryPrice)\)\}/)
  })
  it('홈에 적중률 1위 문구가 없다', () => {
    expect(src).not.toContain('적중률1위')
  })
  it('모의매매 화면은 오류를 "시작 전"보다 먼저 본다', () => {
    expect(src.indexOf('if (d.error)')).toBeGreaterThan(0)
    expect(src.indexOf('if (d.error)')).toBeLessThan(src.indexOf('아직 시작 전입니다'))
  })
  it('지연 배지는 스캔 두 번(6시간)을 놓친 7시간부터', () => {
    expect(src).toContain('> 7 * 3600 * 1000')
  })
})
