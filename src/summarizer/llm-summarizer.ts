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
        `[Article ${i + 1}] Title: ${a.title}\nURL: ${a.url}\nContent: ${a.body.slice(0, 2000)}`
    )
    .join("\n\n");

  return `You are an economic news analyst. Summarize the following event based ONLY on the provided articles.

EVENT: ${event.title}
TOPIC: ${event.topic}

ARTICLES:
${articleContext}

RULES:
1. Write a concise 2-4 sentence summary.
2. EVERY sentence must cite at least one article using [Article N] format.
3. Include specific numbers, percentages, or data points.
4. Do NOT add information not found in the articles.
5. Identify 1-3 key figures. The value must be ONLY the number and unit (e.g., "$4.24B", "15%").
6. Tone must be strictly objective, formal, and third-person. 
7. DO NOT address the reader.
9. NO EMOJIS.
10. If the provided article content is insufficient, summarize only what is available in the title. Do NOT ask for more information.
11. Focus on the core subject of the TITLE. Ignore unrelated introductory marketing or market sentiment paragraphs.

FORMAT:
KEY FIGURES:
- [Label]: [Value]

SUMMARY:
[Your summary here]`;
}

function isPotentialHallucination(text: string): boolean {
  const prohibitedPatterns = [
    "죄송", "미안", "✨",
    "I'm sorry", "As an AI", "Could you", "paste the text",
    "안녕하세요", "반갑습니다"
  ];

  const textLower = text.toLowerCase();

  // 1. Check for prohibited patterns/emojis
  if (prohibitedPatterns.some((p) => textLower.includes(p.toLowerCase())) ||
    /[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}]/u.test(text)) {
    return true;
  }

  // 2. Check for first/second person pronouns (objective news analysis shouldn't have these)
  // "us" is matched in lowercase only, so "US" (the country) is allowed
  if (/^sure\b/i.test(text) || /\b(I|me|my|you|your|we|our)\b/i.test(text) || /\bus\b/.test(text)) {
    return true;
  }

  // 3. Check for typical LLM "helpful assistant" phrases or questions
  // Allow ? in titles/long sentences, but reject short standalone questions
  if (text.includes("?") && (text.length < 100 || text.indexOf("?") < 20)) {
    return true;
  }

  return false;
}

function parseLLMResponse(
  text: string,
  articles: NormalizedArticle[]
): { content: string; citations: Citation[]; key_figures: KeyFigure[] } {
  // 1. Extract Key Figures
  const keyFigures: KeyFigure[] = [];
  const keyFiguresMatch = text.match(/KEY FIGURES:([\s\S]*?)(?=SUMMARY:|$)/i);
  if (keyFiguresMatch) {
    const lines = keyFiguresMatch[1].split("\n");

    // Labels and values that indicate boilerplate meta content
    const metaLabelPatterns = [
      /read\s*time/i, /reading\s*time/i, /publication/i, /publish/i,
      /estimated/i, /date/i, /year/i, /length/i, /content\s*length/i,
      /avoidance/i, /analysis\s*(length|subject)/i, /ticker/i,
    ];
    const metaValuePatterns = [
      /^\d+\s*min/i,        // "2 min"
      /^20\d\d$/,           // "2026"
      /^\d+\s*feet$/i,      // "10 feet"
      /^(january|february|march|april|may|june|july|august|september|october|november|december)/i,
      /^none/i,
    ];

    for (const line of lines) {
      const parts = line.replace(/^- /, "").split(":");
      if (parts.length >= 2) {
        const label = parts[0].trim();
        let cleanValue = parts.slice(1).join(":").replace(/\[Article\s+\d+\]/gi, "").trim();

        // Skip meta/boilerplate labels and values
        if (metaLabelPatterns.some(p => p.test(label))) continue;
        if (metaValuePatterns.some(p => p.test(cleanValue))) continue;

        // Trim long non-numeric values to first number-ish token
        if (cleanValue.length > 20) {
          const numMatch = cleanValue.match(/(\$[\d.,]+[BKMT%]?|\d+[.,]?\d*\s*[%BKMT]?)/i);
          if (numMatch) cleanValue = numMatch[0];
          else continue; // skip if no number found and value is too long
        }

        if (cleanValue && cleanValue.length >= 1 && cleanValue.length < 30) {
          keyFigures.push({
            label,
            value: cleanValue,
            unit: "",
          });

        }
      }
    }
  }

  // 2. Extract and clean up Summary Content
  let content = text;
  if (text.includes("SUMMARY:")) {
    const parts = text.split(/SUMMARY:/i);
    content = parts[parts.length - 1].trim();
  } else if (keyFiguresMatch) {
    // If no SUMMARY: tag but KEY FIGURES: was present, take everything after the key figures match
    content = text.replace(/KEY FIGURES:[\s\S]*?(\n\n|$)/i, "").trim();
  }

  // Final cleanup of any leading/trailing markers
  content = content.replace(/^(SUMMARY|KEY FIGURES):/gim, "").trim();

  // 3. Extract Citations
  const citations: Citation[] = [];
  const citationRe = /\[Article\s+(\d+)\]/g;
  let match;

  while ((match = citationRe.exec(content)) !== null) {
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

  // 4. Normalize citation markers to [N] format
  for (const citation of citations) {
    const originalIdx = articles.findIndex((a) => a.url === citation.url) + 1;
    content = content.replaceAll(`[Article ${originalIdx}]`, `[${citation.idx}]`);
  }

  return { content, citations, key_figures: keyFigures.slice(0, 3) };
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

  // Guard: Lowered threshold but still need some content or a substantial title
  const totalBodyLength = articles.reduce((sum, a) => sum + (a.body?.length || 0), 0);
  const totalTitleLength = articles.reduce((sum, a) => sum + (a.title?.length || 0), 0);

  if (totalBodyLength < 10 && totalTitleLength < 20) {
    log.warn("Article content too sparse for LLM, falling back to rule-based", {
      eventId: event.id,
      bodyLen: totalBodyLength,
      titleLen: totalTitleLength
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

    // Detect Hallucination: Conversational tone, addressing user, or asking questions
    if (isPotentialHallucination(parsed.content)) {
      log.warn("Detected potential hallucination/conversational response from LLM", {
        content: parsed.content,
        eventId: event.id,
      });
      throw new Error("Invalid LLM response: hallucination detected");
    }

    // If LLM didn't produce citations, inject them
    if (parsed.citations.length === 0) {
      const injected = injectCitations(parsed.content, articles);
      return {
        content: injected.content,
        citations: injected.citations,
        key_figures: parsed.key_figures,
        model_used: "hybrid",
      };
    }

    return {
      content: parsed.content,
      citations: parsed.citations,
      key_figures: parsed.key_figures,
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
