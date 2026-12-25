import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { JobRunQueries } from "../../db/queries.js";
import { query } from "../../db/pool.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("routes/admin");

// Guard: admin routes are only accessible from localhost
function isLocalhost(ip: string | undefined): boolean {
  return (
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip === "::ffff:127.0.0.1" ||
    ip === "localhost"
  );
}

export default async function adminRoutes(fastify: FastifyInstance) {
  const jobRunQueries = new JobRunQueries();

  // Localhost-only guard hook for all admin routes
  fastify.addHook("onRequest", async (request, reply) => {
    const clientIp = request.ip;
    if (!isLocalhost(clientIp)) {
      log.warn("Blocked non-localhost admin access", { ip: clientIp, url: request.url });
      reply.status(403).send({
        error: "Forbidden",
        message: "Admin routes are only accessible from localhost",
        statusCode: 403,
      });
    }
  });

  /**
   * GET /admin/health
   * Returns server health status and diagnostics
   */
  fastify.get("/admin/health", async (_request, reply) => {
    const uptimeSeconds = Math.floor(process.uptime());

    // Check DB connectivity
    let dbConnected = false;
    try {
      await query("SELECT 1");
      dbConnected = true;
    } catch {
      dbConnected = false;
    }

    // Get last job run timestamp
    let lastCollection: string | null = null;
    try {
      const recentJobs = await jobRunQueries.findRecent(1);
      lastCollection = recentJobs[0]?.completed_at ?? recentJobs[0]?.started_at ?? null;
    } catch {
      lastCollection = null;
    }

    return reply.send({
      data: {
        status: dbConnected ? "healthy" : "degraded",
        uptime_seconds: uptimeSeconds,
        db_connected: dbConnected,
        last_collection: lastCollection,
        openclaw_cron_active: false, // Cron is managed by the separate scheduler process
      },
    });
  });

  /**
   * GET /admin/metrics
   * Returns collection/validation/api/freshness/db metrics
   */
  fastify.get("/admin/metrics", async (_request, reply) => {
    log.info("GET /admin/metrics");

    // Collection metrics: recent job runs
    const recentJobs = await jobRunQueries.findRecent(10);
    const completedJobs = recentJobs.filter((j) => j.status === "completed");
    const failedJobs = recentJobs.filter((j) => j.status === "failed");
    const totalArticlesCollected = completedJobs.reduce((sum, j) => sum + j.article_count, 0);
    const totalEventsProcessed = completedJobs.reduce((sum, j) => sum + j.event_count, 0);

    // Validation/summary metrics from DB
    const summaryStatsResult = await query<{
      status: string;
      count: string;
      avg_confidence: string;
    }>(
      `SELECT status, COUNT(*) AS count, AVG(confidence) AS avg_confidence
       FROM summaries
       GROUP BY status`
    );
    const summaryStats = summaryStatsResult.rows;

    const confirmedRow = summaryStats.find((r) => r.status === "confirmed");
    const draftRow = summaryStats.find((r) => r.status === "draft");
    const retractedRow = summaryStats.find((r) => r.status === "retracted");

    // Freshness: average age of recent confirmed summaries
    const freshnessResult = await query<{ avg_age_minutes: string }>(
      `SELECT AVG(EXTRACT(EPOCH FROM (NOW() - created_at)) / 60) AS avg_age_minutes
       FROM summaries
       WHERE status = 'confirmed'
         AND created_at > NOW() - INTERVAL '24 hours'`
    );
    const avgFreshnessMinutes = freshnessResult.rows[0]?.avg_age_minutes
      ? Math.round(parseFloat(freshnessResult.rows[0].avg_age_minutes))
      : null;

    // Event count
    const eventCountResult = await query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM events WHERE window_end > NOW() - INTERVAL '24 hours'`
    );
    const recentEventCount = parseInt(eventCountResult.rows[0]?.count ?? "0", 10);

    // DB pool stats
    const poolStatsResult = await query<{
      total: string;
      idle: string;
      active: string;
    }>(
      `SELECT
         (SELECT count(*) FROM pg_stat_activity WHERE state = 'active') AS active,
         (SELECT count(*) FROM pg_stat_activity WHERE state = 'idle') AS idle,
         (SELECT count(*) FROM pg_stat_activity) AS total`
    );
    const poolStats = poolStatsResult.rows[0];

    return reply.send({
      data: {
        collection: {
          recent_jobs_total: recentJobs.length,
          completed_jobs: completedJobs.length,
          failed_jobs: failedJobs.length,
          total_articles_collected: totalArticlesCollected,
          total_events_processed: totalEventsProcessed,
          last_job_at: recentJobs[0]?.started_at ?? null,
        },
        validation: {
          summaries_confirmed: parseInt(confirmedRow?.count ?? "0", 10),
          summaries_draft: parseInt(draftRow?.count ?? "0", 10),
          summaries_retracted: parseInt(retractedRow?.count ?? "0", 10),
          avg_confidence_confirmed: confirmedRow?.avg_confidence
            ? parseFloat(parseFloat(confirmedRow.avg_confidence).toFixed(3))
            : null,
        },
        freshness: {
          avg_age_minutes_24h: avgFreshnessMinutes,
          recent_events_24h: recentEventCount,
        },
        db: {
          active_connections: parseInt(poolStats?.active ?? "0", 10),
          idle_connections: parseInt(poolStats?.idle ?? "0", 10),
          total_connections: parseInt(poolStats?.total ?? "0", 10),
        },
      },
    });
  });

  /**
   * POST /admin/force-run
   * Body: { job_type: string, reason: string }
   * Triggers the pipeline inline (same as POST /job/run but from admin context)
   */
  fastify.post<{
    Body: { job_type: string; reason: string };
  }>("/admin/force-run", {
    schema: {
      body: {
        type: "object",
        required: ["job_type", "reason"],
        properties: {
          job_type: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
  }, async (request, reply) => {
    const { job_type, reason } = request.body;
    log.info("POST /admin/force-run", { job_type, reason });

    // Delegate to the job route by injecting an internal request
    const jobId = randomUUID();
    const startedAt = new Date().toISOString();
    const startMs = Date.now();

    await jobRunQueries.create({
      id: jobId,
      job_type,
      triggered_by: "manual",
      params: JSON.stringify({ reason, forced: true }),
      status: "running",
      started_at: startedAt,
      article_count: 0,
      event_count: 0,
    });

    // Fire and forget — return accepted immediately
    const durationMs = Date.now() - startMs;

    // For MVP: synchronously proxy to the /job/run endpoint logic
    // by injecting a light redirect to Fastify's own routing
    const injectedReply = await fastify.inject({
      method: "POST",
      url: "/job/run",
      payload: { job_type, params: { reason, forced: true } },
    });

    const jobResult = injectedReply.json<{ data?: unknown; error?: string }>();

    if (injectedReply.statusCode >= 400) {
      await jobRunQueries.fail(jobId, JSON.stringify(jobResult), durationMs);
      return reply.status(injectedReply.statusCode).send({
        error: "Force run failed",
        message: jobResult.error ?? "Job execution failed",
        statusCode: injectedReply.statusCode,
        admin_job_id: jobId,
      });
    }

    return reply.send({
      data: {
        admin_job_id: jobId,
        job_type,
        reason,
        triggered_at: startedAt,
        result: jobResult,
      },
    });
  });
}
