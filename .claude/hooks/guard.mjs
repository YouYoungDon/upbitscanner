// Claude Code PreToolUse 훅 — 실험 중 고정 규칙을 도구 호출 단계에서 막는다(2026-12-26).
// 1) data/ 파일 수정(Edit·Write·셸 쓰기/삭제)  2) 스케줄러 전용 스크립트 수동 실행(정시 로그·장부와 경합)
// 3) git으로 data/·외부 자료(backupData.md) 커밋, 작업 트리의 data/ 변경 되돌리기(살아 있는 장부가 날아간다)
// 막으면 exit 2 + stderr 사유 → Claude에게 사유가 전달된다. 사용자가 직접 터미널에서 실행하는 건 막지 않는다.
// 한계: node -e 같은 스크립트 안에서 쓰는 건 못 잡는다 — 규칙(메모리·스킬)과 함께 쓴다.

const DATA = /(^|[\s"'=\\/])data[\\/]/
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])

// 명령 자리(줄 처음, ; && || | ( 뒤)에 올 때만 — 커밋 메시지·검색어·파일 내용 속 언급은 통과
const CMD = String.raw`(?:^|[;&|(\n])\s*`
const SCHEDULED = [
  new RegExp(CMD + String.raw`npm\s+run\s+(scan|momentum|paper|weekly|scorecard)(?![\w:-])`),
  new RegExp(CMD + String.raw`node\s+(?:--(?!check)\S+\s+)*["']?[^\s"']*scripts[\\/](monitor|momentum-scan|paper-trade|weekly-analysis|scorecard)\.mjs`),
]
// 셸 쓰기: 리다이렉트, 지우기·옮기기, 제자리 편집, PowerShell 쓰기 cmdlet — 그 뒤에 data/ 경로가 오면
const SHELL_WRITE = /(>>?|\b(rm|mv|tee|truncate|Remove-Item|Move-Item|Set-Content|Add-Content|Out-File|Clear-Content|New-Item)\b|\bsed\s+(-\w*\s+)*-i)[^|;&]*?(^|[\s"'=\\/])data[\\/]/
const GIT = [
  [/\bgit\s+add\b[^|;&]*(\s(-A|--all|\.)(\s|$)|(^|[\s"'/])data[\\/]|backupData\.md)/, 'git add로 data/·backupData.md·전체 추가는 막혀 있다 — 바꾼 파일만 이름으로 add'],
  [/\bgit\s+commit\b[^|;&]*\s-(a\w*|\w*a)\b|\bgit\s+commit\b[^|;&]*--all\b/, 'git commit -a는 data/ 변경까지 커밋한다 — 파일을 이름으로 add한 뒤 commit'],
  [/\bgit\s+stash(\s+(push|save)\b|\s*$|\s+-)/, 'git stash는 작업 트리의 data/(살아 있는 장부·로그) 변경을 치운다'],
  [/\bgit\s+reset\b[^|;&]*--hard/, 'git reset --hard는 data/ 변경을 날린다'],
  [/\bgit\s+clean\b/, 'git clean은 추적 안 되는 data/ 파일을 지운다'],
  [/\bgit\s+(checkout|restore)\b[^|;&]*(\s\.(\s|$)|(^|[\s"'/])data([\\/]|\s|$))/, 'git checkout/restore로 data/나 전체를 되돌리면 장부가 날아간다'],
]

export function check({ tool_name, tool_input = {} } = {}) {
  if (FILE_TOOLS.has(tool_name)) {
    const p = String(tool_input.file_path ?? tool_input.notebook_path ?? '').replace(/\\/g, '/')
    if (/\/upbit-dashboard\/data\//.test(p) || /^data\//.test(p)) return { block: true, reason: 'data/ 파일은 스케줄러만 쓴다(장부·로그 수정 금지)' }
    return { block: false }
  }
  if (SHELL_TOOLS.has(tool_name)) {
    const c = String(tool_input.command ?? '')
    if (SCHEDULED.some((re) => re.test(c))) return { block: true, reason: '스캔·모의매매·주간분석·스코어카드는 작업 스케줄러만 실행한다(정시 로그·장부와 경합) — 읽기 전용 보고서(paper:report, daily-check, research/)를 쓸 것' }
    if (SHELL_WRITE.test(c)) return { block: true, reason: 'data/ 파일을 셸로 쓰거나 지우는 건 막혀 있다(장부·로그 수정 금지)' }
    for (const [re, reason] of GIT) if (re.test(c)) return { block: true, reason }
  }
  return { block: false }
}

// 훅으로 실행될 때만 stdin을 읽는다(테스트에서 import할 때는 실행 안 함)
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  let buf = ''
  process.stdin.on('data', (d) => (buf += d))
  process.stdin.on('end', () => {
    let input = {}
    try { input = JSON.parse(buf) } catch { process.exit(0) } // 못 읽으면 막지 않는다
    const r = check(input)
    if (r.block) { process.stderr.write(`[guard] ${r.reason}\n`); process.exit(2) }
    process.exit(0)
  })
}
