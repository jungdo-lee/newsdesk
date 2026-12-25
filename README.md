# Newsdesk — OpenClaw + ACP 경제 뉴스 요약 서비스

## English Summary

Newsdesk is a local-first MVP that collects economic news, groups articles into events, summarizes them, and serves only the summaries that pass quality checks.

- **Pipeline:** collect (RSS/API) -> normalize -> deduplicate -> cluster -> summarize -> validate -> PostgreSQL -> Fastify API
- **Summarization:** an LLM behind an OpenAI-compatible gateway, with a rule-based fallback when the call fails
- **Quality gate:** citation coverage, number and date checks against the source articles, and a confidence score. Only `confirmed` summaries are served.
- **Stack:** TypeScript, Fastify, PostgreSQL, Zod, Vitest (56 tests)

**Known limitations**

- The citation check verifies that each sentence has a marker, not that the cited article supports the claim.
- If the LLM returns no citations, they are added by word overlap. Those summaries stay in `draft` and are not served.
- The rule-based fallback only returns article titles or lead sentences.
- This is an MVP that was run locally. It has not been operated as a production service.

---

경제/주요 뉴스를 자동으로 수집, 요약, 검증, 서빙하는 파이프라인 MVP.
PostgreSQL + Fastify 기반 로컬 퍼스트 아키텍처로 구축되었습니다.

---

## 목차

