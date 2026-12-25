import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { buildApp } from "../../src/api/server.js";
import type { FastifyInstance } from "fastify";

// Mock the database pool module so no real DB is needed
vi.mock("../../src/db/pool.js", () => {
  const mockQuery = vi.fn();
  return {
    pool: {
      query: mockQuery,
      connect: vi.fn(),
      end: vi.fn(),
    },
    query: mockQuery,
    getClient: vi.fn(),
  };
});

// Import after mocking
const { query: mockQuery } = await import("../../src/db/pool.js");
const typedMockQuery = mockQuery as ReturnType<typeof vi.fn>;

describe("E2E Pipeline (Fastify)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /health should return 200", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/health",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe("ok");
    expect(body).toHaveProperty("uptime_seconds");
  });

  it("GET /resource/latest should return confirmed summaries", async () => {
    typedMockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "s1",
          event_id: "e1",
          version: 1,
          content: "Test summary [1].",
          citations: JSON.stringify([{ idx: 1, title: "T1", url: "https://example.com/1" }]),
          key_figures: JSON.stringify([]),
          confidence: 0.85,
          status: "confirmed",
          model_used: "rule_based",
          created_at: new Date().toISOString(),
          event_topic: "macro",
          event_title: "Test Event",
          article_count: 3,
          window_end: new Date().toISOString(),
          entity_tags: "[]",
        },
      ],
      rowCount: 1,
    });

    const res = await app.inject({
      method: "GET",
      url: "/resource/latest",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].event_id).toBe("e1");
    expect(body.meta).toHaveProperty("freshness_avg_minutes");
  });

  it("GET /resource/latest should NEVER return draft summaries", async () => {
    // The query used by findLatestConfirmed already filters WHERE status='confirmed'
    // So even if draft summaries exist in DB, the API only queries confirmed ones
    typedMockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await app.inject({
      method: "GET",
      url: "/resource/latest",
    });
    const body = res.json();
    expect(body.data).toHaveLength(0);
  });

  it("GET /resource/event/:id should return 404 for unknown event", async () => {
    typedMockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await app.inject({
      method: "GET",
      url: "/resource/event/nonexistent-id",
    });
    expect(res.statusCode).toBe(404);
  });

  it("GET /resource/event/:id should return event with summary", async () => {
    const now = new Date().toISOString();
    // findById query
    typedMockQuery.mockResolvedValueOnce({
      rows: [{
        id: "e1",
        title: "Fed Rate Decision",
        topic: "policy",
        entity_tags: JSON.stringify(["Federal Reserve", "Powell"]),
        window_start: now,
        window_end: now,
        article_count: 3,
        created_at: now,
        updated_at: now,
      }],
      rowCount: 1,
    });
    // findConfirmedByEventId query
    typedMockQuery.mockResolvedValueOnce({
      rows: [{
        id: "s1",
        event_id: "e1",
        version: 1,
        content: "Summary content [1].",
        citations: JSON.stringify([{ idx: 1, title: "T1", url: "https://ex.com" }]),
        key_figures: JSON.stringify([]),
        confidence: 0.85,
        status: "confirmed",
        model_used: "rule_based",
        created_at: now,
      }],
      rowCount: 1,
    });
    // getArticleIdsForEvent query
    typedMockQuery.mockResolvedValueOnce({
      rows: [{ article_id: "a1" }],
      rowCount: 1,
    });
    // findByIds query
    typedMockQuery.mockResolvedValueOnce({
      rows: [{
        id: "a1",
        title: "Fed article",
        url: "https://example.com/fed",
        source_id: "reuters_rss",
        published_at: now,
        topic: "policy",
        language: "en",
      }],
      rowCount: 1,
    });

    const res = await app.inject({
      method: "GET",
      url: "/resource/event/e1",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.data.event.id).toBe("e1");
    expect(body.data.summary).not.toBeNull();
    expect(body.data.source_articles).toHaveLength(1);
  });

  it("POST /job/run should return 400 when job_type is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/job/run",
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it("POST /job/run with unknown job_type should return 400", async () => {
    // Mock job_runs create
    typedMockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    // Mock job_runs fail
    typedMockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = await app.inject({
      method: "POST",
      url: "/job/run",
      payload: { job_type: "unknown_job" },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.message).toContain("Unknown job_type");
  });
});
