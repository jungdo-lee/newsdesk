# OpenClaw + ACP 경제/주요뉴스 요약 MVP — 작업 계획서

> **문서 버전**: v2.0 | **작성일**: 2026-02-20 | **기반 문서**: ACP 뉴스 요약 MVP PRD v1.0
> **v2.0 변경사항**: 전면 로컬 인프라 전환 (CF Workers/D1 → PostgreSQL + Fastify + CF Tunnel)

---

## 1. 아키텍처 개요

### 1.1 설계 철학: 로컬 퍼스트

v1에서는 Cloudflare Workers + D1(SQLite) 기반으로 설계했으나, 다음 이유로 **전면 로컬 인프라**로 전환한다.

| 기존 (v1) | 변경 (v2) | 전환 이유 |
|-----------|-----------|----------|
| CF Workers (API) | Fastify (로컬) | 무료 한도(100K req/day) 제약 제거 |
| CF D1 (SQLite) | PostgreSQL (로컬) | 동시성/JSON 지원/쿼리 성능 우위, 용량 무제한 |
| GitHub Actions (cron) | OpenClaw cron (로컬) | 외부 의존 제거, 정밀 스케줄링 |
| 한도 관리 로직 필요 | 불필요 | 자원 제약 자체가 없음 |
| 네트워크 지연 | 로컬 직접 접근 | 수집→저장 지연 최소화 |

**유일한 외부 의존**: ACP(app.virtuals.io)가 Public API를 호출해야 하므로 **Cloudflare Tunnel**(무료)로 로컬 서버를 외부에 노출한다.

### 1.2 시스템 구성도

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        External Sources (10~20개)                       │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐                  │
│  │ 공식기관 API  │  │  RSS/Atom    │  │ Public APIs  │                  │
│  │ Fed,ECB,BLS  │  │ Reuters,AP   │  │ FRED,NewsAPI │                  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘                  │
└─────────┼──────────────────┼──────────────────┼────────────────────────┘
          │                  │                  │
          ▼                  ▼                  ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                         LOCAL SERVER                                    │
│                                                                         │
│  ┌─────────────────────────────────────────────────────────────────┐   │
│  │ OpenClaw Orchestration Pipeline                                  │   │
│  │                                                                   │   │
│  │  ⏰ Cron Scheduler (normal */30 | urgent */10)                   │   │
│  │       │                                                           │   │
│  │       ▼                                                           │   │
│  │  ① Collector ──▶ ② Processor ──▶ ③ Summarizer ──▶ ④ Quality Gate│   │
│  │  ┌───────────┐  ┌────────────┐  ┌─────────────┐  ┌────────────┐│   │
│  │  │Source Reg. │  │Normalizer  │  │Rule Template│  │Citation Chk││   │
│  │  │Cond.Fetch │  │Deduplicator│  │LLM PostProc │  │Fact Valid. ││   │
│  │  │           │  │Clusterer   │  │Citation Inj. │  │Confidence  ││   │
│  │  └───────────┘  └────────────┘  └─────────────┘  └─────┬──────┘│   │
│  └──────────────────────────────────────────────────────────┼───────┘   │
│                                                             │           │
│                                              ┌──────────────┘           │
│                                              ▼                          │
│  ┌───────────────────────────────────────────────────────────────────┐ │
│  │ PostgreSQL                                                         │ │
│  │  ┌──────────┐ ┌────────┐ ┌──────────────┐ ┌─────────┐ ┌────────┐│ │
│  │  │ articles │ │ events │ │event_articles │ │summaries│ │job_runs││ │
│  │  └──────────┘ └────────┘ └──────────────┘ └─────────┘ └────────┘│ │
│  └───────────────────────────────────────────────────────────────────┘ │
│                                              ▲                          │
│  ┌───────────────────────────────────────────┼───────────────────────┐ │
│  │ Fastify API Server (localhost:3000)        │                       │ │
│  │  ┌──────────────────────────┐  ┌──────────┴──────────────┐       │ │
│  │  │ Public API               │  │ Admin API               │       │ │
│  │  │ GET  /resource/latest    │  │ GET  /admin/metrics     │       │ │
│  │  │ GET  /resource/event/:id │  │ POST /admin/force-run   │       │ │
│  │  │ POST /job/run            │  │ GET  /admin/health      │       │ │
│  │  └──────────────────────────┘  └─────────────────────────┘       │ │
│  └───────────────────────────────────────────────────────────────────┘ │
│                             │                                          │
└─────────────────────────────┼──────────────────────────────────────────┘
                              │
                    ┌─────────┴──────────┐
                    │ Cloudflare Tunnel   │
                    │ (무료, HTTPS 자동)  │
                    └─────────┬──────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    ACP Platform (app.virtuals.io)                        │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐      │
