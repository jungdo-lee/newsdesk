import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizeWithLLM } from "../../src/summarizer/llm-summarizer.js";
import { assessQuality } from "../../src/quality/confidence-scorer.js";
import type { Event, NormalizedArticle } from "../../src/shared/types.js";

const event = { id: "e1", title: "Fed holds interest rates steady", topic: "rates" } as Event;

function articles(sourceId = "yahoo_finance_rss"): NormalizedArticle[] {
  return [
    {
      id: "a1",
      source_id: sourceId,
      title: "Fed holds interest rates steady",
      url: "https://example.com/1",
      body: "The Federal Reserve held interest rates steady at 4.25% on Wednesday, citing persistent inflation.",
    } as NormalizedArticle,
  ];
}

async function summarize(summary: string, source = articles()) {
  const content = `KEY FIGURES:\n- Policy rate: 4.25%\n\nSUMMARY:\n${summary}`;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] })))
  );
  const result = await summarizeWithLLM(event, source, "test-token");
  const quality = assessQuality(
    result.content,
    result.citations,
    source,
    result.key_figures,
    result.model_used
  );
  return { result, quality };
}

afterEach(() => vi.unstubAllGlobals());

describe("summarizeWithLLM", () => {
  it.each([
    "The US central bank held rates at 4.25% [Article 1].",
    "Inflation pressure kept the Fed at 4.25% [Article 1].",
    "Inflation stayed below forecasts, the Fed said [Article 1].",
    "The Assistant Treasury Secretary welcomed the decision [Article 1].",
  ])("should keep a valid news summary: %s", async (summary) => {
    const { result, quality } = await summarize(summary);
    expect(result.model_used).toBe("openclaw_gpt4o");
    expect(quality.status).toBe("confirmed");
  });

  it.each([
    "Sure, here is the summary you asked for [Article 1].",
    "As an AI, a summary cannot be provided [Article 1].",
    "I'm sorry, the article is missing [Article 1].",
    "Please send us the article text [Article 1].",
    "I can summarize the article [Article 1].",
  ])("should reject a conversational reply: %s", async (summary) => {
    const { result } = await summarize(summary);
    expect(result.model_used).toBe("rule_based");
  });

  it("should keep a summary with injected citations as draft", async () => {
    const { result, quality } = await summarize(
      "The Federal Reserve cut interest rates sharply on Wednesday.",
      articles("fed_rss")
    );
    expect(result.model_used).toBe("hybrid");
    expect(result.content).toContain("[1]");
    expect(quality.status).toBe("draft");
  });
});

describe("assessQuality official source bonus", () => {
  it("should not treat a news outlet as an official source", () => {
    const content = "The Fed held rates steady [1].";
    const citations = [{ idx: 1, title: "t", url: "https://example.com/1" }];
    const score = (id: string) =>
      assessQuality(content, citations, articles(id), [], "openclaw_gpt4o").breakdown.officialSourceBonus;
    expect(score("npr_economy_rss")).toBe(0);
    expect(score("fed_rss")).toBeGreaterThan(0);
  });
});
