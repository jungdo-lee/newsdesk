import { describe, it, expect } from "vitest";
import { normalizeArticle, computeContentHash } from "../../src/processor/normalizer.js";
import type { RawArticle } from "../../src/shared/types.js";

describe("normalizer", () => {
  const rawArticle: RawArticle = {
    source_id: "test-source",
    external_id: "test-123",
    title: "<b>Fed Raises Rates</b> &amp; Markets React",
    url: "https://example.com/article",
    body: "<p>The Federal Reserve raised interest rates by 0.25%.</p>",
    published_at: "2024-06-15T10:00:00Z",
    topic: "policy",
  };

  it("should strip HTML tags and decode entities", async () => {
    const normalized = await normalizeArticle(rawArticle);
    expect(normalized.title).toBe("Fed Raises Rates & Markets React");
    expect(normalized.body).toBe("The Federal Reserve raised interest rates by 0.25%.");
  });

  it("should generate a valid UUID id", async () => {
    const normalized = await normalizeArticle(rawArticle);
    expect(normalized.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });

  it("should normalize dates to ISO format", async () => {
    const normalized = await normalizeArticle(rawArticle);
    expect(normalized.published_at).toBe("2024-06-15T10:00:00.000Z");
  });

  it("should handle invalid dates gracefully", async () => {
    const bad = { ...rawArticle, published_at: "not-a-date" };
    const normalized = await normalizeArticle(bad);
    expect(new Date(normalized.published_at).getTime()).not.toBeNaN();
  });

  it("should compute deterministic content hash", async () => {
    const hash1 = await computeContentHash("hello world");
    const hash2 = await computeContentHash("hello world");
    expect(hash1).toBe(hash2);
    expect(hash1).toHaveLength(64); // SHA-256 hex
  });

  it("should produce different hashes for different content", async () => {
    const hash1 = await computeContentHash("article one");
    const hash2 = await computeContentHash("article two");
    expect(hash1).not.toBe(hash2);
  });
});