1. [프로젝트 개요](#프로젝트-개요)
2. [아키텍처](#아키텍처)
3. [핵심 설계 원칙](#핵심-설계-원칙)
4. [데이터 파이프라인](#데이터-파이프라인)
5. [데이터베이스 스키마](#데이터베이스-스키마)
6. [API 엔드포인트](#api-엔드포인트)
7. [디렉토리 구조](#디렉토리-구조)
8. [설치 및 실행](#설치-및-실행)
9. [Docker Compose](#docker-compose)
10. [스크립트 명령어](#스크립트-명령어)
11. [환경 변수](#환경-변수)
12. [기술 스택](#기술-스택)
13. [라이선스](#라이선스)

---

## 프로젝트 개요

Newsdesk는 경제 및 주요 뉴스를 자동으로 처리하는 로컬 퍼스트 파이프라인입니다.

- 다양한 RSS/API 소스에서 뉴스를 주기적으로 수집
- 중복 제거, 클러스터링 후 LLM(GPT-4o)으로 요약 생성
- 모든 요약 문장에 출처(citation) 검증을 강제하여 신뢰도를 보장
- 검증된 요약만 공개 API를 통해 ACP 플랫폼으로 서빙

---

## 아키텍처

| 구성 요소 | 기술 | 역할 |
|-----------|------|------|
| Runtime | Fastify (localhost:3000) | 로컬 API 서버 |
| Database | PostgreSQL 16 | 뉴스/요약 영구 저장 |
| LLM | OpenClaw API (GPT-4o) | 뉴스 요약 생성 |
| Scheduling | 로컬 cron | 수집 주기 관리 (일반 60분 / 긴급 30분) |
| Logging | pino | 구조화 JSON 로깅 |
| Testing | Vitest | 단위/통합 테스트 |

---

## 핵심 설계 원칙

1. **로컬 퍼스트** — 모든 연산과 저장이 로컬에서 이루어집니다. 외부 의존성을 최소화하여 장애 영향 범위를 줄입니다.
2. **근거 기반** — 모든 요약 문장에 citation이 필수입니다. 출처가 없는 요약은 게시가 금지됩니다.
3. **최신성 우선** — 뉴스 수집부터 공개 노출까지 30분 이내를 목표로 합니다.
4. **장애 허용** — LLM API 호출 실패 시 규칙 기반 fallback으로 요약을 생성합니다.

---

## 데이터 파이프라인

```
Cron → Collect → Normalize → Deduplicate → Cluster → Summarize → Validate → PostgreSQL
                                                                                    |
                                                                    Fastify API <- confirmed만 공개
```

각 단계 설명:

| 단계 | 설명 |
|------|------|
| **Collect** | RSS/API 소스에서 원문 기사 수집 |
| **Normalize** | 기사 데이터 표준화 (날짜, 인코딩, 필드 정규화) |
| **Deduplicate** | 컨텐츠 해시 기반 중복 기사 제거 |
| **Cluster** | 유사 기사를 이벤트 단위로 클러스터링 |
| **
** | LLM(OpenClaw) 또는 규칙 기반으로 요약 생성 |
| **Validate** | citation 검증, 신뢰도 점수 계산, 품질 게이트 통과 여부 확인 |
| **Serve** | `confirmed` 상태 요약만 Fastify를 통해 공개 API로 서빙 |

---

## 데이터베이스 스키마

### 주요 테이블

| 테이블 | 설명 |
|--------|------|
| `articles` | 수집된 원문 기사 |
| `events` | 클러스터링된 이벤트 단위 |
| `event_articles` | 이벤트-기사 연결 관계 |
| `summaries` | 생성된 요약 (draft / confirmed) |
| `job_runs` | 파이프라인 실행 이력 |

### 신뢰도(Confidence) 산출 공식

```
confidence = 0.50 (base)
           + 0.15 (multi_source: 복수 출처 확인 시)
           + 0.15 (citation: 문장별 출처 연결 시)
           + 0.10 (key_figures: 주요 수치 포함 시)
           + 0.10 (official_source: 공식 기관 출처 시)
           - 0.15 (rule_based: 규칙 기반 요약 시)
           - 0.05 (single_source: 단일 출처 시)
```

LLM이 출처를 달지 않아 자동으로 삽입한 요약(`hybrid`)은 점수와 관계없이 `draft`로 남습니다.

최대값: **1.00** — `confirmed` 공개 임계값은 별도 설정 가능.

---

## API 엔드포인트

### 공개 API

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/resource/latest?topic=macro&limit=10` | 최신 공개 요약 목록 조회 |
| GET | `/resource/event/:eventId` | 특정 이벤트 상세 및 요약 조회 |
| POST | `/job/run` | 파이프라인 수동 실행 |

### 관리자 API (localhost 전용)

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/admin/health` | 서비스 헬스 체크 |
| GET | `/admin/metrics` | 파이프라인 메트릭 조회 |
| POST | `/admin/force-run` | 파이프라인 강제 실행 |

### 헬스 체크

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/health` | 기본 헬스 체크 |

---

## 디렉토리 구조

```
src/
├── api/            # Fastify 서버 및 라우트 정의
├── collector/      # RSS/API 뉴스 수집기
├── cron/           # 크론 스케줄러
├── db/             # PostgreSQL 연결 풀, 쿼리, 마이그레이션
├── processor/      # 정규화, 중복 제거, 엔티티 추출, 클러스터링
├── quality/        # Citation 검사기, 팩트 검증기, 신뢰도 채점기
├── shared/         # 타입 정의, 설정, 로거
└── summarizer/     # 규칙 기반 요약, LLM 요약, citation 삽입기
```

---

## 설치 및 실행

### 사전 요구사항

- Node.js 20+
- pnpm 9+
- Docker & Docker Compose
- PostgreSQL 16 (Docker로 실행 권장)

### 단계별 설치

```bash
# 1. 의존성 설치
pnpm install

# 2. 환경 변수 설정
cp .env.example .env
# .env 파일을 열어 필수 값 입력 (아래 환경 변수 표 참고)

# 3. PostgreSQL 시작 (Docker)
docker compose up -d postgres

# 4. DB 마이그레이션 실행
pnpm db:migrate

# 5. 개발 서버 시작
pnpm dev

# 6. 테스트 실행
pnpm test
```

---

## Docker Compose

전체 스택(앱 + PostgreSQL)을 한 번에 실행합니다.

```bash
# 전체 스택 실행 (백그라운드)
docker compose up -d

# 앱 로그 실시간 확인
docker compose logs -f app

# 특정 서비스만 재시작
docker compose restart app

# 스택 종료
docker compose down
```

---

## 스크립트 명령어

| 명령어 | 설명 |
|--------|------|
| `pnpm dev` | 개발 서버 실행 (tsx watch 모드) |
| `pnpm start` | 프로덕션 서버 실행 |
| `pnpm test` | 전체 테스트 실행 |
| `pnpm typecheck` | TypeScript 타입 검사 |
| `pnpm build` | 프로덕션 빌드 |
| `pnpm db:migrate` | DB 마이그레이션 적용 |
| `pnpm cron` | 크론 스케줄러 단독 실행 |

---

## 환경 변수

`.env.example`을 복사하여 `.env`를 생성한 후 아래 항목을 설정합니다.

| 변수명 | 설명 | 기본값 |
|--------|------|--------|
| `DATABASE_URL` | PostgreSQL 연결 문자열 | `postgresql://openclaw:password@localhost:5432/openclaw_news` |
| `OPENCLAW_API_KEY` | OpenClaw API 키 (LLM 요약용, 없으면 규칙 기반 fallback) | _(선택)_ |
| `FRED_API_KEY` | FRED API 키 (없으면 FRED 수집을 건너뜀) | _(선택)_ |
| `NODE_ENV` | 실행 환경 (`development` / `production`) | `development` |
| `PORT` | 서버 포트 | `3000` |
| `LOG_LEVEL` | 로그 레벨 (`trace` / `debug` / `info` / `warn` / `error`) | `info` |

> `OPENCLAW_API_KEY` 미설정 시 LLM 요약 대신 규칙 기반 fallback이 사용됩니다.

---

## 기술 스택

| 분류 | 기술 | 선택 이유 |
|------|------|-----------|
| Runtime | Node.js + TypeScript | 타입 안정성 및 생태계 |
| API 서버 | Fastify | 고성능 처리, 플러그인 패턴 |
| 데이터베이스 | PostgreSQL 16 | JSONB, GIN 인덱스, 동시성 지원 |
| XML 파싱 | fast-xml-parser | Zero deps, 경량 |
| 스키마 검증 | Zod | TypeScript-first 런타임 검증 |
| 로깅 | pino | 구조화 JSON 로깅, 고성능 |
| 테스트 | Vitest | 빠른 실행, ESM 지원 |
| LLM | OpenClaw (GPT-4o) | ACP 플랫폼 통합 최적화 |

---

## 라이선스

ISC
