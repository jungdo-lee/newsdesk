import type { Event, NormalizedArticle, Citation, KeyFigure, ModelUsed } from "../shared/types.js";
import { OPENCLAW_GATEWAY_URL, OPENCLAW_GATEWAY_TOKEN, OPENCLAW_MODEL, LLM_TEMPERATURE, LLM_MAX_TOKENS } from "../shared/config.js";
import { generateRuleBasedSummary } from "./rule-based.js";
import { injectCitations } from "./citation-injector.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("llm-summarizer");

interface LLMSummaryResult {
  content: string;
  citations: Citation[];
  key_figures: KeyFigure[];
  model_used: ModelUsed;
}

function buildPrompt(event: Event, articles: NormalizedArticle[]): string {
  const articleContext = articles
    .map(
      (a, i) =>
        `[Article ${i + 1}] Title: ${a.title}\nURL: ${a.url}\nContent: ${a.body.slice(0, 500)}`
    )
    .join("\n\n");

  return `You are an economic news analyst. Summarize the following event based ONLY on the provided articles.

EVENT: ${event.title}
TOPIC: ${event.topic}

ARTICLES:
${articleContext}

RULES:
1. Write a concise 2-4 sentence summary
2. EVERY sentence must cite at least one article using [Article N] format
3. Include specific numbers, percentages, or data points from the articles
4. Do NOT add information not found in the articles
5. Use objective, neutral tone

SUMMARY:`;
}

function parseLLMResponse(
  text: string,
  articles: NormalizedArticle[]
): { content: string; citations: Citation[] } {
  const citations: Citation[] = [];
  const citationRe = /\[Article\s+(\d+)\]/g;
  let match;

  while ((match = citationRe.exec(text)) !== null) {
    const idx = parseInt(match[1], 10);
    if (idx >= 1 && idx <= articles.length) {
      const article = articles[idx - 1];
      const existing = citations.find((c) => c.url === article.url);
      if (!existing) {
        citations.push({
          idx: citations.length + 1,
          title: article.title,
          url: article.url,
        });
      }
    }
  }

  // Normalize citation markers to [N] format
  let content = text;
  for (const citation of citations) {
    const originalIdx = articles.findIndex((a) => a.url === citation.url) + 1;
    content = content.replaceAll(`[Article ${originalIdx}]`, `[${citation.idx}]`);
  }

  return { content, citations };
}

export async function summarizeWithLLM(
  event: Event,
  articles: NormalizedArticle[],
  apiKey: string
): Promise<LLMSummaryResult> {
  const token = OPENCLAW_GATEWAY_TOKEN || apiKey;

  if (!token) {
    log.warn("No OpenClaw token configured, using rule-based fallback", {
      eventId: event.id,
    });
    const fallback = generateRuleBasedSummary(event, articles);
    return {
      content: fallback.content,
      citations: fallback.citations,
      key_figures: fallback.key_figures,
      model_used: "rule_based",
    };
  }

  try {
    const prompt = buildPrompt(event, articles);

    const response = await fetch(`${OPENCLAW_GATEWAY_URL}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        model: OPENCLAW_MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: LLM_TEMPERATURE,
        max_tokens: LLM_MAX_TOKENS,
        stream: false,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`OpenClaw API error: ${response.status} ${errorText}`);
    }

    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };

    const rawContent = data.choices?.[0]?.message?.content;
    if (!rawContent) {
      throw new Error("Empty LLM response");
    }

    const parsed = parseLLMResponse(rawContent.trim(), articles);

    // If LLM didn't produce citations, inject them
    if (parsed.citations.length === 0) {
      const injected = injectCitations(parsed.content, articles);
      return {
        content: injected.content,
        citations: injected.citations,
        key_figures: [],
        model_used: "hybrid",
      };
    }

    return {
      content: parsed.content,
      citations: parsed.citations,
      key_figures: [],
      model_used: "openclaw_gpt4o",
    };
  } catch (err) {
    log.error("LLM summarization failed, falling back to rule-based", {
      error: (err as Error).message,
      eventId: event.id,
    });

    const fallback = generateRuleBasedSummary(event, articles);
    return {
      content: fallback.content,
      citations: fallback.citations,
      key_figures: fallback.key_figures,
      model_used: "rule_based",
    };
  }
}
