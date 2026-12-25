import type { FastifyInstance } from "fastify";
import { SummaryQueries, EventQueries, ArticleQueries } from "../../db/queries.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("routes/resource");

// PostgreSQL JSONB columns are returned as parsed objects; TEXT columns as strings.
// This helper handles both cases safely.
function jsonbValue(val: unknown): unknown {
  if (typeof val === "string") {
    try { return JSON.parse(val); } catch { return val; }
  }
  return val;
}

export default async function resourceRoutes(fastify: FastifyInstance) {
  const summaryQueries = new SummaryQueries();
  const eventQueries = new EventQueries();
  const articleQueries = new ArticleQueries();

  /**
   * GET /resource/latest
   * Query params: topic (optional), limit (optional, default 20, max 100)
   */
  fastify.get<{
    Querystring: { topic?: string; limit?: string };
  }>("/resource/latest", async (request, reply) => {
    const topic = request.query.topic;
    const rawLimit = parseInt(request.query.limit ?? "20", 10);
    const limit = isNaN(rawLimit) || rawLimit < 1 ? 20 : Math.min(rawLimit, 100);

    log.info("GET /resource/latest", { topic, limit });

    const rows = await summaryQueries.findLatestConfirmed(limit, topic);

    // Calculate freshness: average minutes between window_end and now
    const now = Date.now();
    let freshnessSum = 0;
    const items = rows.map((row) => {
      const windowEndMs = new Date(row.window_end).getTime();
      const ageMinutes = Math.round((now - windowEndMs) / 60_000);
      freshnessSum += ageMinutes;

      return {
        event_id: row.event_id,
        title: row.event_title,
        topic: row.event_topic,
        summary: row.content,
        citations: jsonbValue(row.citations),
        key_figures: jsonbValue(row.key_figures),
        confidence: row.confidence,
        article_count: row.article_count,
        window_end: row.window_end,
        created_at: row.created_at,
      };
    });

    const freshnessAvgMinutes = items.length > 0 ? Math.round(freshnessSum / items.length) : 0;

    return reply.send({
      data: items,
      meta: {
        total: items.length,
        freshness_avg_minutes: freshnessAvgMinutes,
      },
    });
  });

  /**
   * GET /resource/event/:eventId
   * Returns event + confirmed summary + source articles
   */
  fastify.get<{
    Params: { eventId: string };
  }>("/resource/event/:eventId", async (request, reply) => {
    const { eventId } = request.params;

    log.info("GET /resource/event/:eventId", { eventId });

    const event = await eventQueries.findById(eventId);
    if (!event) {
      return reply.status(404).send({
        error: "Not Found",
        message: `Event ${eventId} not found`,
        statusCode: 404,
      });
    }

    const summary = await summaryQueries.findConfirmedByEventId(eventId);

    const articleIds = await eventQueries.getArticleIdsForEvent(eventId);
    const sourceArticles = await articleQueries.findByIds(articleIds);

    const responseData = {
      event: {
        id: event.id,
        title: event.title,
        topic: event.topic,
        entity_tags: jsonbValue(event.entity_tags),
        window_start: event.window_start,
        window_end: event.window_end,
        article_count: event.article_count,
        created_at: event.created_at,
        updated_at: event.updated_at,
      },
      summary: summary
        ? {
            id: summary.id,
            version: summary.version,
            content: summary.content,
            citations: jsonbValue(summary.citations),
            key_figures: jsonbValue(summary.key_figures),
            confidence: summary.confidence,
            status: summary.status,
            model_used: summary.model_used,
            created_at: summary.created_at,
          }
        : null,
      source_articles: sourceArticles.map((a) => ({
        id: a.id,
        title: a.title,
        url: a.url,
        source_id: a.source_id,
        published_at: a.published_at,
        topic: a.topic,
        language: a.language,
      })),
    };

    return reply.send({ data: responseData });
  });
}
