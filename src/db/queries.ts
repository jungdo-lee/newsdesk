import { query } from "./pool.js";
import type {
  NormalizedArticle,
  Event,
  EventArticle,
  Summary,
  JobRun,
  SummaryStatus,
} from "../shared/types.js";

// ── Articles ──

export class ArticleQueries {
  async insertBatch(articles: NormalizedArticle[]): Promise<number> {
    if (articles.length === 0) return 0;

    const values: unknown[] = [];
    const rowPlaceholders: string[] = [];
    let paramIndex = 1;

    for (const a of articles) {
      rowPlaceholders.push(
        `($${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++}, $${paramIndex++})`
      );
      values.push(
        a.id,
        a.source_id,
        a.external_id,
        a.content_hash,
        a.title,
        a.body,
        a.url,
        a.published_at,
        a.collected_at,
        a.topic,
        a.language,
        a.etag ?? null,
        a.last_modified ?? null,
        a.expires_at
      );
    }

    const result = await query(
      `INSERT INTO articles
         (id, source_id, external_id, content_hash, title, body, url, published_at, collected_at, topic, language, etag, last_modified, expires_at)
       VALUES ${rowPlaceholders.join(", ")}
       ON CONFLICT (content_hash) DO NOTHING`,
      values
    );

    return result.rowCount ?? 0;
  }

  async findByContentHashes(hashes: string[]): Promise<Set<string>> {
    if (hashes.length === 0) return new Set();
    const result = await query<{ content_hash: string }>(
      `SELECT content_hash FROM articles WHERE content_hash = ANY($1::text[])`,
      [hashes]
    );
    return new Set(result.rows.map((r) => r.content_hash));
  }

  async findByIds(ids: string[]): Promise<NormalizedArticle[]> {
    if (ids.length === 0) return [];
    const result = await query<NormalizedArticle>(
      `SELECT * FROM articles WHERE id = ANY($1::uuid[])`,
      [ids]
    );
    return result.rows;
  }

  async deleteExpired(beforeDate: string): Promise<number> {
    const result = await query(
      `DELETE FROM articles WHERE collected_at < $1`,
      [beforeDate]
    );
    return result.rowCount ?? 0;
  }
}

// ── Events ──

export class EventQueries {
  async insert(event: Event): Promise<void> {
    await query(
      `INSERT INTO events
         (id, title, topic, entity_tags, window_start, window_end, article_count, created_at, updated_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (id) DO NOTHING`,
      [
        event.id,
        event.title,
        event.topic,
        event.entity_tags,
        event.window_start,
        event.window_end,
        event.article_count,
        event.created_at,
        event.updated_at,
        event.expires_at ?? null,
      ]
    );
  }

  async update(event: Event): Promise<void> {
    await query(
      `UPDATE events
       SET title = $1, article_count = $2, window_end = $3, entity_tags = $4, updated_at = $5
       WHERE id = $6::uuid`,
      [event.title, event.article_count, event.window_end, event.entity_tags, event.updated_at, event.id]
    );
  }

  async findRecent(withinHours: number): Promise<Event[]> {
    const cutoff = new Date(Date.now() - withinHours * 60 * 60 * 1000).toISOString();
    const result = await query<Event>(
      `SELECT * FROM events WHERE window_end > $1 ORDER BY window_end DESC`,
      [cutoff]
    );
    return result.rows;
  }

  async findById(id: string): Promise<Event | null> {
    const result = await query<Event>(
      `SELECT * FROM events WHERE id = $1::uuid`,
      [id]
    );
    return result.rows[0] ?? null;
  }

  async findByTopic(topic: string, limit: number): Promise<Event[]> {
    const result = await query<Event>(
      `SELECT * FROM events WHERE topic = $1 ORDER BY window_end DESC LIMIT $2`,
      [topic, limit]
    );
    return result.rows;
  }

  async findRecentAll(limit: number): Promise<Event[]> {
    const result = await query<Event>(
      `SELECT * FROM events ORDER BY window_end DESC LIMIT $1`,
      [limit]
    );
    return result.rows;
  }

  async deleteOrphans(): Promise<number> {
    const result = await query(
      `DELETE FROM events WHERE id NOT IN (SELECT DISTINCT event_id FROM event_articles)`
    );
    return result.rowCount ?? 0;
  }

  async insertEventArticle(ea: EventArticle): Promise<void> {
    await query(
      `INSERT INTO event_articles (event_id, article_id, relevance)
       VALUES ($1, $2, $3)
       ON CONFLICT (event_id, article_id) DO NOTHING`,
      [ea.event_id, ea.article_id, ea.relevance]
    );
  }

  async getArticleIdsForEvent(eventId: string): Promise<string[]> {
    const result = await query<{ article_id: string }>(
      `SELECT article_id FROM event_articles WHERE event_id = $1::uuid ORDER BY relevance DESC`,
      [eventId]
    );
    return result.rows.map((r) => r.article_id);
  }
}

