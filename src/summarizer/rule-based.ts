import type { Event, NormalizedArticle, Citation, KeyFigure } from "../shared/types.js";

interface RuleBasedResult {
  content: string;
  citations: Citation[];
  key_figures: KeyFigure[];
}

function makeCitation(article: NormalizedArticle, idx: number): Citation {
  return {
    idx,
    title: article.title,
    url: article.url,
  };
}

/**
 * Honest rule-based summarizer: uses only article titles and verified body excerpts.
 * Does NOT fabricate context, labels, or data points from entity extraction.
 */
export function generateRuleBasedSummary(
  event: Event,
  articles: NormalizedArticle[]
): RuleBasedResult {
  if (articles.length === 0) {
    return { content: event.title, citations: [], key_figures: [] };
  }

  const citations: Citation[] = [];
  const parts: string[] = [];

  // Use the primary article
  const primary = articles[0];
  citations.push(makeCitation(primary, 1));

  // If the article has substantial body (>200 chars), extract a lead sentence
  const body = primary.body?.trim() ?? "";
  const hasBody = body.length > 200;

  if (hasBody) {
    // Extract the first 1-2 complete sentences from body as lead
    const sentenceEnd = body.search(/[.!?]\s/);
    const lead = sentenceEnd > 30 && sentenceEnd < 500
      ? body.slice(0, sentenceEnd + 1)
      : body.slice(0, 300).replace(/\s+\S*$/, "...");
    parts.push(`${lead} [1]`);
  } else {
    // Title-only: report it honestly without fabrication
    parts.push(`${primary.title} [1]`);
  }

  // Add additional sources if available (up to 2 more)
  for (let i = 1; i < Math.min(articles.length, 3); i++) {
    const a = articles[i];
    const citIdx = citations.length + 1;
    citations.push(makeCitation(a, citIdx));

    const aBody = a.body?.trim() ?? "";
    if (aBody.length > 200) {
      const sentEnd = aBody.search(/[.!?]\s/);
      const excerpt = sentEnd > 30 && sentEnd < 500
        ? aBody.slice(0, sentEnd + 1)
        : aBody.slice(0, 200).replace(/\s+\S*$/, "...");
      parts.push(`${excerpt} [${citIdx}]`);
    } else {
      parts.push(`${a.title} [${citIdx}]`);
    }
  }

  // No key_figures for rule-based — entity extraction labels are unreliable
  return {
    content: parts.join(" "),
    citations,
    key_figures: [],
  };
}
