// 대시보드의 쓰기 요청(POST·DELETE)이 이 PC의 대시보드 화면이나 로컬 프로그램에서 왔는지 확인한다.
// 서버는 127.0.0.1에만 열려 있지만, 브라우저로 연 다른 웹사이트도 127.0.0.1로 요청을 보낼 수 있다.
// 브라우저는 쓰기 요청에 Origin을 반드시 붙이므로, Origin이 있으면 접속 주소와 같아야 한다. 없으면 curl·봇 같은 로컬 프로그램.
// 접속 주소(Host)도 로컬이어야 한다 — 남의 도메인을 127.0.0.1로 돌려놓는 DNS 재바인딩 방어.
export function isLocalWrite(req) {
  const { host, origin } = req.headers
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host ?? '')) return false
  return origin == null || origin === `http://${host}`
}