│  │ Job: MacroBrief  │  │ Resource: Events │  │ Consumer Agents  │      │
│  └──────────────────┘  └──────────────────┘  └──────────────────┘      │
└─────────────────────────────────────────────────────────────────────────┘
```

### 1.3 핵심 설계 원칙

| 원칙 | 적용 |
|------|------|
| **로컬 퍼스트** | 모든 연산/저장이 로컬, 외부 의존 최소화 |
| **자원 제약 없음** | 로컬 PostgreSQL/API로 무료 한도 걱정 제거 |
| **최신성 우선** | 수집→노출 30분 이내, 긴급 토픽 10분 |
| **근거 기반** | 모든 요약 문장에 citation 필수, 없으면 게시 금지 |
| **장애 허용** | LLM 실패 시 규칙 기반 fallback, idempotent upsert |
| **관측 가능** | 수집률/검증실패율/오류율 로컬 메트릭 수집 |

### 1.4 데이터 흐름 요약

```
OpenClaw Cron ──▶ Collect ──▶ Normalize ──▶ Deduplicate ──▶ Cluster
                    │                                          │
                    └── ETag/304 최적화                        ▼
                                                          Summarize ──▶ Validate ──▶ PostgreSQL
                                                                                        │
                                            ACP ◀── CF Tunnel ◀── Fastify ◀── confirmed만 공개
```

### 1.5 v1 대비 제거된 복잡도

| 제거 항목 | 이유 |
|-----------|------|
| CF Workers 배포/설정 (wrangler.toml) | 로컬 Fastify로 대체 |
| D1 바인딩/마이그레이션 | PostgreSQL 표준 마이그레이션 |
| Internal API 레이어 | OpenClaw → PostgreSQL 직접 접근 |
| Rate Limiter / Budget Monitor | 로컬이라 자원 제한 없음 |
| 동적 주기 완화 로직 | 불필요 |
| GitHub Actions 워크플로우 | OpenClaw cron으로 완전 대체 |

---

## 2. 상세 데이터 모델 (PostgreSQL)

### 2.1 articles

```sql
CREATE TABLE articles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     VARCHAR(64) NOT NULL,
  external_id   VARCHAR(256),
  content_hash  VARCHAR(64) NOT NULL UNIQUE,   -- SHA-256
  title         TEXT NOT NULL,
  body          TEXT,
  url           TEXT NOT NULL,
  published_at  TIMESTAMPTZ NOT NULL,
  collected_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  topic         VARCHAR(32),                    -- 'macro' | 'market' | 'policy' | 'earnings'
  language      VARCHAR(8) DEFAULT 'en',
  etag          VARCHAR(256),
  last_modified VARCHAR(256),
  expires_at    TIMESTAMPTZ,                    -- TTL 30일

  UNIQUE(source_id, external_id)
);

CREATE INDEX idx_articles_topic_published ON articles(topic, published_at DESC);
CREATE INDEX idx_articles_collected ON articles(collected_at DESC);
CREATE INDEX idx_articles_hash ON articles(content_hash);
CREATE INDEX idx_articles_expires ON articles(expires_at) WHERE expires_at IS NOT NULL;
```

### 2.2 events

```sql
CREATE TABLE events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  topic         VARCHAR(32) NOT NULL,
  entity_tags   JSONB DEFAULT '[]',             -- ["Fed","Jerome Powell","rate"]
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,
  article_count INTEGER DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ
);

CREATE INDEX idx_events_topic_window ON events(topic, window_end DESC);
CREATE INDEX idx_events_entity_tags ON events USING GIN(entity_tags);
CREATE INDEX idx_events_expires ON events(expires_at) WHERE expires_at IS NOT NULL;
```

### 2.3 event_articles

```sql
CREATE TABLE event_articles (
  event_id    UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  article_id  UUID NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  relevance   REAL DEFAULT 1.0,
  PRIMARY KEY (event_id, article_id)
);

