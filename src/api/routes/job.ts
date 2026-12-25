import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  EventQueries,
  SummaryQueries,
  ArticleQueries,
  JobRunQueries,
} from "../../db/queries.js";
import { summarizeWithLLM } from "../../summarizer/llm-summarizer.js";
import { assessQuality } from "../../quality/confidence-scorer.js";
import { OPENCLAW_GATEWAY_TOKEN } from "../../shared/config.js";
import { createLogger } from "../../shared/logger.js";
import type { Summary, Citation, KeyFigure } from "../../shared/types.js";

const log = createLogger("routes/job");

function jsonbValue<T>(val: unknown): T {
  if (typeof val === "string") {
    try { return JSON.parse(val) as T; } catch { return val as T; }
  }
  return val as T;
}

// ── Macro-brief generation ──────────────────────────────────────────────────

interface MacroBriefSummaryItem {
  event_id: string;
  title: string;
  topic: string;
  summary: string;
  citations: Citation[];
  key_figures: KeyFigure[];
  confidence: number;
  status: string;
  model_used: string;
}

interface MacroBriefResult {
  generated_at: string;
  summaries: MacroBriefSummaryItem[];
  stats: {
    events_processed: number;
    summaries_confirmed: number;
    summaries_skipped: number;
    new_summaries_generated: number;
  };
}

async function generateMacroBrief(apiKey: string): Promise<MacroBriefResult> {
  const eventQueries = new EventQueries();
  const summaryQueries = new SummaryQueries();
  const articleQueries = new ArticleQueries();

  const events = await eventQueries.findRecentAll(20);
  log.info("Generating macro brief", { eventCount: events.length });

  const results: MacroBriefSummaryItem[] = [];
  let newSummariesGenerated = 0;
  let skipped = 0;

  const eventResults = await Promise.all(
    events.map(async (event) => {
      // Check for existing confirmed summary first
      const existing = await summaryQueries.findConfirmedByEventId(event.id);
      if (existing) {
        return {
          type: "existing",
          data: {
            event_id: event.id,
            title: event.title,
            topic: event.topic,
            summary: existing.content,
            citations: jsonbValue<Citation[]>(existing.citations),
            key_figures: jsonbValue<KeyFigure[]>(existing.key_figures),
            confidence: existing.confidence,
            status: existing.status,
            model_used: existing.model_used,
          },
        };
      }

      // Need to generate a new summary
      const articleIds = await eventQueries.getArticleIdsForEvent(event.id);
      if (articleIds.length === 0) {
        log.warn("Event has no articles, skipping", { eventId: event.id });
        return { type: "skipped" };
      }

      const articles = await articleQueries.findByIds(articleIds);
      if (articles.length === 0) {
        log.warn("Articles not found for event, skipping", { eventId: event.id });
        return { type: "skipped" };
      }

      const llmResult = await summarizeWithLLM(event, articles, apiKey);
      const quality = assessQuality(
        llmResult.content,
        llmResult.citations,
        articles,
        llmResult.key_figures,
        llmResult.model_used
      );

      const version = await summaryQueries.getNextVersion(event.id);
      const now = new Date().toISOString();
      const summary: Summary = {
        id: randomUUID(),
        event_id: event.id,
        version,
        content: llmResult.content,
        citations: JSON.stringify(llmResult.citations),
        key_figures: JSON.stringify(llmResult.key_figures),
        confidence: quality.confidence,
        status: quality.status,
        model_used: llmResult.model_used,
        created_at: now,
      };

      await summaryQueries.upsert(summary);

      log.info("Summary generated", {
        eventId: event.id,
        status: quality.status,
        confidence: quality.confidence,
      });

      if (quality.status === "confirmed") {
        return {
          type: "generated",
          data: {
            event_id: event.id,
            title: event.title,
            topic: event.topic,
            summary: llmResult.content,
            citations: llmResult.citations,
            key_figures: llmResult.key_figures,
            confidence: quality.confidence,
            status: quality.status,
            model_used: llmResult.model_used,
          },
        };
      }
      return { type: "generated_unconfirmed" };
    })
  );

  for (const res of eventResults) {
    if (res.type === "existing" || res.type === "generated") {
      results.push(res.data!);
    }
    if (res.type === "generated" || res.type === "generated_unconfirmed") {
      newSummariesGenerated++;
    }
    if (res.type === "skipped") {
      skipped++;
    }
  }

  return {
    generated_at: new Date().toISOString(),
    summaries: results,
    stats: {
      events_processed: events.length,
      summaries_confirmed: results.length,
      summaries_skipped: skipped,
      new_summaries_generated: newSummariesGenerated,
    },
  };
}

// ── Route plugin ────────────────────────────────────────────────────────────

export default async function jobRoutes(fastify: FastifyInstance) {
  const jobRunQueries = new JobRunQueries();

  /**
   * POST /job/run
   * Body: { job_type: string, params?: Record<string, unknown> }
   */
  fastify.post<{
    Body: { job_type: string; params?: Record<string, unknown> };
  }>("/job/run", {
    schema: {
      body: {
        type: "object",
        required: ["job_type"],
        properties: {
          job_type: { type: "string" },
          params: { type: "object" },
        },
      },
    },
  }, async (request, reply) => {
    const { job_type, params } = request.body;

    log.info("POST /job/run", { job_type, params });

    const jobId = randomUUID();
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    await jobRunQueries.create({
      id: jobId,
      job_type,
      triggered_by: "manual",
      params: params ? JSON.stringify(params) : undefined,
      status: "running",
      started_at: startedAt,
      article_count: 0,
      event_count: 0,
    });

    try {
      let result: MacroBriefResult;

      if (job_type === "macro_brief") {
        result = await generateMacroBrief(OPENCLAW_GATEWAY_TOKEN);
      } else {
        const durationMs = Date.now() - startMs;
        await jobRunQueries.fail(jobId, `Unknown job_type: ${job_type}`, durationMs);
        return reply.status(400).send({
          error: "Bad Request",
          message: `Unknown job_type: ${job_type}`,
          statusCode: 400,
        });
      }

      const durationMs = Date.now() - startMs;
      const summaryIds = result.summaries.map((s) => s.event_id);

      await jobRunQueries.complete(
        jobId,
        JSON.stringify(result),
        summaryIds,
        0,
        result.stats.events_processed,
        durationMs
      );

      log.info("Job completed", {
        jobId,
        job_type,
        durationMs,
        stats: result.stats,
      });

      return reply.send({
        data: {
          job_id: jobId,
          job_type,
          status: "completed",
          duration_ms: durationMs,
          result,
        },
      });
    } catch (err) {
      const durationMs = Date.now() - startMs;
      const errMsg = (err as Error).message ?? String(err);
      await jobRunQueries.fail(jobId, errMsg, durationMs);

      log.error("Job failed", { jobId, job_type, error: errMsg });

      return reply.status(500).send({
        error: "Internal Server Error",
        message: "Job execution failed",
        statusCode: 500,
        details: { job_id: jobId, error: errMsg },
      });
    }
  });
}
