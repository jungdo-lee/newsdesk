import type { NormalizedArticle, SummaryStatus, KeyFigure, ModelUsed } from "../shared/types.js";
import {
  CONFIDENCE_BASE,
  CONFIDENCE_MULTI_SOURCE_BONUS,
  CONFIDENCE_CITATION_COMPLETE_BONUS,
  CONFIDENCE_KEY_FIGURES_BONUS,
  CONFIDENCE_OFFICIAL_SOURCE_BONUS,
  CONFIDENCE_RULE_BASED_PENALTY,
  CONFIDENCE_SINGLE_SOURCE_PENALTY,
  MIN_CONFIDENCE_CONFIRMED,
  OFFICIAL_SOURCE_IDS,
} from "../shared/config.js";
import { checkCitations, type CitationCheckResult } from "./citation-checker.js";
import { validateFacts, type FactValidationResult } from "./fact-validator.js";
import type { Citation } from "../shared/types.js";

export interface QualityAssessment {
  citationCheck: CitationCheckResult;
  factValidation: FactValidationResult;
  confidence: number;
  status: SummaryStatus;
  breakdown: {
    base: number;
    multiSourceBonus: number;
    citationCompleteBonus: number;
    keyFiguresBonus: number;
    officialSourceBonus: number;
    ruleBasedPenalty: number;
    singleSourcePenalty: number;
  };
}

function hasMultipleSources(articles: NormalizedArticle[]): boolean {
  const sources = new Set(articles.map((a) => a.source_id));
  return sources.size >= 2;
}

function hasOfficialSource(articles: NormalizedArticle[]): boolean {
  return articles.some((a) => OFFICIAL_SOURCE_IDS.includes(a.source_id));
}

export function assessQuality(
  content: string,
  citations: Citation[],
  articles: NormalizedArticle[],
  keyFigures: KeyFigure[],
  modelUsed: ModelUsed = "openclaw_gpt4o"
): QualityAssessment {
  const citationCheck = checkCitations(content, citations);
  const factValidation = validateFacts(content, articles);

  const multiSourceBonus = hasMultipleSources(articles) ? CONFIDENCE_MULTI_SOURCE_BONUS : 0;
  const citationCompleteBonus = citationCheck.isComplete ? CONFIDENCE_CITATION_COMPLETE_BONUS : 0;
  const keyFiguresBonus = keyFigures.length > 0 ? CONFIDENCE_KEY_FIGURES_BONUS : 0;
  const officialSourceBonus = hasOfficialSource(articles) ? CONFIDENCE_OFFICIAL_SOURCE_BONUS : 0;

  // Penalties
  const ruleBasedPenalty = modelUsed === "rule_based" ? CONFIDENCE_RULE_BASED_PENALTY : 0;
  const singleSourcePenalty = !hasMultipleSources(articles) ? CONFIDENCE_SINGLE_SOURCE_PENALTY : 0;

  const breakdown = {
    base: CONFIDENCE_BASE,
    multiSourceBonus,
    citationCompleteBonus,
    keyFiguresBonus,
    officialSourceBonus,
    ruleBasedPenalty,
    singleSourcePenalty,
  };

  let confidence = CONFIDENCE_BASE + multiSourceBonus + citationCompleteBonus + keyFiguresBonus + officialSourceBonus
    - ruleBasedPenalty - singleSourcePenalty;

  // Penalize for fact validation issues
  const highIssues = factValidation.issues.filter((i) => i.severity === "high").length;
  if (highIssues > 0) {
    confidence -= highIssues * 0.15;
  }

  confidence = Math.max(0, Math.min(1, confidence));

  // Status determination
  // "hybrid" citations are injected by word overlap, so they do not prove the claim
  let status: SummaryStatus = "draft";
  if (
    confidence >= MIN_CONFIDENCE_CONFIRMED &&
    citationCheck.isComplete &&
    highIssues === 0 &&
    modelUsed !== "hybrid"
  ) {
    status = "confirmed";
  }

  return {
    citationCheck,
    factValidation,
    confidence,
    status,
    breakdown,
  };
}