CREATE INDEX idx_event_articles_article ON event_articles(article_id);
```

### 2.4 summaries

```sql
CREATE TABLE summaries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL DEFAULT 1,
  content       TEXT NOT NULL,
  citations     JSONB NOT NULL,                 -- [{sentence_idx, source_url, source_title}]
  key_figures   JSONB,                          -- [{label, value, unit, source_url}]
  confidence    REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  status        VARCHAR(16) NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'confirmed', 'retracted')),
  model_used    VARCHAR(64),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ,

  UNIQUE(event_id, version)
);

CREATE INDEX idx_summaries_status ON summaries(status, created_at DESC);
CREATE INDEX idx_summaries_event ON summaries(event_id, version DESC);
CREATE INDEX idx_summaries_citations ON summaries USING GIN(citations);
```

### 2.5 job_runs

```sql
CREATE TABLE job_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type      VARCHAR(64) NOT NULL,
  triggered_by  VARCHAR(32),                    -- 'cron' | 'manual' | 'acp_agent'
  params        JSONB,
  status        VARCHAR(16) NOT NULL DEFAULT 'running'
                CHECK (status IN ('running', 'completed', 'failed')),
  result        JSONB,
  summary_ids   UUID[],                         -- PostgreSQL native array
  article_count INTEGER DEFAULT 0,
  event_count   INTEGER DEFAULT 0,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  error_message TEXT,
  duration_ms   INTEGER
);

CREATE INDEX idx_job_runs_type_started ON job_runs(job_type, started_at DESC);
CREATE INDEX idx_job_runs_status ON job_runs(status);
```

### 2.6 TTL 자동 정리 (pg_cron)

```sql
-- pg_cron 확장 활성화
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- 매일 03:00 UTC에 만료 데이터 삭제
SELECT cron.schedule('cleanup-expired', '0 3 * * *', $$
  DELETE FROM articles  WHERE expires_at < NOW();
  DELETE FROM events    WHERE expires_at < NOW();
  DELETE FROM summaries WHERE expires_at < NOW();
  DELETE FROM job_runs  WHERE started_at < NOW() - INTERVAL '30 days';
$$);
```

### 2.7 PostgreSQL 활용 이점 (vs D1/SQLite)

| 기능 | SQLite (D1) | PostgreSQL (로컬) |
|------|------------|-------------------|
| JSONB 네이티브 연산 | ❌ TEXT 저장만 | ✅ GIN 인덱스, 쿼리 내 JSON 필터 |
| 동시성 | 단일 writer | MVCC 다중 동시 접근 |
| Array 타입 | ❌ | ✅ UUID[] 등 네이티브 |
| pg_cron 스케줄 정리 | ❌ 외부 cron 필요 | ✅ DB 내장 |
| CHECK 제약 | 부분 지원 | ✅ 완전 지원 |
| 용량 제한 | 무료 500MB | 로컬 디스크 한도 |
| GIN 인덱스 (전문검색) | ❌ | ✅ entity_tags, citations 검색 |

---

## 3. 컴포넌트 상세 설계

### 3.1 Collector (수집기)

**Source Registry 구조:**

```json
{
  "sources": [
    {
      "id": "fred_api",
      "type": "rest_api",
      "url": "https://api.stlouisfed.org/fred/series/observations",
      "schedule": "normal",
      "priority": 1,
      "auth": "api_key",
      "topics": ["macro", "rates"],
      "rate_limit": { "requests_per_minute": 10 }
    },
    {
      "id": "reuters_rss",
      "type": "rss",
      "url": "https://www.reutersagency.com/feed/...",
      "schedule": "normal",
      "priority": 1,
      "topics": ["market", "macro"]
    }
  ]
}
```

**v1 대비 변경**: Rate Limiter가 외부 서비스 한도 관리용 → **소스별 rate limit**만 관리 (예: NewsAPI 100/day). 인프라 한도 관리 로직은 완전 제거.

### 3.2 Processor (처리기)

**이벤트 클러스터링 알고리즘:**

```
Input: 최근 수집된 새 기사들
Parameters:
  - TIME_WINDOW = 6시간
  - ENTITY_OVERLAP_THRESHOLD = 0.3 (Jaccard)
  - MIN_CLUSTER_SIZE = 2

