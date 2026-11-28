# 하락장 쉬기 필터 · 매수 알림 참고용 표시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 스코어카드 기록으로 "수축이면 쉬기" 필터의 절대 수익 효과를 사전 등록 기준으로 판정해 `paper:report`에 보이고, 매수 알림을 참고용으로 표시한다.

**Architecture:** 계산은 `lib/verdict.mjs`의 순수 함수 두 개(`regimeFilterRows`, `decideRegimeFilter`)다. 에피소드 `entryTs`를 스캔 아카이브 `timestamp`와 맞춰 시장 상태를 붙인다. 알림 문구는 `lib/signal-format.mjs`의 상수·헤더 함수로 빼서 테스트한다.

**Tech Stack:** Node ESM, Vitest.

**Spec:** docs/superpowers/specs/2026-11-28-regime-filter-design.md

## Global Constraints

- `PAPER` 상수, 장부, 스캐너 매매 로직은 바꾸지 않는다(`modelChanges` 1건 유지).
- `data/`는 커밋하지 않는다. 코드 파일만 명시적으로 stage한다.
- 판정 표본은 진입 시각 `2026-11-29T00:00:00Z` 이후다. 쉬는 조건은 `regime.label === '수축'`이다.
- 통과: `days ≥ VERDICT.MIN_DAYS(5)`, `t ≥ 2`, `mean ≥ 0.005`, 전반·후반 모두 > 0. 실패: `t ≤ −2`. 그 외는 판정 불가.
  - 11-28 리뷰 뒤 수정(스펙 §4): 일반·겹침 보정 t 모두, 들어간 진입일 ≥ 20, 들어간 건 > 0, 마감 2027-03-31 진입(`expired`). 아카이브는 `archiveRegimeLabels`로 줄 단위로 읽는다.
- 알림 문구: `ℹ️ 참고용 — 시장 대비 우위 없음 (11-28 판정)`. `/status`에는 `참고용`을 붙인다.

## Review Focus

- 같은 날 쉬는 에피소드와 들어간 에피소드가 섞여 있을 때: `D_d = −(쉬는 v 합)/(그날 전체 수)`여야 한다. 들어간 것만 평균하면 안 된다. Task 1 테스트로 고정한다.
- 아카이브에 없는 `entryTs`: 빼고 `unmatched`로 센다. 0으로 넣으면 결과가 희석된다. Task 1.
- 그날 에피소드 하나라도 `open`이면 그날 통째로 제외한다(`ruleRows`와 같은 이유). Task 1.
- 시장 상태가 없는 옛 스캔(06-17 이전, `regime` 없음): 연결 실패로 센다. Task 1.
- 리포트가 94MB 아카이브를 읽는다. `regime`이 있는 스캔의 `timestamp→label`만 Map으로 남긴다. Task 2에서 수동 실행으로 확인한다.

---

### Task 1: 필터 계산과 판정 (lib/verdict.mjs)

**Files:**
- Modify: `lib/verdict.mjs` (파일 끝에 추가)
- Test: `__tests__/verdict.test.mjs`

**Interfaces:**
- Produces:
  - `REGIME_FILTER = { FROM: '2026-11-29T00:00:00Z', PAST_FROM: '2026-06-17T00:00:00Z', REST_LABEL: '수축', T: 2, MIN_EFFECT: 0.005 }`
  - `regimeFilterRows(episodes, labelByTs: Map<string,string>, { from, to = null, cost }) → { rows: {day, v, abs, rest}[], unmatched, running }`
    - `abs = exit.ret − cost`
    - `v = rest ? −abs : 0`
  - `decideRegimeFilter(rows) → { verdict: 'pass'|'fail'|'inconclusive', reasons: string[], mean, t, days, n, halves: {first, second}, restMean, goMean }`
    - `restMean`과 `goMean`은 `clusteredT`로 낸 `abs` 평균이다(쉰 행 / 들어간 행).

- [ ] **Step 1: 실패하는 테스트 작성** — `describe('regimeFilterRows')`, `describe('decideRegimeFilter')`
  - `쉬는 날은 −abs, 들어간 날은 0`: 같은 날 두 에피소드(수축 ret −0.10, 확장 ret +0.04), cost 0.003.
    - 기대: rows 2개, v는 `0.103`과 `0`.
    - `clusteredT(rows).mean`은 `0.0515`(toBeCloseTo).
  - `아카이브에 없거나 from 이전은 제외`:
    - 연결 안 되는 entryTs 1건 → `unmatched 1`.
    - from 이전 1건 → 아무 데도 안 셈.
  - `open이 하나라도 있는 날은 통째로 제외, 저유동성 제외`: `running`이 그날 건수다.
  - `decideRegimeFilter`:
    - 5일 모두 v=+0.01(변동 조금) → `pass`.
    - 5일 모두 −0.01 → `fail`.
    - 4일 → `inconclusive`, reasons에 `표본 부족`.
    - t≥2인데 평균 0.004 → `inconclusive`.
    - 전반 음수 → `inconclusive`.
  - `restMean`·`goMean`이 abs 기준으로 나온다.
