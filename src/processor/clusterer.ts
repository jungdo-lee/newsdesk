import { CLUSTER_TIME_WINDOW_HOURS, ENTITY_OVERLAP_THRESHOLD } from "../shared/config.js";
import type { Event, NormalizedArticle, ExtractedEntities } from "../shared/types.js";
import { EventQueries } from "../db/queries.js";
import { extractEntities } from "./entity-extractor.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("clusterer");

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function entitiesToTagSet(entities: ExtractedEntities): Set<string> {
  return new Set([
    ...entities.organizations,
    ...entities.indicators,
    ...entities.persons,
  ].map((t) => t.toLowerCase()));
}

function mergeEntityTags(existing: string[], incoming: ExtractedEntities): string[] {
  const all = new Set([
    ...existing,
    ...incoming.organizations,
    ...incoming.indicators,
    ...incoming.persons,
  ]);
  return [...all];
}

interface ClusterResult {
  event: Event;
  articleId: string;
  relevance: number;
  isNew: boolean;
}

export async function clusterArticles(
  articles: NormalizedArticle[]
): Promise<ClusterResult[]> {
  const eventQueries = new EventQueries();
  const recentEvents = await eventQueries.findRecent(CLUSTER_TIME_WINDOW_HOURS);
  const results: ClusterResult[] = [];

  for (const article of articles) {
    const articleEntities = extractEntities(`${article.title} ${article.body}`);
    const articleTags = entitiesToTagSet(articleEntities);

    let bestEvent: Event | null = null;
    let bestSimilarity = 0;

    // Compare with recent events using entity overlap
    for (const event of recentEvents) {
      const eventTags: string[] = JSON.parse(event.entity_tags ?? "[]");
      const eventTagSet = new Set(eventTags.map((t) => t.toLowerCase()));
      const similarity = jaccardSimilarity(articleTags, eventTagSet);
      if (similarity > bestSimilarity && similarity >= ENTITY_OVERLAP_THRESHOLD) {
        bestSimilarity = similarity;
        bestEvent = event;
      }
    }

    const now = new Date().toISOString();

    if (bestEvent) {
      // Merge into existing event
      const existingTags: string[] = JSON.parse(bestEvent.entity_tags ?? "[]");
      const mergedTags = mergeEntityTags(existingTags, articleEntities);

      bestEvent.article_count += 1;
      bestEvent.window_end = now;
      bestEvent.updated_at = now;
      bestEvent.entity_tags = JSON.stringify(mergedTags);

      await eventQueries.update(bestEvent);
      await eventQueries.insertEventArticle({
        event_id: bestEvent.id,
        article_id: article.id,
        relevance: bestSimilarity,
      });

      results.push({
        event: bestEvent,
        articleId: article.id,
        relevance: bestSimilarity,
        isNew: false,
      });

      log.info("Article merged into event", {
        articleId: article.id,
        eventId: bestEvent.id,
        relevance: bestSimilarity,
      });
    } else {
      // Create new event
      const entityTags = [
        ...articleEntities.organizations,
        ...articleEntities.indicators,
        ...articleEntities.persons,
      ];

      const newEvent: Event = {
        id: crypto.randomUUID(),
        title: article.title,
        topic: article.topic,
        entity_tags: JSON.stringify(entityTags),
        window_start: article.published_at,
        window_end: now,
        article_count: 1,
        created_at: now,
        updated_at: now,
      };

      await eventQueries.insert(newEvent);
      await eventQueries.insertEventArticle({
        event_id: newEvent.id,
        article_id: article.id,
        relevance: 1.0,
      });

      recentEvents.push(newEvent); // available for next articles in batch

      results.push({
        event: newEvent,
        articleId: article.id,
        relevance: 1.0,
        isNew: true,
      });

      log.info("New event created", { articleId: article.id, eventId: newEvent.id });
    }
  }

  return results;
}
