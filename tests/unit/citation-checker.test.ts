import { describe, it, expect } from "vitest";
import { checkCitations } from "../../src/quality/citation-checker.js";
import type { Citation } from "../../src/shared/types.js";

const mockCitations: Citation[] = [
  { idx: 1, title: "Article 1", url: "https://example.com/1" },
  { idx: 2, title: "Article 2", url: "https://example.com/2" },
];

describe("citation-checker", () => {
  it("should detect fully cited content", () => {
    const content = "The Fed raised rates by 0.25% [1]. Markets reacted negatively [2].";
    const result = checkCitations(content, mockCitations);
    expect(result.isComplete).toBe(true);
    expect(result.coverage).toBe(1);
    expect(result.uncitedSentences).toHaveLength(0);
  });

  it("should detect partially cited content", () => {
    const content = "The Fed raised rates by 0.25% [1]. Markets reacted negatively. Stocks fell.";
    const result = checkCitations(content, mockCitations);
    expect(result.isComplete).toBe(false);
    expect(result.coverage).toBeLessThan(1);
    expect(result.uncitedSentences.length).toBeGreaterThan(0);
  });

  it("should detect completely uncited content", () => {
    const content = "The Fed raised rates. Markets reacted. Stocks fell sharply today.";
    const result = checkCitations(content, mockCitations);
    expect(result.isComplete).toBe(false);
    expect(result.coverage).toBe(0);
  });

  it("should handle empty citations", () => {
    const content = "Some content here [1].";
    const result = checkCitations(content, []);
    expect(result.isComplete).toBe(false);
  });

  it("should skip very short fragments", () => {
    const content = "The economy grew [1]. Yes. No. This is significant [2].";
    const result = checkCitations(content, mockCitations);
    // "Yes." and "No." should be skipped (< 10 chars)
    expect(result.totalSentences).toBe(2);
  });
});
