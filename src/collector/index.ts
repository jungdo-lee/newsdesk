import type { RawArticle, SourceConfig } from "../shared/types.js";
import { FETCH_BATCH_SIZE } from "../shared/config.js";
import { createLogger } from "../shared/logger.js";
import { canProceed } from "./rate-limiter.js";
import { fetchRss } from "./sources/rss-fetcher.js";
import { fetchApi } from "./sources/api-fetcher.js";
import registry from "./sources/registry.json";

const log = createLogger("collector");

function chunk<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

export async function collectAll(schedule?: "normal" | "urgent"): Promise<RawArticle[]> {
  const sources = (registry as SourceConfig[]).filter(
    (s) => s.enabled !== false && (!schedule || s.schedule === schedule || schedule === "normal")
  );

  log.info("Starting collection", { sourceCount: sources.length, schedule });

  const allArticles: RawArticle[] = [];
  const batches = chunk(sources, FETCH_BATCH_SIZE);
  const sourceStats: Record<string, { ok: boolean; count: number; error?: string }> = {};

  for (const batch of batches) {
    const results = await Promise.allSettled(batch.map((source) => fetchSource(source)));

    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      const source = batch[i];
      if (result.status === "fulfilled") {
        allArticles.push(...result.value);
        sourceStats[source.id] = { ok: true, count: result.value.length };
        log.info("Source fetched", {
          sourceId: source.id,
          articleCount: result.value.length,
        });
      } else {
        const errMsg = result.reason?.message ?? String(result.reason);
        sourceStats[source.id] = { ok: false, count: 0, error: errMsg };
        log.error("Source fetch failed", {
          sourceId: source.id,
          error: errMsg,
        });
      }
    }
  }

  const successCount = Object.values(sourceStats).filter((s) => s.ok).length;
  const failCount = Object.values(sourceStats).filter((s) => !s.ok).length;
  const zeroArticleSources = Object.entries(sourceStats)
    .filter(([, s]) => s.ok && s.count === 0)
    .map(([id]) => id);

  log.info("Collection complete", {
    totalArticles: allArticles.length,
    sourcesSuccess: successCount,
    sourcesFailed: failCount,
    zeroArticleSources: zeroArticleSources.length > 0 ? zeroArticleSources : undefined,
    perSource: sourceStats,
  });

  return allArticles;
}

async function fetchSource(source: SourceConfig): Promise<RawArticle[]> {
  const rpm = source.rate_limit?.requests_per_minute ?? 10;
  if (!canProceed(source.id, rpm, 60_000)) {
    log.warn("Rate limited", { sourceId: source.id });
    return [];
  }

  switch (source.type) {
    case "rss":
      return fetchRss(source);
    case "rest_api":
      return fetchApi(source);
    default:
      log.error("Unknown source type", { sourceId: source.id, type: source.type });
      return [];
  }
}
