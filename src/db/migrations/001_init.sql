-- 001_init.sql: Core tables for OpenClaw News MVP

CREATE TABLE IF NOT EXISTS articles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     VARCHAR(64) NOT NULL,
  external_id   VARCHAR(256),
  content_hash  VARCHAR(64) NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  body          TEXT,
  url           TEXT NOT NULL,
  published_at  TIMESTAMPTZ NOT NULL,
  collected_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  topic         VARCHAR(32),
  language      VARCHAR(8) DEFAULT 'en',
  etag          VARCHAR(256),
  last_modified VARCHAR(256),
  expires_at    TIMESTAMPTZ,

  UNIQUE(source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_articles_topic_published ON articles(topic, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_collected ON articles(collected_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_hash ON articles(content_hash);
CREATE INDEX IF NOT EXISTS idx_articles_expires ON articles(expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  topic         VARCHAR(32) NOT NULL,
  entity_tags   JSONB DEFAULT '[]',
  window_start  TIMESTAMPTZ NOT NULL,
  window_end    TIMESTAMPTZ NOT NULL,
  article_count INTEGER DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_events_topic_window ON events(topic, window_end DESC);
CREATE INDEX IF NOT EXISTS idx_events_entity_tags ON events USING GIN(entity_tags);
CREATE INDEX IF NOT EXISTS idx_events_expires ON events(expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS event_articles (
  event_id    UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  article_id  UUID NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  relevance   REAL DEFAULT 1.0,
  PRIMARY KEY (event_id, article_id)
);

CREATE INDEX IF NOT EXISTS idx_event_articles_article ON event_articles(article_id);

CREATE TABLE IF NOT EXISTS summaries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL DEFAULT 1,
  content       TEXT NOT NULL,
  citations     JSONB NOT NULL,
  key_figures   JSONB,
  confidence    REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  status        VARCHAR(16) NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'confirmed', 'retracted')),
  model_used    VARCHAR(64),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ,

  UNIQUE(event_id, version)
);

CREATE INDEX IF NOT EXISTS idx_summaries_status ON summaries(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_summaries_event ON summaries(event_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_summaries_citations ON summaries USING GIN(citations);

CREATE TABLE IF NOT EXISTS job_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type      VARCHAR(64) NOT NULL,
  triggered_by  VARCHAR(32),
  params        JSONB,
  status        VARCHAR(16) NOT NULL DEFAULT 'running'
                CHECK (status IN ('running', 'completed', 'failed')),
  result        JSONB,
  summary_ids   UUID[],
  article_count INTEGER DEFAULT 0,
  event_count   INTEGER DEFAULT 0,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at  TIMESTAMPTZ,
  error_message TEXT,
  duration_ms   INTEGER
);

CREATE INDEX IF NOT EXISTS idx_job_runs_type_started ON job_runs(job_type, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_job_runs_status ON job_runs(status);
