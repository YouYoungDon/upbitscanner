import { describe, it, expect } from 'vitest'
import { isLocalWrite } from '../lib/local-write.mjs'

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
