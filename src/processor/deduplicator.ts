import { DEDUP_SIMILARITY_THRESHOLD } from "../shared/config.js";
import type { NormalizedArticle } from "../shared/types.js";
import { ArticleQueries } from "../db/queries.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("deduplicator");

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((t) => t.length > 2)
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export async function deduplicateWithDb(
  articles: NormalizedArticle[]
): Promise<NormalizedArticle[]> {
  if (articles.length === 0) return [];

  const queries = new ArticleQueries();

  // Stage 1: Exact hash dedup against DB
  const hashes = articles.map((a) => a.content_hash);
  const existingHashes = await queries.findByContentHashes(hashes);

  const afterHashDedup = articles.filter((a) => !existingHashes.has(a.content_hash));

  log.info("Hash dedup", {
    before: articles.length,
    after: afterHashDedup.length,
    removed: articles.length - afterHashDedup.length,
  });

  // Stage 2: In-batch Jaccard similarity dedup
  return deduplicateInBatch(afterHashDedup);
}

export function deduplicateInBatch(articles: NormalizedArticle[]): NormalizedArticle[] {
  if (articles.length <= 1) return articles;

  const tokenSets = articles.map((a) => tokenize(a.title + " " + a.body));
  const keep: boolean[] = new Array(articles.length).fill(true);

  for (let i = 0; i < articles.length; i++) {
    if (!keep[i]) continue;
    for (let j = i + 1; j < articles.length; j++) {
      if (!keep[j]) continue;
      const sim = jaccardSimilarity(tokenSets[i], tokenSets[j]);
      if (sim >= DEDUP_SIMILARITY_THRESHOLD) {
        // Keep the one with more content
        if (articles[j].body.length > articles[i].body.length) {
          keep[i] = false;
          break;
        } else {
          keep[j] = false;
        }
      }
    }
  }

  const result = articles.filter((_, i) => keep[i]);
  log.info("Jaccard dedup", {
    before: articles.length,
    after: result.length,
    removed: articles.length - result.length,
  });
  return result;
}