Algorithm:
1. 각 기사에서 엔티티 추출 (정규식 기반 NER: 조직명, 인물명, 수치)
2. PostgreSQL에서 TIME_WINDOW 내 기존 이벤트 조회
   → JSONB entity_tags에 GIN 인덱스 활용
3. 새 기사와 기존 이벤트의 entity Jaccard 유사도 계산
4. threshold 이상이면 기존 이벤트에 추가, 아니면 새 이벤트 생성
5. article_count, window_end, updated_at 갱신
```

**PostgreSQL 활용**: `entity_tags JSONB`에 GIN 인덱스로 엔티티 검색이 D1 대비 훨씬 빠름.

### 3.3 Summarizer (요약기)

**Rule-based Template (기본 모드):**

```
Template: "{event_title} — {source_count}개 소스 기반"

For each article in event (최대 5개, 최신순):
  - "{article.title}. [{source_name}]({url})"

Key Figures (if present):
  - "{figure.label}: {figure.value}{figure.unit} [{source}]"
```

**LLM 후처리 (OpenClaw 모드):**

```
System Prompt:
  "당신은 경제 뉴스 요약 전문가입니다.
   다음 규칙을 반드시 따르세요:
   1. 모든 사실 문장 끝에 [출처번호]를 붙이세요
   2. 추측이나 의견을 포함하지 마세요
   3. 핵심 수치가 있으면 반드시 포함하세요
   4. 3~5문장으로 요약하세요"

User Prompt:
  "다음 기사들을 요약하세요:
   [1] {article_1_title}: {article_1_body} (출처: {url})
   [2] {article_2_title}: {article_2_body} (출처: {url})
   ..."
```

### 3.4 Quality Gate (검증기)

```
Validation Pipeline:
  ┌─────────────────┐
  │ Citation Check   │── 누락 시 → status=draft, reason="missing_citation"
  ├─────────────────┤
  │ Fact Validator   │── 숫자/날짜 불일치 → status=draft, reason="fact_mismatch"
  ├─────────────────┤
  │ Single Source    │── 단일 출처만 → confidence 최대 0.6, confirmed 금지
  │ Check           │
  ├─────────────────┤
  │ Confidence Score │── < 0.7 → status=draft
  │                  │── >= 0.7 → status=confirmed
  └─────────────────┘
```

**Confidence 산출 공식:**

```
base_confidence = 0.5
+ 0.15 * (source_count >= 2)
+ 0.15 * (citation_coverage == 1.0)
+ 0.10 * (has_key_figures)
+ 0.10 * (official_source_present)
= max 1.0
```

### 3.5 데이터 저장 (OpenClaw → PostgreSQL 직접)

v1에서는 OpenClaw → Internal API → D1 구조였으나, v2에서는 **OpenClaw가 PostgreSQL에 직접 접근**한다.

```typescript
// OpenClaw Pipeline 내부에서 직접 DB 접근
import { Pool } from 'pg';