// ── Summaries ──

export class SummaryQueries {
  async upsert(summary: Summary): Promise<void> {
    await query(
      `INSERT INTO summaries
         (id, event_id, version, content, citations, key_figures, confidence, status, model_used, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         content = EXCLUDED.content,
         citations = EXCLUDED.citations,
         key_figures = EXCLUDED.key_figures,
         confidence = EXCLUDED.confidence,
         status = EXCLUDED.status,
         model_used = EXCLUDED.model_used`,
      [
        summary.id,
        summary.event_id,
        summary.version,
        summary.content,
        summary.citations,
        summary.key_figures,
        summary.confidence,
        summary.status,
        summary.model_used,
        summary.created_at,
        summary.expires_at ?? null,
      ]
    );
  }

  async findConfirmedByEventId(eventId: string): Promise<Summary | null> {
    const result = await query<Summary>(
      `SELECT * FROM summaries WHERE event_id = $1::uuid AND status = 'confirmed' ORDER BY version DESC LIMIT 1`,
      [eventId]
    );
    return result.rows[0] ?? null;
  }

  async findLatestByEventId(eventId: string): Promise<Summary | null> {
    const result = await query<Summary>(
      `SELECT * FROM summaries WHERE event_id = $1::uuid ORDER BY version DESC LIMIT 1`,
      [eventId]
    );
    return result.rows[0] ?? null;
  }

  async getNextVersion(eventId: string): Promise<number> {
    const result = await query<{ max_ver: number | null }>(
      `SELECT MAX(version) AS max_ver FROM summaries WHERE event_id = $1::uuid`,
      [eventId]
    );
    return (result.rows[0]?.max_ver ?? 0) + 1;
  }

  async findLatestConfirmed(
    limit: number,
    topic?: string
  ): Promise<(Summary & { event_topic: string; event_title: string; article_count: number; window_end: string; entity_tags: string })[]> {
    if (topic) {
      const result = await query<Summary & { event_topic: string; event_title: string; article_count: number; window_end: string; entity_tags: string }>(
        `SELECT s.*, e.topic AS event_topic, e.title AS event_title, e.article_count, e.window_end, e.entity_tags
         FROM summaries s
         JOIN events e ON s.event_id = e.id
         WHERE s.status = 'confirmed' AND e.topic = $1
         ORDER BY s.created_at DESC
         LIMIT $2`,
        [topic, limit]
      );
      return result.rows;
    } else {
      const result = await query<Summary & { event_topic: string; event_title: string; article_count: number; window_end: string; entity_tags: string }>(
        `SELECT s.*, e.topic AS event_topic, e.title AS event_title, e.article_count, e.window_end, e.entity_tags
         FROM summaries s
         JOIN events e ON s.event_id = e.id
         WHERE s.status = 'confirmed'
         ORDER BY s.created_at DESC
         LIMIT $1`,
        [limit]
      );
      return result.rows;
    }
  }

  async updateStatus(id: string, status: SummaryStatus): Promise<void> {
    await query(
      `UPDATE summaries SET status = $1 WHERE id = $2::uuid`,
      [status, id]
    );
  }

  async deleteOrphans(): Promise<number> {
    const result = await query(
      `DELETE FROM summaries WHERE event_id NOT IN (SELECT id FROM events)`
    );
    return result.rowCount ?? 0;
  }
}

// ── Job Runs ──

export class JobRunQueries {
  async create(job: JobRun): Promise<void> {
    await query(
      `INSERT INTO job_runs
         (id, job_type, triggered_by, params, status, started_at, article_count, event_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        job.id,
        job.job_type,
        job.triggered_by,
        job.params ?? null,
        job.status,
        job.started_at,
        job.article_count,
        job.event_count,
      ]
    );
  }

  async complete(
    id: string,
    result: string,
    summaryIds: string[],
    articleCount: number,
    eventCount: number,
    durationMs: number
  ): Promise<void> {
    await query(
      `UPDATE job_runs
       SET status = 'completed', completed_at = $1, result = $2, summary_ids = $3, article_count = $4, event_count = $5, duration_ms = $6
       WHERE id = $7::uuid`,
      [new Date().toISOString(), result, summaryIds, articleCount, eventCount, durationMs, id]
    );
  }

  async fail(id: string, error: string, durationMs: number): Promise<void> {
    await query(
      `UPDATE job_runs
       SET status = 'failed', completed_at = $1, error_message = $2, duration_ms = $3
       WHERE id = $4::uuid`,
      [new Date().toISOString(), error, durationMs, id]
    );
  }

  async findRecent(limit: number): Promise<JobRun[]> {
    const result = await query<JobRun>(
      `SELECT * FROM job_runs ORDER BY started_at DESC LIMIT $1`,
      [limit]
    );
    return result.rows;
  }
}
