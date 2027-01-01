// Claude Code PreToolUse 훅 — 실험 중 고정 규칙을 도구 호출 단계에서 막는다(2026-12-26).
// 1) data/ 파일 수정(Edit·Write·셸 쓰기/복사/삭제)  2) 스케줄러·상주 데몬 스크립트 수동 실행(정시 로그·장부·텔레그램 폴링과 경합)
// 3) git으로 data/·외부 자료(backupData.md) 커밋, 작업 트리의 data/ 변경 되돌리기(살아 있는 장부가 날아간다)
// 막으면 exit 2 + stderr 사유 → Claude에게 사유가 전달된다. 사용자가 직접 터미널에서 실행하는 건 막지 않는다.
//
// 셸 명령은 (1) heredoc 본문·공백 있는 따옴표 문자열을 지우고 (2) ; && || | & 줄바꿈으로 나눈 뒤
// (3) 각 명령의 맨 앞 단어로 판정한다 — 커밋 메시지·검색어·node -e 코드 속 "npm run scan", "=>", "rm -rf" 언급은 통과.
// 한계(의도): node -e·스크립트 안에서 쓰는 것, 공백 있는 따옴표 경로, settings.json·이 파일을 고쳐 훅을 끄는 것은
// 못 잡는다 — 규칙(메모리·스킬)과 함께 쓰는 안전망이다.
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..').replace(/\\/g, '/').toLowerCase()
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])

