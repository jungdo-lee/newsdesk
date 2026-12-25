import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { PORT } from "../shared/config.js";
import { pool } from "../db/pool.js";
import { createLogger } from "../shared/logger.js";
import { registerErrorHandler } from "./plugins/error-handler.js";
import resourceRoutes from "./routes/resource.js";
import jobRoutes from "./routes/job.js";
import adminRoutes from "./routes/admin.js";

const log = createLogger("server");

export async function buildApp() {
  const fastify = Fastify({
    logger: false, // Using pino via shared logger instead
    trustProxy: true,
  });

  // ── Plugins ──
  registerErrorHandler(fastify);

  // ── Routes ──
  await fastify.register(resourceRoutes, { prefix: "" });
  await fastify.register(jobRoutes, { prefix: "" });
  await fastify.register(adminRoutes, { prefix: "" });

  // ── Health endpoint ──
  fastify.get("/health", async (_request, reply) => {
    return reply.send({
      status: "ok",
      timestamp: new Date().toISOString(),
      uptime_seconds: Math.floor(process.uptime()),
    });
  });

  return fastify;
}

// ── Entry point ──────────────────────────────────────────────────────────────

async function main() {
  const app = await buildApp();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    log.info(`Received ${signal}, shutting down gracefully`);
    try {
      await app.close();
      await pool.end();
      log.info("Server and DB pool closed");
      process.exit(0);
    } catch (err) {
      log.error("Error during shutdown", { error: (err as Error).message });
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  try {
    const address = await app.listen({ port: PORT, host: "0.0.0.0" });
    log.info("Server listening", { address, port: PORT });
  } catch (err) {
    log.error("Failed to start server", { error: (err as Error).message });
    process.exit(1);
  }
}

// Run only when this file is the entry point (not when imported for tests)
const isMain =
  process.argv[1] === fileURLToPath(import.meta.url) ||
  process.argv[1]?.endsWith("server.ts") ||
  process.argv[1]?.endsWith("server.js");

if (isMain) {
  void main();
}
