import type { NormalizedArticle } from "../shared/types.js";

export type IssueType = "numeric_mismatch" | "unsupported_claim" | "date_inconsistency";

export interface FactIssue {
  type: IssueType;
  detail: string;
  severity: "low" | "medium" | "high";
}

export interface FactValidationResult {
  issues: FactIssue[];
  score: number; // 0-1, 1 = no issues
}

function extractNumbers(text: string): Map<string, string[]> {
  const numbers = new Map<string, string[]>();

  // Percentages
  const pctMatches = text.match(/[-+]?\d+(?:\.\d+)?%/g) ?? [];
  numbers.set("percentages", pctMatches);

  // Dollar amounts
  const amtMatches = text.match(/\$[\d,.]+(?:\s*(?:billion|million|trillion|B|M|T))?/gi) ?? [];
  numbers.set("amounts", amtMatches);

  // Plain numbers with context (e.g., "4.2 percent", "3.5 million")
  const plainMatches = text.match(/\d+(?:\.\d+)?\s*(?:percent|basis points|bps)/gi) ?? [];
  numbers.set("plain_numbers", plainMatches);

  return numbers;
}

function normalizeNumber(str: string): number | null {
  const cleaned = str.replace(/[$%,]/g, "").trim();
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

export function validateFacts(
  summaryContent: string,
  articles: NormalizedArticle[]
): FactValidationResult {
  const issues: FactIssue[] = [];
  const summaryNumbers = extractNumbers(summaryContent);
  const allArticleText = articles.map((a) => `${a.title} ${a.body}`).join(" ");
  const articleNumbers = extractNumbers(allArticleText);

  // Check percentages in summary exist in source articles
  for (const pct of summaryNumbers.get("percentages") ?? []) {
    const summaryVal = normalizeNumber(pct);
    if (summaryVal === null) continue;

    const articlePcts = articleNumbers.get("percentages") ?? [];
    const found = articlePcts.some((ap) => {
      const articleVal = normalizeNumber(ap);
      return articleVal !== null && Math.abs(articleVal - summaryVal) < 0.01;
    });

    if (!found) {
      issues.push({
        type: "numeric_mismatch",
        detail: `Percentage ${pct} in summary not found in source articles`,
        severity: "high",
      });
    }
  }

  // Check amounts
  for (const amt of summaryNumbers.get("amounts") ?? []) {
    const summaryVal = normalizeNumber(amt);
    if (summaryVal === null) continue;

    const articleAmts = articleNumbers.get("amounts") ?? [];
    const found = articleAmts.some((aa) => {
      const articleVal = normalizeNumber(aa);
      return articleVal !== null && Math.abs(articleVal - summaryVal) / Math.max(articleVal, 1) < 0.05;
    });

    if (!found) {
      issues.push({
        type: "numeric_mismatch",
        detail: `Amount ${amt} in summary not found in source articles`,
        severity: "medium",
      });
    }
  }

  // Check for date consistency
  const dateRe = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:,?\s+\d{4})?\b/gi;
  const summaryDates = summaryContent.match(dateRe) ?? [];
  for (const date of summaryDates) {
    if (!allArticleText.toLowerCase().includes(date.toLowerCase())) {
      issues.push({
        type: "date_inconsistency",
        detail: `Date "${date}" in summary not found in source articles`,
        severity: "medium",
      });
    }
  }

  // Score: penalize based on issues
  const highCount = issues.filter((i) => i.severity === "high").length;
  const medCount = issues.filter((i) => i.severity === "medium").length;
  const lowCount = issues.filter((i) => i.severity === "low").length;

  const penalty = highCount * 0.3 + medCount * 0.15 + lowCount * 0.05;
  const score = Math.max(0, 1 - penalty);

  return { issues, score };
}
