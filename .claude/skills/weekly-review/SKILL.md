---
name: weekly-review
description: 업비트 스캐너 주간 상세 분석 — 일요일 22:00 주간 분석·가중치 재학습이 정상으로 돌았는지, 지난주 대비 시장·필터·판정·장부 변화, 신호별 적중률, 관찰 중인 가설을 한 번에 본다. "주간 상세분석", "이번 주 어땠어", "재학습 잘 됐어?" 같은 요청에 쓴다.
allowed-tools: Bash(node scripts/research/market/market-status.mjs*) Bash(node scripts/research/paper-report.mjs*) Bash(node scripts/research/trend-report.mjs*) Bash(node scripts/daily-check.mjs*)
---

# 주간 상세 분석

전부 읽기 전용이다.

1. **재학습 확인**
   - `data/weekly-analysis.json`의 `weeks.at(-1)`: `timestamp`가 직전 일요일 22:00 실행이고 `learned.skipped === false`인지(재학습 정상). `learned.records`가 지난주보다 늘었는지
   - `learnedUntil`(meta·learned 둘 다)은 **판정이 끝난 마지막 픽 시각**이라 실행 시각보다 약 2일 이르다(예: 12-20 실행 → 12-18T21Z). 일요일 22:00과 다르다고 이상으로 보지 않는다 — 지난주 값보다 앞으로 갔는지만 본다
   - `data/weekly-analysis.json`의 `weeks` 마지막 항목 timestamp가 이번 주인지, `sideStats`(매수/매도 건수·적중률), `signalStats` 상위 몇 개
   - 가중치 값 범위(`data/signal-weights.json`) — 지난주와 크게 튀었으면 짚는다
   - 스케줄러 결과: `node scripts/daily-check.mjs 168`의 UpbitWeekly_Sun 줄
2. **시장·실험**: market-status 스킬과 같은 세 스크립트(`market-status.mjs`, `paper-report.mjs` → 판정 부분만, `trend-report.mjs`).
3. **지난주와 비교**: 대화에 지난 주간 보고가 있으면 그 숫자 → 지금 숫자. 없으면 paper-report의 전반/후반과 7일 전 EMA 간격으로 방향만.

## 보고 형식

- 첫 줄: 한 문장 결론(재학습 정상 여부 + 이번 주 핵심 변화 하나)
- 재학습 · 시장 · 필터(쉰 건수/차이/t, 들어간 진입일 n/20) · 판정(메인 t, 점수 가설 t) · 추세 보유 장부(수익·낙폭·매매) · 바닥 다지기 관찰(새 종목)
- **관찰 가설**: 기록된 가설(예: 회복장에서 시장 심리 비율이 떨어져 수축이 길어질 수 있음 — 12-20)에 이번 주 데이터가 힘을 싣는지, 약하게 하는지. **기준은 바꾸지 않는다**.
- 다음 주 볼 것 2~3개

## 하지 말 것

- 가중치·필터·추세 보유 규칙을 고치자고 하지 않는다(실험 고정). 이상하면 원인만 짚고, 제안은 사용자 승인 후.
- data/ 수정, 수동 주간분석 실행(훅이 막는다).
