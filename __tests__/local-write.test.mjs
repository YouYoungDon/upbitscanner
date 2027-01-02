import { describe, it, expect } from 'vitest'
import { isLocalWrite, isAllowedRequest } from '../lib/local-write.mjs'

const ok = (headers) => isLocalWrite({ headers })

describe('isLocalWrite — 다른 웹사이트의 쓰기 요청 차단', () => {
  it('대시보드 화면에서 보낸 요청은 통과', () => {
    expect(ok({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' })).toBe(true)
    expect(ok({ host: 'localhost:8787', origin: 'http://localhost:8787' })).toBe(true)
  })
  it('Origin이 없는 로컬 프로그램(curl·봇)은 통과', () => {
    expect(ok({ host: '127.0.0.1:8787' })).toBe(true)
  })
  it('다른 사이트·다른 포트·null Origin은 거부', () => {
    expect(ok({ host: '127.0.0.1:8787', origin: 'https://evil.example' })).toBe(false)
    expect(ok({ host: '127.0.0.1:8787', origin: 'http://127.0.0.1:3000' })).toBe(false)
    expect(ok({ host: '127.0.0.1:8787', origin: 'null' })).toBe(false)
  })
  it('Origin이 같아도 로컬 주소가 아니면 거부(DNS 재바인딩)', () => {
    expect(ok({ host: 'evil.example:8787', origin: 'http://evil.example:8787' })).toBe(false)
    expect(ok({})).toBe(false)
  })
})

describe('isAllowedRequest — 읽기 요청도 접속 주소를 확인', () => {
  const allowed = (method, headers) => isAllowedRequest({ method, headers })

  it('DNS 재바인딩: 남의 도메인으로 들어온 읽기 요청은 막는다', () => {
    expect(allowed('GET', { host: 'evil.example:8787' })).toBe(false)
    expect(allowed('HEAD', { host: 'evil.example:8787' })).toBe(false)
    expect(allowed('GET', { host: '127.0.0.1.evil.example:8787' })).toBe(false)
    expect(allowed('GET', {})).toBe(false)
  })
  it('이 PC 주소로 들어온 읽기 요청은 통과한다', () => {
    expect(allowed('GET', { host: '127.0.0.1:8787' })).toBe(true)
    expect(allowed('GET', { host: 'localhost:8787' })).toBe(true)
  })
  it('쓰기 요청은 Origin까지 확인한다', () => {
    expect(allowed('POST', { host: '127.0.0.1:8787', origin: 'https://evil.example' })).toBe(false)
    expect(allowed('DELETE', { host: 'evil.example:8787', origin: 'http://evil.example:8787' })).toBe(false)
    expect(allowed('POST', { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' })).toBe(true)
  })
})