- [ ] **Step 2: 실행해 실패 확인** — `npx vitest run __tests__/verdict.test.mjs` → `regimeFilterRows is not a function`
- [ ] **Step 3: 구현**
  - 필터 순서와 `EXIT_DONE`, open-day 제외는 `ruleRows`와 같다.
  - 시장 기준선은 쓰지 않는다.
  - `halves`(같은 파일 내부 함수)를 재사용한다.
- [ ] **Step 4: 실행해 통과 확인** — 같은 명령 → PASS
- [ ] **Step 5: 커밋** — `feat(verdict): compute the pre-registered regime rest filter`

### Task 2: 리포트 줄 (scripts/research/paper-report.mjs)

**Files:**
- Modify: `scripts/research/paper-report.mjs` (판정 블록의 무작위 대조 줄 다음)

**Interfaces:**
- Consumes:
  - Task 1의 `REGIME_FILTER`, `regimeFilterRows`, `decideRegimeFilter`.
  - 기존 `power`, `readArchive`(`lib/archive.mjs`).
  - 같은 `cost`.

- [ ] **Step 1: 구현** — 출력은 두 블록이다.
  - `[사전 등록 필터 2026-11-29~ 수축이면 쉬기, 절대 수익]` 줄:
    - 쉬기 − 필터 없음 평균, t, 진입일, 전반/후반.
    - 쉰 건 평균 / 들어간 건 평균.
    - 검정력.
    - `▶` 판정 문구: 통과 `✅ 통과 — 새 장부·수축일 알림 억제 논의` / 실패 `⛔ 실패 — 필터 접기` / 불가 `⏸ 판정 불가 — 판정 가능 예상일까지 연장`.
    - 연결 실패·진행 중 건수.
  - `[참고: 06-17~11-28, 데이터를 본 뒤 — 판정에 안 씀]` 같은 형식 한 줄(판정 문구 없음).
- [ ] **Step 2: 수동 실행** — `npm run -s paper:report`
  - 두 블록이 나와야 한다. 판정 표본은 진입일 0일 → `⏸ 판정 불가`, `표본 부족`.
  - 참고 블록은 연결 실패가 수십 건 이하여야 한다.
- [ ] **Step 3: 커밋** — `feat(report): show the regime rest filter test`

### Task 3: 매수 알림 참고용 표시

**Files:**
- Modify: `lib/signal-format.mjs`, `scripts/monitor.mjs:352`(header 줄), `lib/bot-commands.mjs:80`
- Test: `__tests__/signal-format.test.mjs`, `__tests__/bot-commands.test.mjs`

**Interfaces:**
- Produces:
  - `BUY_REFERENCE_NOTE = 'ℹ️ 참고용 — 시장 대비 우위 없음 (11-28 판정)'`
  - `buyAlertHeader(datePart: string, timePart: string) → string`. 기존 header 두 줄 + 세 번째 줄로 note를 붙인다. 입력은 HTML escape한다.

- [ ] **Step 1: 실패하는 테스트**
  - `buyAlertHeader('11월 28일 (토)', '09:00')`가 `업비트 매수 신호`, 날짜, `BUY_REFERENCE_NOTE`를 포함하는지 확인한다. note는 날짜 줄 다음이어야 한다.
  - `formatStatus(...)`가 `상위 매수</b> (참고용)`을 포함하는지 확인한다.
- [ ] **Step 2: 실행해 실패 확인** — `npx vitest run __tests__/signal-format.test.mjs __tests__/bot-commands.test.mjs`
- [ ] **Step 3: 구현**
  - monitor의 `header` 생성을 `buyAlertHeader(datePart, timePart)`로 바꾼다.
  - formatStatus의 `<b>상위 매수</b>`를 `<b>상위 매수</b> (참고용)`으로 바꾼다.
- [ ] **Step 4: 통과 확인 + 전체 스위트** — `npx vitest run` → 전부 PASS
- [ ] **Step 5: 커밋 + README 한 줄** — README 판정 절에 판정 결과(11-28 실패)와 필터 사전 등록 링크를 적는다. `feat(alerts): mark rebound buy alerts as reference only`

### 마무리
- `upbit-reviewer` 독립 리뷰(BASE `06f7efb`..HEAD)를 받고, 지적을 검증해 고친다.
- push한다.
