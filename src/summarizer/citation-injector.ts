import type { Citation, NormalizedArticle } from "../shared/types.js";

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2)
  );
}

function overlapScore(sentenceTokens: Set<string>, articleTokens: Set<string>): number {
  if (sentenceTokens.size === 0) return 0;
  let matches = 0;
  for (const token of sentenceTokens) {
    if (articleTokens.has(token)) matches++;
  }
  return matches / sentenceTokens.size;
}

export function findBestMatchingArticle(
  sentence: string,
  articles: NormalizedArticle[]
): { article: NormalizedArticle; score: number } | null {
  const sentenceTokens = tokenize(sentence);
  let best: { article: NormalizedArticle; score: number } | null = null;

  for (const article of articles) {
    const articleTokens = tokenize(`${article.title} ${article.body}`);
    const score = overlapScore(sentenceTokens, articleTokens);
    if (!best || score > best.score) {
      best = { article, score };
    }
  }

  return best && best.score > 0.1 ? best : null;
}

export function injectCitations(
  text: string,
  articles: NormalizedArticle[]
): { content: string; citations: Citation[] } {
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  const citations: Citation[] = [];
  const usedUrls = new Set<string>();
  let citationIdx = 0;

  const annotatedSentences = sentences.map((sentence) => {
    // Skip if already has a citation marker
    if (/\[\d+\]/.test(sentence)) return sentence;

    const match = findBestMatchingArticle(sentence, articles);
    if (!match) return sentence;

    let existingCitation = citations.find((c) => c.url === match.article.url);
    if (!existingCitation) {
      citationIdx++;
      existingCitation = {
        idx: citationIdx,
        title: match.article.title,
        url: match.article.url,
      };
      citations.push(existingCitation);
      usedUrls.add(match.article.url);
    }

    return sentence.trimEnd().replace(/([.!?]+)$/, ` [${existingCitation.idx}]$1`);
  });

  return {
    content: annotatedSentences.join(" ").trim(),
    citations,
  };
}

export function extractQuote(articleBody: string, maxLength = 150): string | undefined {
  const sentences = articleBody.match(/[^.!?]+[.!?]+/g);
  if (!sentences || sentences.length === 0) return undefined;

  const meaningful = sentences.find((s) => s.trim().length > 30);
  if (!meaningful) return undefined;

  const trimmed = meaningful.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) + "..." : trimmed;
}
