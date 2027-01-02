// 대시보드 요청이 이 PC의 대시보드 화면이나 로컬 프로그램에서 왔는지 확인한다.
// 서버는 127.0.0.1에만 열려 있지만, 브라우저로 연 다른 웹사이트도 127.0.0.1로 요청을 보낼 수 있다.

// 접속 주소(Host)가 로컬인가 — 남의 도메인을 127.0.0.1로 돌려놓는 DNS 재바인딩 방어.
// 재바인딩된 페이지는 같은 출처로 취급돼 응답까지 읽으므로 읽기 요청에도 필요하다.
function isLocalHost(req) {
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')
}

// 브라우저는 쓰기 요청에 Origin을 반드시 붙이므로, Origin이 있으면 접속 주소와 같아야 한다. 없으면 curl·봇 같은 로컬 프로그램.
export function isLocalWrite(req) {
  const { host, origin } = req.headers
  return isLocalHost(req) && (origin == null || origin === `http://${host}`)
}

// 모든 요청은 Host를, 쓰기(GET·HEAD 외)는 Origin까지 확인한다.
export function isAllowedRequest(req) {
  return req.method === 'GET' || req.method === 'HEAD' ? isLocalHost(req) : isLocalWrite(req)
}
