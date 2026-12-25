import "dotenv/config";
import { collectAll } from "../collector/index.js";
import { normalizeArticles } from "../processor/normalizer.js";
import { deduplicateWithDb } from "../processor/deduplicator.js";
import { clusterArticles } from "../processor/clusterer.js";
import { ArticleQueries } from "../db/queries.js";
import { CRON_SCHEDULES } from "./cron-config.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("scheduler");

async function runPipeline(schedule: "normal" | "urgent"): Promise<void> {
  const start = Date.now();
  log.info("Pipeline started", { schedule });

  try {
    // Step 1: Collect raw articles from sources
    const raw = await collectAll(schedule);
    log.info("Collection complete", { count: raw.length, schedule });

    if (raw.length === 0) {
      log.info("No articles collected, skipping pipeline", { schedule });
      return;
    }

    // Step 2: Normalize articles
    const normalized = await normalizeArticles(raw);
    log.info("Normalization complete", { count: normalized.length });

    // Step 3: Deduplicate against DB (removes exact hash matches and near-duplicates)
    const deduplicated = await deduplicateWithDb(normalized);
    log.info("Deduplication complete", { count: deduplicated.length });

    if (deduplicated.length === 0) {
      log.info("All articles were duplicates, skipping insert and cluster", { schedule });
      return;
    }

    // Step 4: Insert into DB
    const articleQueries = new ArticleQueries();
    const inserted = await articleQueries.insertBatch(deduplicated);
    log.info("Articles inserted", { inserted, attempted: deduplicated.length });

    // Step 5: Cluster articles into events
    const clusterResults = await clusterArticles(deduplicated);
    const newEvents = clusterResults.filter((r) => r.isNew).length;
    const mergedIntoExisting = clusterResults.filter((r) => !r.isNew).length;

    const durationMs = Date.now() - start;
    log.info("Pipeline complete", {
      schedule,
      collected: raw.length,
      normalized: normalized.length,
      deduplicated: deduplicated.length,
      inserted,
      newEvents,
      mergedIntoExisting,
      durationMs,
    });
  } catch (err) {
    const durationMs = Date.now() - start;
    log.error("Pipeline failed", {
      schedule,
      error: (err as Error).message,
      durationMs,
    });
  }
}

// Set up interval timers
const normalTimer = setInterval(() => {
  runPipeline("normal").catch((err) => {
    log.error("Normal pipeline unhandled rejection", { error: (err as Error).message });
  });
}, CRON_SCHEDULES.normal);

const urgentTimer = setInterval(() => {
  runPipeline("urgent").catch((err) => {
    log.error("Urgent pipeline unhandled rejection", { error: (err as Error).message });
  });
}, CRON_SCHEDULES.urgent);

// Graceful shutdown
function shutdown(): void {
  log.info("Scheduler shutting down");
  clearInterval(normalTimer);
  clearInterval(urgentTimer);
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// Run initial collection on startup
log.info("Scheduler starting — running initial normal collection");
runPipeline("normal").catch((err) => {
  log.error("Initial pipeline unhandled rejection", { error: (err as Error).message });
});
