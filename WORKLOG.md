# Newsdesk 작업 일지

## 날짜: 2026-02-20

> **후속 상태 (2026-02-21)**
> - 이 문서는 2026-02-20 시점의 기록이다. 아래 "미해결"의 Gateway 405 문제는 이후 `POST /v1/chat/completions` 호출로 바꾸면서 해결했다.
> - 2026-02-21 로컬 실행 결과 17건 중 13건이 LLM 요약, 4건이 규칙 기반 요약이었다. 응답에 `model_used`가 없어 요약 형식으로 구분한 수치이며, 당일 이후 수정분이 더 있어 현재 코드와 완전히 같은 버전의 결과는 아니다.
> - 확인된 한계: 17건 모두 단일 기사 요약이었고, 규칙 기반 요약 4건은 기사 내용과 맞지 않아 이후 제목과 본문 첫 문장만 쓰도록 바꿨다. 지속 운영한 기록은 없다.

---

## 프로젝트 개요
경제/주요뉴스 자동 수집-요약-검증-서빙 파이프라인 MVP

## 기술 스택
- **Runtime**: Node.js + TypeScript
- **Framework**: Fastify
- **Database**: PostgreSQL (로컬)
- **LLM**: OpenClaw Gateway API (로컬)
- **테스트**: Vitest (45개 전체 통과)

---

## 완료된 작업

### v2.0 마이그레이션 (CF Workers → 로컬)
- [x] PostgreSQL + Fastify 전환
- [x] Docker/인프라 파일 생성 (docker-compose.yml, Dockerfile)
- [x] E2E 테스트 재작성 (Fastify inject 기반)
- [x] README.md 한국어 작성
- [x] Cloudflare Tunnel 제거 (불필요)
- [x] OPENCLAW_API_KEY → OPENCLAW_GATEWAY_TOKEN 전환

### 버그 수정
- [x] PostgreSQL SCRAM 인증 에러 → `.env`에 `postgres:postgres@` 추가
- [x] UUID vs TEXT 타입 에러 → 모든 쿼리에 `::uuid` 캐스트 추가
- [x] JSONB `JSON.parse()` 에러 → `jsonbValue()` 헬퍼로 교체 (resource.ts, job.ts)
- [x] `summary_ids UUID[]` 컬럼 → `JSON.stringify()` 제거, 배열 직접 전달

### OpenClaw Gateway 연동
- [x] `llm-summarizer.ts` — REST `POST /v1/messages` 방식으로 변경
- [x] `.env` 설정 추가 (OPENCLAW_GATEWAY_URL, OPENCLAW_GATEWAY_TOKEN, OPENCLAW_SESSION_KEY)
- [x] 응답 파싱 다중 형식 지원 (`text`, `message.text`, `messages[-1].text`, OpenAI-compatible)
- [x] 토큰 없을 시 rule-based 자동 폴백

---

## 현재 상태

### 동작 확인됨
| 기능 | 상태 | 비고 |
|------|------|------|
| 뉴스 수집 (cron) | ✅ | 85개 기사 수집, 84개 DB 저장, 57개 이벤트 생성 |
| `POST /job/run` | ✅ | 20개 이벤트 처리, rule-based 폴백 동작 |
| `GET /resource/latest` | ✅ | confirmed 요약 2건 반환 |
| `GET /resource/event/:id` | ✅ | 이벤트 상세 조회 |
| 테스트 | ✅ | 45/45 통과 (628ms) |
| TypeScript | ✅ | 에러 없음 |

### 미해결 (내일 진행)
| 항목 | 설명 |
|------|------|
| **OpenClaw Gateway 연결** | REST `POST /v1/messages`가 405 반환. WebSocket(`/v1/ws`) 방식으로 변경 필요할 수 있음 |
| **Gateway 포트 확인** | 18789, 18790 모두 테스트 — 18790에서 405, 18789에서도 405. 현재 둘 다 꺼져 있음 |
| **LLM 요약 품질** | Gateway 연결되면 rule-based 대신 LLM 요약 활성화 → confidence 향상 기대 |

---

## 주요 설정

### .env
```
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres
OPENCLAW_GATEWAY_URL=http://localhost:18790
OPENCLAW_GATEWAY_TOKEN=<your-gateway-token>
OPENCLAW_SESSION_KEY=newsdesk-summarizer
NODE_ENV=development
PORT=3000
LOG_LEVEL=info
```

### 핵심 파일 경로
- `src/summarizer/llm-summarizer.ts` — OpenClaw Gateway 호출 로직
- `src/shared/config.ts` — 환경변수 설정
- `src/api/routes/job.ts` — `/job/run` 엔드포인트 (macro_brief)
- `src/api/routes/resource.ts` — `/resource/latest`, `/resource/event/:id`
- `src/db/queries.ts` — DB 쿼리 클래스들

---

## 내일 할 일

1. **OpenClaw Gateway 통신 방식 확인**
   - Gateway 켜고 `POST /v1/messages` 재테스트
   - 안 되면 WebSocket(`/v1/ws`)으로 전환 (`ws` 패키지 추가)

2. **LLM 요약 E2E 테스트**
   - Gateway 연결 성공 후 `/job/run` 실행 → `model_used: "openclaw_gpt4o"` 확인
   - confidence 점수 개선 확인

3. **(선택) 추가 개선**
   - 복수 소스 기사 이벤트 클러스터링 개선
   - ACP 등록 (app.virtuals.io)

---

## 실행 명령 참고

```bash
# DB 마이그레이션
npx tsx scripts/setup-db.ts

# 뉴스 수집
npx tsx src/cron/scheduler.ts

# 서버 시작
npx tsx src/api/server.ts

# 요약 실행
curl -X POST http://localhost:3000/job/run -H "Content-Type: application/json" -d '{"job_type": "macro_brief"}'

# 결과 확인
curl http://localhost:3000/resource/latest

# 테스트
npx vitest run
```
