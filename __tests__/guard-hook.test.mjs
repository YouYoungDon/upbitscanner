import { describe, it, expect } from 'vitest'
import { check } from '../.claude/hooks/guard.mjs'

const bash = (command) => check({ tool_name: 'Bash', tool_input: { command } })
const edit = (file_path, tool_name = 'Edit') => check({ tool_name, tool_input: { file_path } })

describe('guard hook — data/ 파일 수정 차단', () => {
  it('Edit·Write로 data/ 아래 파일은 막는다', () => {
    expect(edit('c:\\Users\\x\\upbit-dashboard\\data\\paper-trades.json').block).toBe(true)
    expect(edit('C:/Users/x/upbit-dashboard/data/scan-archive.jsonl', 'Write').block).toBe(true)
  })
  it('코드·문서는 통과', () => {
    expect(edit('c:\\Users\\x\\upbit-dashboard\\lib\\paper.mjs').block).toBe(false)
    expect(edit('c:\\Users\\x\\upbit-dashboard\\docs\\data-notes.md').block).toBe(false)
  })
  it('셸로 data/에 쓰거나 지우는 것도 막는다', () => {
    expect(bash('echo x > data/paper-trades.json').block).toBe(true)
    expect(bash('rm data/monitor-log.json').block).toBe(true)
    expect(bash("sed -i 's/a/b/' data/scorecard.json").block).toBe(true)
    expect(check({ tool_name: 'PowerShell', tool_input: { command: 'Set-Content data\\x.json "{}"' } }).block).toBe(true)
  })
  it('data/ 읽기는 통과', () => {
    expect(bash('tail -5 data/paper-trades-log.jsonl').block).toBe(false)
    expect(bash("grep -c open data/paper-trades-log.jsonl | head").block).toBe(false)
  })
})

describe('guard hook — 스케줄러 전용 스크립트 수동 실행 차단', () => {
  it('스캔·모의매매·주간분석·스코어카드 실행을 막는다', () => {
    for (const c of ['npm run scan', 'npm run momentum', 'npm run paper', 'npm run weekly', 'node scripts/monitor.mjs', 'node scripts/paper-trade.mjs --after-scan main', 'node "C:/w/scripts/momentum-scan.mjs"']) {
      expect(bash(c).block, c).toBe(true)
    }
  })
  it('명령 자리면 연결 명령 뒤에서도 막는다', () => {
    expect(bash('cd /c/w && npm run scan').block).toBe(true)
    expect(bash('true; node scripts/monitor.mjs').block).toBe(true)
  })
  it('문자열 안에 언급만 된 건 통과(커밋 메시지·파일 내용)', () => {
    expect(bash('git commit -m "docs: npm run scan 대신 스케줄러"').block).toBe(false)
    expect(bash("grep -n 'npm run weekly' README.md").block).toBe(false)
  })
  it('읽기 전용 보고서는 통과', () => {
    expect(bash('npm run paper:report').block).toBe(false)
    expect(bash('node scripts/research/paper-report.mjs').block).toBe(false)
    expect(bash('node scripts/daily-check.mjs').block).toBe(false)
    expect(bash('npx vitest run __tests__/paper.test.mjs').block).toBe(false)
    expect(bash('node --check scripts/paper-trade.mjs').block).toBe(false)
  })
})

describe('guard hook — git으로 data/·외부 자료가 커밋되거나 되돌려지는 것 차단', () => {
  it('data/·backupData.md·전체 추가·commit -a를 막는다', () => {
    for (const c of ['git add data/paper-trades.json', 'git add backupData.md', 'git add -A', 'git add .', 'git add --all', 'git commit -am "x"', 'git commit -a -m x']) {
      expect(bash(c).block, c).toBe(true)
    }
  })
  it('작업 트리의 data/ 변경을 날리는 명령을 막는다', () => {
    for (const c of ['git stash', 'git stash push', 'git reset --hard', 'git checkout -- data/monitor-log.json', 'git restore data', 'git restore .', 'git clean -fd', 'git checkout .']) {
      expect(bash(c).block, c).toBe(true)
    }
  })
  it('평소 커밋·조회는 통과', () => {
    for (const c of ['git add lib/paper.mjs scripts/paper-trade.mjs', 'git commit -m "fix: x"', 'git status --short', 'git diff --stat', 'git stash list', 'git log --oneline -3', 'git push -q origin master']) {
      expect(bash(c).block, c).toBe(false)
    }
  })
})