const pool = new Pool({
  host: 'localhost',
  port: 5432,
  database: 'openclaw_news',
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

// Idempotent upsert (content_hash 기반 중복 방지)
await pool.query(`
  INSERT INTO articles (source_id, external_id, content_hash, title, body, url, published_at, topic, expires_at)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + INTERVAL '30 days')
  ON CONFLICT (content_hash) DO NOTHING
`, [sourceId, externalId, hash, title, body, url, publishedAt, topic]);
```

**제거된 것**: Internal API 전체 (`/internal/ingest/batch`, `/internal/summary/upsert`), 토큰 인증 미들웨어.

---

## 4. API 명세 (Fastify 로컬 서버)

### 4.0 서버 설정

```typescript
// src/api/server.ts
import Fastify from 'fastify';

const app = Fastify({ logger: true });

// PostgreSQL 연결 플러그인
app.register(require('@fastify/postgres'), {
  connectionString: 'postgresql://user:pass@localhost:5432/openclaw_news'
});

app.listen({ port: 3000, host: '0.0.0.0' });
// CF Tunnel이 localhost:3000을 외부에 노출
```

### 4.1 Public API

#### GET /resource/latest

```json
// Request
GET /resource/latest?topic=macro&limit=10

// Response 200
{
  "data": [
    {
      "event_id": "550e8400-e29b-41d4-a716-446655440000",
      "title": "Fed Holds Rates Steady at 4.25-4.50%",
      "topic": "macro",
      "summary": "연준이 기준금리를 동결했습니다 [1]. 파월 의장은... [2].",
      "citations": [
        { "idx": 1, "title": "Reuters", "url": "https://..." },
        { "idx": 2, "title": "FRED", "url": "https://..." }
      ],
      "key_figures": [
        { "label": "기준금리", "value": "4.25-4.50", "unit": "%" }
      ],
      "confidence": 0.95,
      "article_count": 5,
      "window_end": "2026-02-20T12:00:00Z",
      "created_at": "2026-02-20T12:15:00Z"
    }
  ],
  "meta": {
    "total": 8,
    "freshness_avg_minutes": 22
  }
}
```

#### GET /resource/event/:eventId

```json
// Response 200
{
  "event": {
    "id": "550e8400-...",
    "title": "Fed Holds Rates Steady",
    "topic": "macro",
    "entity_tags": ["Federal Reserve", "Jerome Powell", "interest rate"],
    "window_start": "2026-02-20T10:00:00Z",
    "window_end": "2026-02-20T12:00:00Z"
  },
  "summary": {
    "version": 2,
    "content": "연준이 기준금리를 4.25-4.50%로 동결... [1][2]",
    "citations": [...],
    "key_figures": [...],
    "confidence": 0.95,
    "model_used": "openclaw_gpt4o"
  },
  "source_articles": [
    {
      "title": "Fed holds steady...",
      "source": "Reuters",
      "url": "https://...",
      "published_at": "2026-02-20T11:30:00Z"
    }
  ]
}
```

#### POST /job/run

```json
// Request
{ "job_type": "MacroBrief-1H", "params": { "topic": "all", "language": "en" } }

// Response 200
{
  "job_id": "660e8400-...",
  "status": "completed",
  "briefing": {
    "period": "2026-02-20T11:00Z ~ 12:00Z",
    "events": [...],
    "stats": {
      "total_events": 5,
      "total_articles": 18,
      "avg_confidence": 0.91
    }
  }
}
```

### 4.2 Admin API (로컬 전용)

```
※ CF Tunnel에 노출하지 않음 — localhost에서만 접근 가능
```

#### GET /admin/health

```json
{
  "status": "healthy",
  "uptime_seconds": 86400,
  "db_connected": true,
  "last_collection": "2026-02-20T12:30:00Z",
  "openclaw_cron_active": true
}
```

#### GET /admin/metrics

```json
{
  "collection": {
    "success_rate": 0.94,
    "total_today": 480,
    "failed_today": 28
  },
  "validation": {
    "confirmed_rate": 0.82,
    "draft_rate": 0.18,
    "avg_confidence": 0.87
  },
  "api": {
    "total_requests_today": 1250,
    "p95_response_ms": 45,
    "error_rate": 0.002
  },
  "freshness": {
    "avg_minutes": 18,
    "max_minutes": 42
  },
  "db": {
    "articles_count": 12450,
    "events_count": 890,
    "db_size_mb": 256
  }
}
```

#### POST /admin/force-run

```json
// Request
{ "job_type": "MacroBrief-1H", "reason": "manual test" }

// Response 200
{ "job_id": "...", "status": "completed" }
```

---

## 5. Cloudflare Tunnel 설정

### 5.1 설치 & 설정

```bash
# cloudflared 설치
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 \
  -o /usr/local/bin/cloudflared
chmod +x /usr/local/bin/cloudflared

# 인증
cloudflared tunnel login

# 터널 생성
cloudflared tunnel create openclaw-news

# 설정 파일
cat > ~/.cloudflared/config.yml << EOF
tunnel: <TUNNEL_ID>
credentials-file: ~/.cloudflared/<TUNNEL_ID>.json

ingress:
  # Public API만 외부 노출
  - hostname: openclaw-news.yourdomain.com
    service: http://localhost:3000
    originRequest:
      noTLSVerify: true
  # Admin API는 노출하지 않음
  - service: http_status:404
EOF

# DNS 등록
cloudflared tunnel route dns openclaw-news openclaw-news.yourdomain.com

# 실행 (systemd로 데몬화)
cloudflared tunnel run openclaw-news
```

### 5.2 보안 설정

```yaml
# Public API 경로만 허용, Admin 경로 차단
ingress:
  - hostname: openclaw-news.yourdomain.com
    path: /resource/*
    service: http://localhost:3000
  - hostname: openclaw-news.yourdomain.com
    path: /job/*
    service: http://localhost:3000
  # 그 외 모든 경로 차단 (admin 포함)
  - service: http_status:403
```

---

## 6. 디렉토리 구조

```
openclaw-acp-news/
├── src/
│   ├── cron/
│   │   ├── scheduler.ts              # OpenClaw cron 진입점
│   │   └── cron-config.ts            # 주기 설정 (normal: 30분 / urgent: 10분)
│   │
│   ├── collector/
│   │   ├── index.ts                  # Collector 메인 오케스트레이터
│   │   ├── sources/
│   │   │   ├── registry.json         # 소스 설정 파일
│   │   │   ├── rss-fetcher.ts        # RSS/Atom 수집기
│   │   │   ├── api-fetcher.ts        # REST API 수집기
│   │   │   └── conditional-request.ts # ETag/Last-Modified 처리
│   │   └── source-rate-limiter.ts    # 소스별 rate limit (NewsAPI 등)
│   │
│   ├── processor/
│   │   ├── normalizer.ts             # 데이터 정규화
│   │   ├── deduplicator.ts           # SHA-256 중복 제거
│   │   ├── entity-extractor.ts       # 정규식 기반 NER
│   │   └── clusterer.ts              # 이벤트 클러스터링
│   │
│   ├── summarizer/
│   │   ├── rule-based.ts             # 규칙 기반 템플릿 요약
│   │   ├── llm-summarizer.ts         # OpenClaw LLM 호출
│   │   └── citation-injector.ts      # 문장별 citation 삽입
│   │
│   ├── quality/
│   │   ├── citation-checker.ts       # citation 누락 검증
│   │   ├── fact-validator.ts         # 숫자/날짜 검증
│   │   └── confidence-scorer.ts      # 신뢰도 산출
│   │
│   ├── db/
│   │   ├── pool.ts                   # PostgreSQL 커넥션 풀
│   │   ├── queries.ts                # 쿼리 빌더 (prepared statements)
│   │   ├── migrations/
│   │   │   ├── 001_init.sql          # 테이블 생성
│   │   │   └── 002_pg_cron.sql       # TTL 정리 스케줄
│   │   └── seed.sql                  # 초기 데이터
│   │
│   ├── api/
│   │   ├── server.ts                 # Fastify 진입점
│   │   ├── routes/
│   │   │   ├── resource.ts           # GET /resource/*
│   │   │   ├── job.ts                # POST /job/run
│   │   │   └── admin.ts              # GET /admin/* (로컬 전용)
│   │   └── plugins/
│   │       ├── pg.ts                 # PostgreSQL 플러그인
│   │       └── error-handler.ts      # 에러 핸들링
│   │
│   └── shared/
│       ├── types.ts                  # 공통 타입 정의
│       ├── config.ts                 # 환경 설정 (.env 로드)
│       ├── logger.ts                 # 구조화 로깅 (pino)
│       └── metrics.ts               # 관측성 메트릭
│
├── tests/
│   ├── collector/
│   ├── processor/
│   ├── summarizer/
│   ├── quality/
│   └── e2e/
│
├── scripts/
│   ├── setup-db.sh                   # PostgreSQL DB 초기화
│   ├── setup-tunnel.sh               # CF Tunnel 설정
│   └── seed-sources.ts               # 소스 초기 등록
│
├── docker-compose.yml                # PostgreSQL + 앱 로컬 실행
├── .env.example                      # 환경 변수 템플릿
├── package.json
├── tsconfig.json
└── README.md
```

---

## 7. 로컬 환경 설정 (docker-compose)

```yaml
# docker-compose.yml
version: '3.8'

services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: openclaw_news
      POSTGRES_USER: openclaw
      POSTGRES_PASSWORD: ${DB_PASSWORD}
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./src/db/migrations:/docker-entrypoint-initdb.d
    healthcheck:
      test: ["CMD-LINE", "pg_isready", "-U", "openclaw"]
      interval: 5s
      timeout: 3s
      retries: 5

  app:
    build: .
    depends_on:
      postgres:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://openclaw:${DB_PASSWORD}@postgres:5432/openclaw_news
      OPENCLAW_API_KEY: ${OPENCLAW_API_KEY}
      NODE_ENV: production
    ports:
      - "3000:3000"
    restart: unless-stopped

volumes:
  pgdata:
```

---

## 8. MVP 백로그 (2주 스프린트)

### Week 1: 인프라 & 수집 파이프라인

| # | 티켓 | 우선순위 | 예상공수 | 완료 정의 |
|---|------|---------|---------|----------|
| 1.1 | **PostgreSQL 스키마 & 마이그레이션** | P0 | 3h | 5개 테이블 DDL 적용, 인덱스/GIN/CHECK 확인 |
| 1.2 | **docker-compose 환경 구축** | P0 | 2h | PostgreSQL + 앱 컨테이너 기동, healthcheck 통과 |
| 1.3 | **DB 커넥션 풀 & 쿼리 모듈** | P0 | 3h | pg Pool 설정, prepared statement 기반 쿼리 빌더 |
| 1.4 | **Source Registry 정의** | P0 | 4h | 10개 이상 소스 JSON 정의, 우선순위/주기 설정 |
| 1.5 | **RSS Fetcher 구현** | P0 | 4h | RSS 피드 파싱, ETag 지원, NormalizedArticle 반환 |
| 1.6 | **API Fetcher 구현** | P0 | 4h | REST API 호출, 인증 처리, NormalizedArticle 반환 |
| 1.7 | **Normalizer 구현** | P0 | 3h | 필드 정규화, TIMESTAMPTZ UTC 통일 |
| 1.8 | **Deduplicator 구현** | P0 | 2h | SHA-256 해시, ON CONFLICT DO NOTHING |
| 1.9 | **Entity Extractor 구현** | P1 | 4h | 정규식 기반 NER, JSONB entity_tags 생성 |
| 1.10 | **Event Clusterer 구현** | P1 | 5h | Jaccard 클러스터링, GIN 인덱스 활용 이벤트 매칭 |
| 1.11 | **OpenClaw Cron 스케줄링** | P0 | 3h | normal(30분)/urgent(10분) cron, 파이프라인 트리거 |
| 1.12 | **pg_cron TTL 정리 설정** | P2 | 1h | 만료 데이터 자동 삭제 스케줄 등록 |

**Week 1 총 예상공수: ~38h**

### Week 2: 요약 & 검증 & API & 배포

| # | 티켓 | 우선순위 | 예상공수 | 완료 정의 |
|---|------|---------|---------|----------|
| 2.1 | **Rule-based Summarizer 구현** | P0 | 4h | 템플릿 기반 요약 생성, citation 포함 |
| 2.2 | **Citation Injector 구현** | P0 | 3h | 문장 단위 citation 삽입, 출처 URL 매핑 |
| 2.3 | **Citation Checker 구현** | P0 | 2h | citation 누락 탐지, 게시 금지 판정 |
| 2.4 | **Fact Validator 구현** | P1 | 4h | 요약 내 숫자를 원문과 대조, 불일치 탐지 |
| 2.5 | **Confidence Scorer 구현** | P0 | 2h | 공식 기반 점수 산출, threshold 적용 |
| 2.6 | **LLM Summarizer (OpenClaw) 연동** | P1 | 5h | OpenClaw API 호출, 프롬프트 관리, fallback 처리 |
| 2.7 | **Fastify 서버 & Public API 구축** | P0 | 5h | 3개 엔드포인트 구현, PostgreSQL 연동, 에러 핸들링 |
| 2.8 | **Admin API 구축** | P1 | 3h | /health, /metrics, /force-run 구현 |
| 2.9 | **Cloudflare Tunnel 설정** | P0 | 2h | 터널 생성, DNS 등록, Public API만 노출 확인 |
| 2.10 | **ACP Job/Resource 등록** | P0 | 4h | app.virtuals.io에 서비스 등록, CF Tunnel 경유 호출 테스트 |
| 2.11 | **E2E 테스트** | P0 | 5h | 수집→요약→검증→PostgreSQL→API 전체 파이프라인 |
| 2.12 | **관측성 메트릭 구현** | P1 | 3h | pino 로깅, /admin/metrics 지표 수집 |
| 2.13 | **품질 튜닝 & 문서화** | P1 | 4h | 요약 품질 조정, README, ACP 설명 작성 |

**Week 2 총 예상공수: ~46h**

### v1 → v2 공수 비교

| 항목 | v1 (CF 기반) | v2 (로컬) | 차이 |
|------|------------|-----------|------|
| Week 1 | 42h | 38h | **-4h** (Internal API, Budget Monitor 제거) |
| Week 2 | 48h | 46h | **-2h** (CF 배포 → 단순 Tunnel 설정) |
| **합계** | **90h** | **84h** | **-6h 절감** |
| 제거된 티켓 | - | Internal API, Rate Limiter, Budget Monitor, GH Actions | 4개 티켓 제거 |

---

## 9. 리스크 대응 매트릭스

| 리스크 | 확률 | 영향 | 대응 방안 | 감지 지표 |
|--------|------|------|----------|----------|
| 로컬 서버 다운 | 중 | 고 | systemd 자동 재시작, docker restart policy, 헬스체크 | /admin/health 모니터링 |
| CF Tunnel 연결 끊김 | 저 | 고 | cloudflared 자동 재연결, systemd watchdog | ACP 호출 실패율 |
| LLM 품질 편차 | 중 | 중 | 규칙 기반 fallback, 모델별 confidence 가중치 | 검증 실패율 급등 |
| 소스 차단/변경 | 저 | 중 | 다중 소스 확보, robots.txt 준수, User-Agent 설정 | 수집 성공률 하락 |
| 오보 전파 | 저 | 고 | 복수 출처 교차 검증, 단일 출처 confirmed 금지 | 팩트체크 정확도 |
| 정정 기사 반영 지연 | 중 | 중 | 정정 키워드 감지 → 요약 버전 갱신 + retracted | 정정 감지 로그 |
| PostgreSQL 디스크 부족 | 저 | 중 | pg_cron TTL 정리, 디스크 사용량 알림 | DB 사이즈 모니터링 |
| 정전/네트워크 장애 | 저 | 고 | UPS, 네트워크 이중화, 장애 복구 후 자동 재개 | uptime 모니터링 |

---

## 10. 운영 체크리스트

### 일일 점검

- [ ] `GET /admin/health` — status: healthy
- [ ] 수집 성공률 > 90%
- [ ] 검증 실패율 < 20%
- [ ] API p95 응답시간 < 100ms (로컬이므로 여유)
- [ ] CF Tunnel 연결 상태 확인
- [ ] PostgreSQL 디스크 사용량 확인

### 주간 점검

- [ ] 랜덤 샘플 팩트체크 (10건) 정확도 > 95%
- [ ] Citation 부착률 100% 유지
- [ ] Freshness 평균 < 30분
- [ ] 소스별 수집 상태 점검
- [ ] pg_cron TTL 정리 정상 동작 확인

### 수용 기준 최종 확인

- [ ] ACP에서 CF Tunnel 경유 Job/Resource 실제 호출 가능
- [ ] 최근 1시간 브리핑이 citation 포함 JSON 반환
- [ ] 검증 실패 데이터가 공개 응답에 미포함
- [ ] 3일 연속 안정 동작 (서버 다운타임 없음)
- [ ] /admin/metrics에서 운영 지표 확인 가능

---

## 11. 참고: 초기 소스 후보 목록

| # | 소스 | 유형 | 주요 토픽 | 무료 여부 | 우선순위 |
|---|------|------|----------|----------|---------|
| 1 | FRED API | REST | macro, rates | ✅ | P0 |
| 2 | BLS API | REST | labor, cpi | ✅ | P0 |
| 3 | Fed RSS | RSS | policy, rates | ✅ | P0 |
| 4 | ECB RSS | RSS | policy, eu_macro | ✅ | P0 |
| 5 | Reuters RSS | RSS | market, macro | ✅ | P0 |
| 6 | AP News RSS | RSS | general, macro | ✅ | P1 |
| 7 | NewsAPI | REST | market, general | ✅ (100/day) | P1 |
| 8 | World Bank API | REST | global_macro | ✅ | P1 |
| 9 | IMF Data API | REST | global_macro | ✅ | P2 |
| 10 | Treasury.gov RSS | RSS | us_fiscal | ✅ | P1 |
| 11 | Yahoo Finance RSS | RSS | market, earnings | ✅ | P1 |
| 12 | OECD Data API | REST | global_macro | ✅ | P2 |

---

*이 작업 계획서는 PRD v1.0을 기반으로 작성되었으며, v2.0에서 전면 로컬 인프라로 전환하였습니다.*