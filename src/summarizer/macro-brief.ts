import { randomUUID } from "node:crypto";
import { EventQueries, SummaryQueries, ArticleQueries, JobRunQueries } from "../db/queries.js";
import { summarizeWithLLM } from "../summarizer/llm-summarizer.js";
import { assessQuality } from "../quality/confidence-scorer.js";
import { OPENCLAW_GATEWAY_TOKEN } from "../shared/config.js";
import { createLogger } from "../shared/logger.js";
import type { Summary, Citation, KeyFigure } from "../shared/types.js";

const log = createLogger("macro-brief");

function jsonbValue<T>(val: unknown): T {
    if (typeof val === "string") {
        try { return JSON.parse(val) as T; } catch { return val as T; }
    }
    return val as T;
}

export interface MacroBriefStats {
    events_processed: number;
    summaries_confirmed: number;
    summaries_skipped: number;
    new_summaries_generated: number;
}

export interface MacroBriefResult {
    generated_at: string;
    summaries: unknown[];
    stats: MacroBriefStats;
}

export async function generateMacroBrief(
    apiKey: string = OPENCLAW_GATEWAY_TOKEN,
    limit = 20
): Promise<MacroBriefResult> {
    const eventQueries = new EventQueries();
    const summaryQueries = new SummaryQueries();
    const articleQueries = new ArticleQueries();

    const events = await eventQueries.findRecentAll(limit);
    log.info("Generating macro brief", { eventCount: events.length });

    const results: unknown[] = [];
    let newSummariesGenerated = 0;
    let skipped = 0;

    const eventResults = await Promise.all(
        events.map(async (event) => {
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

            const articleIds = await eventQueries.getArticleIdsForEvent(event.id);
            if (articleIds.length === 0) {
                log.warn("Event has no articles, skipping", { eventId: event.id });
                return { type: "skipped" as const };
            }

            const articles = await articleQueries.findByIds(articleIds);
            if (articles.length === 0) {
                log.warn("Articles not found for event, skipping", { eventId: event.id });
                return { type: "skipped" as const };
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
                    type: "generated" as const,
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
            return { type: "generated_unconfirmed" as const };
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

export async function runMacroBriefJob(triggeredBy: "cron" | "manual" = "cron"): Promise<void> {
    const jobRunQueries = new JobRunQueries();
    const jobId = randomUUID();
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    await jobRunQueries.create({
        id: jobId,
        job_type: "macro_brief",
        triggered_by: triggeredBy,
        status: "running",
        started_at: startedAt,
        article_count: 0,
        event_count: 0,
    });

    try {
        const result = await generateMacroBrief();
        const durationMs = Date.now() - startMs;
        const summaryIds = (result.summaries as Array<{ event_id: string }>).map((s) => s.event_id);

        await jobRunQueries.complete(
            jobId,
            JSON.stringify(result),
            summaryIds,
            0,
            result.stats.events_processed,
            durationMs
        );

        log.info("Macro brief job completed", {
            jobId,
            triggeredBy,
            durationMs,
            stats: result.stats,
        });
    } catch (err) {
        const durationMs = Date.now() - startMs;
        const errMsg = (err as Error).message ?? String(err);
        await jobRunQueries.fail(jobId, errMsg, durationMs);
        log.error("Macro brief job failed", { jobId, error: errMsg });
    }
}
