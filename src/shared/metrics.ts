import { createLogger } from "./logger.js";

const log = createLogger("metrics");

export interface PipelineMetrics {
  collection: {
    sources_attempted: number;
    sources_succeeded: number;
    articles_fetched: number;
  };
  processing: {
    articles_normalized: number;
    articles_deduplicated: number;
    events_created: number;
    events_merged: number;
  };
  summarization: {
    summaries_generated: number;
    summaries_published: number;
    summaries_draft: number;
    avg_confidence: number;
  };
  api: {
    requests_total: number;
    errors_total: number;
    avg_latency_ms: number;
  };
}

export function emitMetrics(metrics: Partial<PipelineMetrics>): void {
  log.info("pipeline_metrics", { metrics } as Record<string, unknown>);
}

export function emitCollectionMetrics(
  sourcesAttempted: number,
  sourcesSucceeded: number,
  articlesFetched: number
): void {
  emitMetrics({
    collection: {
      sources_attempted: sourcesAttempted,
      sources_succeeded: sourcesSucceeded,
      articles_fetched: articlesFetched,
    },
  });
}

export function emitSummarizationMetrics(
  generated: number,
  published: number,
  draft: number,
  avgConfidence: number
): void {
  emitMetrics({
    summarization: {
      summaries_generated: generated,
      summaries_published: published,
      summaries_draft: draft,
      avg_confidence: avgConfidence,
    },
  });
}
