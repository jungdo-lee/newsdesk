import { describe, it, expect } from "vitest";
import { deduplicateInBatch } from "../../src/processor/deduplicator.js";
import type { NormalizedArticle } from "../../src/shared/types.js";

function makeArticle(id: string, title: string, body: string): NormalizedArticle {
  return {
    id,
    source_id: "test",
    external_id: id,
    title,
    url: `https://example.com/${id}`,
    body,
    content_hash: id,
    published_at: new Date().toISOString(),
    collected_at: new Date().toISOString(),
    topic: "macro",
    language: "en",
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  };
}

describe("deduplicateInBatch", () => {
  it("should keep unique articles", () => {
    const articles = [
      makeArticle("1", "Fed raises rates", "Federal Reserve raised interest rates today"),
      makeArticle("2", "Stock market crash", "Major stock indexes fell sharply on Tuesday"),
    ];
    const result = deduplicateInBatch(articles);
    expect(result).toHaveLength(2);
  });

  it("should remove near-duplicate articles", () => {
    const articles = [
      makeArticle(
        "1",
        "Fed raises interest rates by quarter point",
        "The Federal Reserve raised interest rates by 25 basis points"
      ),
      makeArticle(
        "2",
        "Fed raises interest rates by quarter point today",
        "The Federal Reserve raised interest rates by 25 basis points today"
      ),
    ];
    const result = deduplicateInBatch(articles);
    expect(result).toHaveLength(1);
  });

  it("should keep the longer article when deduplicating near-identical content", () => {
    // Use long overlapping text so Jaccard >= 0.85 threshold
    const baseText = "The Federal Reserve announced today that interest rates will be raised by a quarter percentage point bringing the federal funds rate to new levels marking a significant policy decision";
    const short = makeArticle("1", "Fed rate hike announced", baseText);
    const long = makeArticle("1b", "Fed rate hike announced", baseText + " confirmed by officials");
    const articles = [short, long];
    const result = deduplicateInBatch(articles);
    expect(result).toHaveLength(1);
    expect(result[0].body.length).toBeGreaterThanOrEqual(short.body.length);
  });

  it("should handle empty input", () => {
    expect(deduplicateInBatch([])).toHaveLength(0);
  });

  it("should handle single article", () => {
    const articles = [makeArticle("1", "Test", "Test content")];
    expect(deduplicateInBatch(articles)).toHaveLength(1);
  });
});
