import type { Citation } from "../shared/types.js";

export interface CitationCheckResult {
  totalSentences: number;
  citedSentences: number;
  coverage: number;
  uncitedSentences: string[];
  isComplete: boolean;
}

function splitSentences(text: string): string[] {
  // Split on sentence-ending punctuation, but not on decimals like "0.25"
  // Look for period/exclamation/question followed by space+uppercase or end of string
  const parts = text.split(/(?<=[.!?])\s+(?=[A-Z\[])/);
  // Also split if sentence ends with period at end of string
  return parts.length > 0 ? parts : [text];
}

export function checkCitations(content: string, citations: Citation[]): CitationCheckResult {
  const sentences = splitSentences(content);
  const citationRe = /\[\d+\]/;
  const uncitedSentences: string[] = [];

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (trimmed.length < 10) continue; // Skip very short fragments
    if (!citationRe.test(trimmed)) {
      uncitedSentences.push(trimmed);
    }
  }

  const totalSentences = sentences.filter((s) => s.trim().length >= 10).length;
  const citedSentences = totalSentences - uncitedSentences.length;
  const coverage = totalSentences > 0 ? citedSentences / totalSentences : 0;

  return {
    totalSentences,
    citedSentences,
    coverage,
    uncitedSentences,
    isComplete: uncitedSentences.length === 0 && citations.length > 0,
  };
}
