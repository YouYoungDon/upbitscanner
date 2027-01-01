import { describe, it, expect } from 'vitest'
import { resolve } from 'node:path'
import { check, stripShell } from '../.claude/hooks/guard.mjs'

const bash = (command) => check({ tool_name: 'Bash', tool_input: { command } })
const ps = (command) => check({ tool_name: 'PowerShell', tool_input: { command } })
const edit = (file_path, tool_name = 'Edit', cwd) => check({ tool_name, tool_input: { file_path }, cwd })
const blocks = (cmds, run = bash) => { for (const c of cmds) expect(run(c).block, c).toBe(true) }
const passes = (cmds, run = bash) => { for (const c of cmds) expect(run(c).block, c).toBe(false) }
const REPO = resolve(import.meta.dirname, '..')

describe('guard hook — data/ 파일 수정 차단', () => {
  it('Edit·Write로 data/ 아래 파일은 막는다', () => {
    expect(edit('c:\\Users\\x\\upbit-dashboard\\data\\paper-trades.json').block).toBe(true)
    expect(edit('C:/Users/x/upbit-dashboard/data/scan-archive.jsonl', 'Write').block).toBe(true)
  })
  it('대소문자·../ 우회와 상대 경로도 막는다', () => {
    expect(edit('C:\\Users\\x\\Upbit-Dashboard\\Data\\paper-trades.json').block).toBe(true)
    expect(edit(REPO + '\\lib\\..\\data\\paper-trades.json').block).toBe(true)
    expect(edit('data/paper-trades.json', 'Write', REPO).block).toBe(true)
  })
  it('코드·문서는 통과', () => {
    expect(edit('c:\\Users\\x\\upbit-dashboard\\lib\\paper.mjs').block).toBe(false)
    expect(edit('c:\\Users\\x\\upbit-dashboard\\docs\\data-notes.md').block).toBe(false)
    expect(edit('C:\\Users\\x\\other-project\\data\\cache.json').block).toBe(false)
  })
  it('셸로 data/에 쓰거나 복사·이동·지우는 것을 막는다', () => {
    blocks(['echo x > data/paper-trades.json', 'echo x >>data/monitor-log.json', 'node x.mjs 2> data/err.log', 'rm data/monitor-log.json',
      'rm -rf data', "sed -i 's/a/b/' data/scorecard.json", 'cp /tmp/x.json data/paper-trades.json', 'mv x data/', 'cat x | tee data/y.json'])
    blocks(['Set-Content data\\x.json "{}"', 'Copy-Item C:\\tmp\\x.json data\\paper-trades.json', 'del data\\x.json',
      'Remove-Item -Path data\\x.json', 'Copy-Item x -Destination data\\y.json', '"{}" | Out-File data\\x.json'], ps)
  })
  it('data/ 읽기·data/에서 복사해 오기는 통과', () => {
    passes(['tail -5 data/paper-trades-log.jsonl', 'grep -c open data/paper-trades-log.jsonl | head', 'cp data/paper-trades.json /tmp/x.json',
      'node x.mjs 2>&1 | tail -3', 'ls data/ > /tmp/list.txt'])
  })
  it('따옴표·heredoc 속 =>·>·rm 언급은 통과(오탐 방지)', () => {
    passes([
      `node -e "const r = (f) => JSON.parse(require('fs').readFileSync('data/' + f))"`,
      `jq '.[] | select(.net > 0)' data/x.json`,
      `awk '$3 > 0' data/paper-trades-log.jsonl`,
      `grep -rn 'rm -rf' lib data/`,
      "cat > /tmp/t.mjs <<'EOF'\nconst x = readFileSync('data/a.json')\nrm data/x\necho > data/y\nEOF\nnode /tmp/t.mjs",
    ])
  })
})

describe('guard hook — 스케줄러·데몬 스크립트 수동 실행 차단', () => {
  it('스캔·모의매매·주간분석·스코어카드·추세 일지·봇·뉴스를 막는다', () => {
    blocks(['npm run scan', 'npm run momentum', 'npm run weekly', 'npm run bot', 'npm run dashboard', 'npm --prefix . run scan',
      'node scripts/monitor.mjs', 'node scripts/trend-hold.mjs', 'node scripts/trend-hold.mjs --dry; node scripts/trend-hold.mjs', 'node scripts/monitor.mjs --dry', 'node "C:/w/scripts/momentum-scan.mjs"',
      'node scripts/trend-journal.mjs', 'node scripts/telegram-bot.mjs', 'node scripts/news-watch.mjs', 'node -r x scripts/monitor.mjs',
      'node scripts/run-logged.mjs UpbitMonitor scripts/monitor.mjs'])
  })
  it('명령 자리면 연결 명령 뒤에서도 막는다', () => {
    blocks(['cd /c/w && npm run scan', 'true; node scripts/monitor.mjs', '(npm run scan)', 'X=1 node scripts/monitor.mjs'])
  })
  it('문자열 안에 언급만 된 건 통과(커밋 메시지·검색어·heredoc)', () => {
    passes(['git commit -m "docs: npm run scan 대신 스케줄러"', "grep -n 'npm run weekly' README.md",
      'git commit -m "fix: (npm run scan 경합)"', "cat > /tmp/m.txt <<'EOF'\nnpm run scan\nEOF"])
  })
  it('읽기 전용 보고서는 통과', () => {
    passes(['npm run paper:report', 'node scripts/research/paper-report.mjs', 'node scripts/daily-check.mjs',
      'npx vitest run __tests__/paper.test.mjs', 'node --check scripts/trend-hold.mjs', 'node scripts/trend-hold.mjs --dry', 'npm run trend:report', 'npm test'])
  })
})

describe('guard hook — git으로 data/·외부 자료가 커밋되거나 되돌려지는 것 차단', () => {
  it('data/·backupData.md·전체 추가·commit -a·경로 커밋을 막는다', () => {
    blocks(['git add data/paper-trades.json', 'git add data', 'git add lib/x.mjs data', 'git add backupData.md', 'git add -A', 'git add .',
      'git add --all', 'git add -u', 'git add --update', 'git commit -am "x"', 'git commit -a -m x', 'git commit -m x data/paper-trades.json',
      'git commit -m x .', 'git -C /c/w add -A', 'git -C "C:/w" commit -am x'])
  })
  it('작업 트리의 data/ 변경을 날리는 명령을 막는다', () => {
    blocks(['git stash', 'git stash push', 'git stash && git pull', 'git stash; git pull', 'git reset --hard', 'git -C /c/w reset --hard HEAD',
      'git checkout -- data/monitor-log.json', 'git restore data', 'git restore .', 'git clean -fd', 'git checkout .', 'git checkout -f master',
      'git switch --discard-changes master', 'git -C /c/w stash'])
  })
  it('평소 커밋·조회·스테이징 내리기는 통과', () => {
    passes(['git add lib/paper.mjs scripts/paper-trade.mjs', 'git commit -m "fix: x"', 'git commit -m "fix -a flag 처리"',
      'git commit -m "docs: git reset --hard 위험"', 'git status --short', 'git diff --stat', 'git stash list', 'git log --oneline -3',
      'git push -q origin master', 'git restore --staged data/paper-trades.json', 'git -C /c/w log -1', 'git diff data/paper-trades.json'])
  })
})

describe('stripShell', () => {
  it('공백 없는 따옴표 경로는 남기고 문장은 지운다', () => {
    expect(stripShell('echo "hi there" > "data/x.json"')).toBe("echo '' > data/x.json")
  })
})
