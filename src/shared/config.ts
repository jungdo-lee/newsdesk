import 'dotenv/config';

// ── Environment ──
export const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/postgres';
export const NODE_ENV = process.env.NODE_ENV ?? 'development';
export const PORT = parseInt(process.env.PORT ?? '3000', 10);

// ── API Keys ──
export const FRED_API_KEY = process.env.FRED_API_KEY ?? '';

// ── Data lifecycle ──
export const MAX_ARTICLE_AGE_DAYS = 30;

// ── Deduplication ──
export const DEDUP_SIMILARITY_THRESHOLD = 0.85;

// ── Clustering ──
export const CLUSTER_TIME_WINDOW_HOURS = 6;
export const ENTITY_OVERLAP_THRESHOLD = 0.3;
export const MIN_CLUSTER_SIZE = 2;

// ── Confidence scoring ──
export const CONFIDENCE_BASE = 0.5;
export const CONFIDENCE_MULTI_SOURCE_BONUS = 0.15;
export const CONFIDENCE_CITATION_COMPLETE_BONUS = 0.15;
export const CONFIDENCE_KEY_FIGURES_BONUS = 0.10;
export const CONFIDENCE_OFFICIAL_SOURCE_BONUS = 0.10;
export const MIN_CONFIDENCE_CONFIRMED = 0.7;

// ── Confidence penalties ──
export const CONFIDENCE_RULE_BASED_PENALTY = 0.15;
export const CONFIDENCE_SINGLE_SOURCE_PENALTY = 0.05;

// ── Batch sizes ──
export const BATCH_INSERT_SIZE = 25;
export const FETCH_BATCH_SIZE = 5;

// ── Rate limiting ──
export const RATE_LIMIT_REQUESTS = 100;
export const RATE_LIMIT_WINDOW_MS = 60_000;

// ── LLM (OpenClaw Gateway — OpenAI-compatible) ──
export const OPENCLAW_GATEWAY_URL = process.env.OPENCLAW_GATEWAY_URL ?? "http://127.0.0.1:18789";
export const OPENCLAW_GATEWAY_TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN ?? "";
export const OPENCLAW_MODEL = process.env.OPENCLAW_MODEL ?? "agent:main";
export const LLM_TEMPERATURE = 0.3;
export const LLM_MAX_TOKENS = 1024;

// ── Official sources for confidence bonus ──
export const OFFICIAL_SOURCE_IDS = [
  "fred_api",
  "bls_api",
  "fed_rss",
  "ecb_rss",
];
