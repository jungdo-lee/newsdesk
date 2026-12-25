import type { NormalizedArticle } from "../shared/types.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("content-filter");

/**
 * Patterns that indicate promotional, review, or non-news content.
 * These are tested against article titles (case-insensitive).
 */
const PROMOTIONAL_TITLE_PATTERNS = [
  /\breview\s*\(\s*20\d{2}\s*\)/i,          // "review (2026)"
  /\bbest\s+\w+\s+accounts?\b/i,            // "best savings accounts"
  /\bbest\s+\w+\s+cards?\b/i,               // "best credit cards"
  /\bsponsored\b/i,                          // "sponsored"
  /\badvertisement\b/i,                      // "advertisement"
  /\bvs\.?\s+/i,                             // "X vs Y" comparison
  /\bhow\s+to\s+(open|get|apply|start)\b/i,  // "how to open an account"
  /\bpromo\s*code\b/i,                       // "promo code"
  /\bcoupon\b/i,                             // "coupon"
  /\baffiliate\b/i,                          // "affiliate"
];

/**
 * Filter out promotional/review/non-news articles.
 * Returns only articles that pass the filter.
 */
export function filterPromotionalContent(
  articles: NormalizedArticle[]
): NormalizedArticle[] {
  const filtered = articles.filter((article) => {
    const isPromotional = PROMOTIONAL_TITLE_PATTERNS.some((p) =>
      p.test(article.title)
    );
    if (isPromotional) {
      log.info("Filtered promotional content", {
        title: article.title.slice(0, 80),
        sourceId: article.source_id,
      });
    }
    return !isPromotional;
  });

  if (filtered.length < articles.length) {
    log.info("Content filter applied", {
      before: articles.length,
      after: filtered.length,
      removed: articles.length - filtered.length,
    });
  }

  return filtered;
}
