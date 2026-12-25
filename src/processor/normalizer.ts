import type { RawArticle, NormalizedArticle } from "../shared/types.js";
import { MAX_ARTICLE_AGE_DAYS } from "../shared/config.js";

const HTML_TAG_RE = /<[^>]*>/g;
const WHITESPACE_RE = /\s+/g;
const SPECIAL_CHARS_RE = /&(?:amp|lt|gt|quot|#39|nbsp);/g;

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

function stripHtml(text: string): string {
  return text
    .replace(HTML_TAG_RE, " ")
    .replace(SPECIAL_CHARS_RE, (m) => HTML_ENTITIES[m] ?? m)
    .replace(WHITESPACE_RE, " ")
    .trim();
}

function normalizeDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return new Date().toISOString();
    return d.toISOString();
  } catch {
    return new Date().toISOString();
  }
}

export async function computeContentHash(content: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(content.toLowerCase());
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function normalizeArticle(raw: RawArticle): Promise<NormalizedArticle> {
  const title = stripHtml(raw.title);
  const body = stripHtml(raw.body ?? "");
  const contentHash = await computeContentHash(title + body);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + MAX_ARTICLE_AGE_DAYS * 24 * 60 * 60 * 1000);

  return {
    id: crypto.randomUUID(),
    source_id: raw.source_id,
    external_id: raw.external_id ?? "",
    content_hash: contentHash,
    title,
    body,
    url: raw.url,
    published_at: normalizeDate(raw.published_at),
    collected_at: now.toISOString(),
    topic: raw.topic ?? "general",
    language: raw.language ?? "en",
    expires_at: expiresAt.toISOString(),
  };
}

export async function normalizeArticles(raws: RawArticle[]): Promise<NormalizedArticle[]> {
  return Promise.all(raws.map(normalizeArticle));
}
