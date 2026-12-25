import { describe, it, expect } from "vitest";
import { assessQuality } from "../../src/quality/confidence-scorer.js";
import type { NormalizedArticle, Citation, KeyFigure } from "../../src/shared/types.js";

function makeArticle(id: string, sourceId: string): NormalizedArticle {
  return {
    id,
    source_id: sourceId,
    external_id: id,
    title: "Test Article",
    url: `https://example.com/${id}`,
    body: "Economic data shows growth of 3.5% this quarter.",
    content_hash: id,
    published_at: new Date().toISOString(),
    collected_at: new Date().toISOString(),
    topic: "macro",
    language: "en",
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
  };
}

describe("confidence-scorer", () => {
  it("should score confirmed when all criteria met", () => {
    const content = "The economy grew by 3.5% this quarter [1]. Multiple sources confirm the growth trend [2].";
    const citations: Citation[] = [
      { idx: 1, title: "T1", url: "https://example.com/1" },
      { idx: 2, title: "T2", url: "https://example.com/2" },
    ];
    const now = new Date().toISOString();
    const articles = [
      { ...makeArticle("a1", "fred_api"), body: "Economic data shows growth of 3.5% this quarter.", published_at: now },
      { ...makeArticle("a2", "bls_api"), body: "Growth trend confirmed at 3.5% by multiple indicators.", published_at: now },
    ];
    const keyFigures: KeyFigure[] = [{ label: "GDP", value: "3.5", unit: "%" }];

    const result = assessQuality(content, citations, articles, keyFigures);
    // base 0.5 + multiSource 0.15 + citation 0.15 + keyFigures 0.10 + official 0.10 = 1.0
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.citationCheck.isComplete).toBe(true);
    expect(result.status).toBe("confirmed");
  });

  it("should score draft when citations are incomplete", () => {
    const content = "The economy grew by 3.5%. No citations here.";
    const citations: Citation[] = [];
    const articles = [makeArticle("a1", "source-1")];

    const result = assessQuality(content, citations, articles, []);
    expect(result.status).toBe("draft");
  });

  it("should give multi-source bonus", () => {
    const content = "Growth was 3.5% [1].";
    const citations: Citation[] = [
      { idx: 1, title: "T1", url: "https://example.com/1" },
    ];

    const singleSource = [makeArticle("a1", "source-1")];
    const multiSource = [
      makeArticle("a1", "source-1"),
      makeArticle("a2", "source-2"),
    ];

    const single = assessQuality(content, citations, singleSource, []);
    const multi = assessQuality(content, citations, multiSource, []);

    expect(multi.breakdown.multiSourceBonus).toBeGreaterThan(single.breakdown.multiSourceBonus);
    expect(multi.confidence).toBeGreaterThan(single.confidence);
  });

  it("should give key figures bonus", () => {
    const content = "Growth was 3.5% [1].";
    const citations: Citation[] = [
      { idx: 1, title: "T1", url: "https://example.com/1" },
    ];
    const articles = [makeArticle("a1", "source-1")];

    const withoutFigures = assessQuality(content, citations, articles, []);
    const withFigures = assessQuality(content, citations, articles, [{ label: "GDP", value: "3.5", unit: "%" }]);

    expect(withFigures.breakdown.keyFiguresBonus).toBeGreaterThan(withoutFigures.breakdown.keyFiguresBonus);
  });

  it("should give official source bonus", () => {
    const content = "Growth was 3.5% [1].";
    const citations: Citation[] = [
      { idx: 1, title: "T1", url: "https://example.com/1" },
    ];

    const unofficial = [makeArticle("a1", "random-source")];
    const official = [makeArticle("a1", "fred_api")];

    const unofficialResult = assessQuality(content, citations, unofficial, []);
    const officialResult = assessQuality(content, citations, official, []);

    expect(officialResult.breakdown.officialSourceBonus).toBeGreaterThan(unofficialResult.breakdown.officialSourceBonus);
  });

  it("should penalize for fact validation issues", () => {
    const content = "Inflation was 9.9% [1].";
    const citations: Citation[] = [
      { idx: 1, title: "T1", url: "https://example.com/1" },
    ];
    // Article doesn't contain 9.9%
    const articles = [{ ...makeArticle("a1", "source-1"), body: "Inflation was 3.5% this quarter." }];

    const result = assessQuality(content, citations, articles, []);
    expect(result.factValidation.issues.length).toBeGreaterThan(0);
    expect(result.confidence).toBeLessThan(0.7);
  });
});