// 셸 인자 하나가 이 저장소의 data/를 가리키나(상대 data/·./data/, 절대 …/upbit-dashboard/data/, $CLAUDE_PROJECT_DIR/data/)
export function isDataArg(tok) {
  const t = String(tok).replace(/^["']|["']$/g, '').replace(/\\/g, '/')
  return /^(\.\/)?data(\/|$)/i.test(t) || /upbit-dashboard\/+data(\/|$)/i.test(t) || /^\$\{?CLAUDE_PROJECT_DIR\}?\/data(\/|$)/.test(t)
}

// heredoc 본문·PowerShell here-string·공백/연산자가 든 따옴표 문자열을 지운다. 공백 없는 따옴표 토큰("data/x.json")은 남긴다.
export function stripShell(c) {
  return String(c)
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g, '<<H$3')
    .replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "''")
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => {
      const inner = q.slice(1, -1)
      return /^[^\s;&|<>()$`]*$/.test(inner) ? inner : "''"
    })
}

// 명령 단위로 나누고 앞머리(괄호·then/do·환경변수 대입·sudo 등)를 걷어낸다
export function segments(c) {
  return stripShell(c)
    .replace(/\d*>&\d+/g, ' ')
    .split(/\|\||&&|[;|&\n]/)
    .map((s) => s.trim().replace(/^[({!\s]+/, '').replace(/^(?:(?:then|do|else|exec|time|sudo|command|nohup)\s+|\w+=\S*\s+)+/, '').trim())
    .filter(Boolean)
}

const SCHED_NPM = /^npm(?:\s+--?[\w-]+(?:=\S+|\s+(?!run\b)[^\s-]\S*)?)*\s+run(?:-script)?\s+(scan|momentum|weekly|scorecard|bot|dashboard)(?![\w:-])/
const SCHED_NODE = /(^|[\s/\\])scripts[\\/](monitor|momentum-scan|trend-hold|weekly-analysis|scorecard|trend-journal|telegram-bot|news-watch|run-logged|seed-archive)\.mjs\b/
const DRY_OK = /scripts[\\/]trend-hold\.mjs\s+--dry\s*$/ // 아무것도 쓰지 않는 점검 실행
const SCHED_REASON = '스캔·모의매매·주간분석·스코어카드·추세 일지·봇·뉴스·대시보드는 작업 스케줄러만 실행한다(정시 로그·장부·텔레그램 폴링과 경합) — 읽기 전용 보고서(paper:report, daily-check, research/)를 쓸 것'
const WRITE_REASON = 'data/ 파일을 셸로 쓰거나 복사·이동·지우는 건 막혀 있다(장부·로그 수정 금지)'

const WRITE_CMD = /^(rm|rmdir|mv|tee|truncate|dd|ln|del|erase|rd|ri|Remove-Item|Move-Item|Rename-Item|Set-Content|Add-Content|Out-File|Clear-Content|New-Item)$/i
const COPY_CMD = /^(cp|copy|xcopy|robocopy|install|Copy-Item)$/i

// git 전역 옵션(-C 경로, -c k=v, --git-dir=… 등)을 건너뛴 서브커맨드와 인자
function gitArgs(s) {
  const tok = s.split(/\s+/)
  if (!/^git(\.exe)?$/i.test(tok[0])) return null
  let i = 1
  while (i < tok.length && tok[i].startsWith('-')) i += /^-[Cc]$/.test(tok[i]) ? 2 : 1
  return { sub: tok[i], args: tok.slice(i + 1) }
}

function checkGit(s) {
  const g = gitArgs(s)
  if (!g) return null
  const { sub, args } = g
  const pos = args.filter((a) => !a.startsWith('-'))
  const flag = (re) => args.some((a) => re.test(a))
  const anyData = args.some((a) => isDataArg(a) || isDataArg(a.split('=').pop()))
  const dot = pos.some((a) => a === '.' || a === ':/' || a === '*' || a === ':')
  if (sub === 'add' && (anyData || dot || flag(/^(-A|--all|-u|--update|--no-ignore-removal)$/) || flag(/^-[a-zA-Z]*[Au][a-zA-Z]*$/) || pos.some((a) => /(^|[\\/])backupData\.md$/i.test(a))))
    return 'git add로 data/·backupData.md·전체(-A/-u/.) 추가는 막혀 있다 — 바꾼 파일만 이름으로 add'
  if (sub === 'commit') {
    const valueOpt = /^(-m|-F|-C|-c|--author|--date|--fixup|--squash|--message|--file)$/
    const paths = args.filter((a, i) => !a.startsWith('-') && !valueOpt.test(args[i - 1] ?? ''))
    if (flag(/^--all$/) || flag(/^-[a-zA-Z]*a[a-zA-Z]*$/)) return 'git commit -a는 data/ 변경까지 커밋한다 — 파일을 이름으로 add한 뒤 commit'
    if (paths.some((a) => isDataArg(a) || a === '.' || /backupData\.md$/i.test(a))) return 'git commit에 data/·.·backupData.md 경로를 주면 그대로 커밋된다'
  }
  if (sub === 'stash' && (!args.length || /^(push|save)$/.test(args[0]) || args[0].startsWith('-')))
    return 'git stash는 작업 트리의 data/(살아 있는 장부·로그) 변경을 치운다'
  if (sub === 'reset' && flag(/^--(hard|merge|keep)$/)) return 'git reset --hard는 data/ 변경을 날린다'
  if (sub === 'clean') return 'git clean은 추적 안 되는 data/ 파일을 지운다'
  if (sub === 'checkout' && (anyData || dot || flag(/^(-f|--force)$/))) return 'git checkout으로 data/나 전체를 되돌리면 장부가 날아간다'
  if (sub === 'switch' && flag(/^(-f|--force|--discard-changes)$/)) return 'git switch --discard-changes는 data/ 변경을 날린다'
  if (sub === 'restore' && (anyData || dot)) {
    const stagedOnly = flag(/^(--staged|-S)$/) && !flag(/^(--worktree|-W)$/)
    if (!stagedOnly) return 'git restore로 data/나 전체를 되돌리면 장부가 날아간다(스테이징만 내리려면 --staged)'
  }
  return null
}

function checkSegment(s) {
  if (SCHED_NPM.test(s)) return SCHED_REASON
  if (/^node(\.exe)?\b/i.test(s) && !/\s--check\b/.test(s) && !DRY_OK.test(s) && SCHED_NODE.test(s)) return SCHED_REASON
  // 리다이렉트 대상(>, >>, 2>, &>) — => >= 같은 연산자는 제외
  for (const m of s.matchAll(/(?:^|[^=<>\-])\d?>>?\|?\s*(\S+)/g)) if (isDataArg(m[1])) return WRITE_REASON
  const tok = s.split(/\s+/)
  const head = tok[0]
  const argOk = (a) => isDataArg(a) || isDataArg(a.split(/[=:]/).pop())
  if (WRITE_CMD.test(head) && tok.slice(1).some(argOk)) return WRITE_REASON
  if (COPY_CMD.test(head)) {
    const di = tok.findIndex((a) => /^-Destination$/i.test(a))
    const dest = di > 0 ? tok[di + 1] : tok.filter((a, i) => i > 0 && !a.startsWith('-')).at(-1)
    if (dest && argOk(dest)) return WRITE_REASON
  }
  if (/^(sed|perl)$/.test(head) && tok.some((a) => /^-[a-zA-Z]*i/.test(a) || a === '--in-place') && tok.slice(1).some(argOk)) return WRITE_REASON
  return checkGit(s)
}

export function check({ tool_name, tool_input = {}, cwd } = {}) {
  if (FILE_TOOLS.has(tool_name)) {
    const raw = String(tool_input.file_path ?? tool_input.notebook_path ?? '')
    if (!raw) return { block: false }
    const p = resolve(cwd ?? ROOT, raw).replace(/\\/g, '/').toLowerCase()
    if (p.startsWith(ROOT + '/data/') || /\/upbit-dashboard\/data\//.test(p)) return { block: true, reason: 'data/ 파일은 스케줄러만 쓴다(장부·로그 수정 금지)' }
    return { block: false }
  }
  if (SHELL_TOOLS.has(tool_name)) {
    for (const s of segments(tool_input.command ?? '')) {
      const reason = checkSegment(s)
      if (reason) return { block: true, reason }
    }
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
