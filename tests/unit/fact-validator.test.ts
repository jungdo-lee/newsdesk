import { describe, it, expect } from "vitest";
import { validateFacts } from "../../src/quality/fact-validator.js";
import type { NormalizedArticle } from "../../src/shared/types.js";

function makeArticle(body: string): NormalizedArticle {
  return {
    id: "a1",
    source_id: "test",
    external_id: "a1",
    title: "Test",
    url: "https://example.com",
    body,
    content_hash: "hash",
    published_at: new Date().toISOString(),
    collected_at: new Date().toISOString(),
    topic: "macro",
    language: "en",
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  };
}

describe("fact-validator", () => {
  it("should pass when summary numbers match article numbers", () => {
    const articles = [makeArticle("Inflation rose by 3.5% in Q1")];
    const result = validateFacts("Inflation increased 3.5% this quarter [1].", articles);
    expect(result.issues).toHaveLength(0);
    expect(result.score).toBe(1);
  });

  it("should detect numeric mismatch", () => {
    const articles = [makeArticle("Inflation rose by 3.5% in Q1")];
    const result = validateFacts("Inflation increased 4.2% this quarter [1].", articles);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.issues[0].type).toBe("numeric_mismatch");
    expect(result.score).toBeLessThan(1);
  });

  it("should pass with no numbers in summary", () => {
    const articles = [makeArticle("The economy is doing well")];
    const result = validateFacts("Economic conditions remain stable [1].", articles);
    expect(result.issues).toHaveLength(0);
    expect(result.score).toBe(1);
  });

  it("should detect dollar amount mismatch", () => {
    const articles = [makeArticle("The package is worth $2 billion")];
    const result = validateFacts("The package totals $5 billion [1].", articles);
    expect(result.issues.some((i) => i.type === "numeric_mismatch")).toBe(true);
  });

  it("should calculate penalty-based score", () => {
    const articles = [makeArticle("Rate was 3.0%")];
    const result = validateFacts("Rate was 5.0% and 7.0% [1].", articles);
    // Two high-severity issues = 0.6 penalty
    expect(result.score).toBeLessThan(1);
    expect(result.score).toBeGreaterThanOrEqual(0);
  });
});
