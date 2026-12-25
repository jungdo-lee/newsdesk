export interface AppConfig {
  DATABASE_URL: string;
  OPENCLAW_GATEWAY_URL: string;
  OPENCLAW_GATEWAY_TOKEN: string;
  OPENCLAW_MODEL: string;
  NODE_ENV: string;
}

// ── Collection ──

export interface RawArticle {
  source_id: string;
  external_id?: string;
  title: string;
  body?: string;
  url: string;
  published_at: string;
  topic?: string;
  language?: string;
  author?: string;
}

export interface NormalizedArticle {
  id: string;
  source_id: string;
  external_id: string;
  content_hash: string;
  title: string;
  body: string;
  url: string;
  published_at: string;
  collected_at: string;
  topic: string;
  language: string;
  etag?: string;
  last_modified?: string;
  expires_at: string;
}

// ── Entities ──

export interface ExtractedEntities {
  organizations: string[];
  indicators: string[];
  persons: string[];
  percentages: string[];
  amounts: string[];
  quarters: string[];
}

// ── Events ──

export interface Event {
  id: string;
  title: string;
  topic: string;
  entity_tags: string; // JSON array: ["Fed","Jerome Powell","rate"]
  window_start: string;
  window_end: string;
  article_count: number;
  created_at: string;
  updated_at: string;
  expires_at?: string;
}

export interface EventArticle {
  event_id: string;
  article_id: string;
  relevance: number;
}

// ── Summaries ──

export type SummaryStatus = "draft" | "confirmed" | "retracted";
export type ModelUsed = "rule_based" | "openclaw_gpt4o" | "hybrid";

export interface Citation {
  idx: number;
  title: string;
  url: string;
}

export interface KeyFigure {
  label: string;
  value: string;
  unit: string;
  source_url?: string;
}

export interface Summary {
  id: string;
  event_id: string;
  version: number;
  content: string;
  citations: string; // JSON: Citation[]
  key_figures: string; // JSON: KeyFigure[]
  confidence: number;
  status: SummaryStatus;
  model_used: ModelUsed;
  created_at: string;
  expires_at?: string;
}

// ── Jobs ──

export type JobStatus = "running" | "completed" | "failed";

export interface JobRun {
  id: string;
  job_type: string;
  triggered_by: string; // 'cron' | 'manual' | 'acp_agent'
  params?: string; // JSON
  status: JobStatus;
  result?: string; // JSON
  summary_ids?: string; // JSON array
  article_count: number;
  event_count: number;
  started_at: string;
  completed_at?: string;
  error_message?: string;
  duration_ms?: number;
}

// ── Source ──

export type SourceType = "rss" | "rest_api";

export interface SourceConfig {
  id: string;
  name?: string;
  type: SourceType;
  url: string;
  schedule: "normal" | "urgent";
  priority: number;
  auth?: string;
  topics: string[];
  parser?: string;
  rate_limit?: { requests_per_minute: number };
  enabled?: boolean;
  method?: "GET" | "POST";
  body?: Record<string, unknown>;
}

// ── API ──

export interface ApiResponse<T> {
  data?: T;
  meta?: Record<string, unknown>;
  error?: string;
}
