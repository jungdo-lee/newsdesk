import { XMLParser } from "fast-xml-parser";
import type { RawArticle, SourceConfig } from "../../shared/types.js";
import { createLogger } from "../../shared/logger.js";
import {
  buildConditionalHeaders,
  extractConditionalHeaders,
  isNotModified,
} from "./conditional-request.js";

const log = createLogger("rss-fetcher");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
});

interface RssItem {
  title?: string;
  link?: string;
  description?: string;
  pubDate?: string;
  "dc:date"?: string;
  guid?: string | { "#text": string };
  author?: string;
  "dc:creator"?: string;
  category?: string | string[];
}

interface AtomEntry {
  title?: string | { "#text": string };
  link?: { "@_href": string } | { "@_href": string }[];
  summary?: string;
  content?: string | { "#text": string };
  published?: string;
  updated?: string;
  id?: string;
  author?: { name?: string };
  category?: { "@_term": string } | { "@_term": string }[];
}

export async function fetchRss(source: SourceConfig): Promise<RawArticle[]> {
  const headers = buildConditionalHeaders(source.id);

  const response = await fetch(source.url, { headers });

  if (isNotModified(response)) {
    log.info("Source not modified", { sourceId: source.id });
    return [];
  }

  if (!response.ok) {
    throw new Error(`RSS fetch failed: ${response.status} ${response.statusText}`);
  }

  extractConditionalHeaders(source.id, response);

  const xml = await response.text();
  const parsed = parser.parse(xml);

  // RSS 2.0
  if (parsed.rss?.channel) {
    const items: RssItem[] = Array.isArray(parsed.rss.channel.item)
      ? parsed.rss.channel.item
      : parsed.rss.channel.item
        ? [parsed.rss.channel.item]
        : [];
    return items.map((item) => rssItemToArticle(item, source));
  }

  // Atom
  if (parsed.feed?.entry) {
    const entries: AtomEntry[] = Array.isArray(parsed.feed.entry)
      ? parsed.feed.entry
      : [parsed.feed.entry];
    return entries.map((entry) => atomEntryToArticle(entry, source));
  }

  log.warn("Unknown feed format", { sourceId: source.id });
  return [];
}

function rssItemToArticle(item: RssItem, source: SourceConfig): RawArticle {
  const guid = typeof item.guid === "object" ? item.guid["#text"] : item.guid;
  return {
    source_id: source.id,
    external_id: guid ?? item.link ?? item.title ?? "",
    title: item.title ?? "",
    url: item.link ?? "",
    body: item.description ?? "",
    published_at: item.pubDate ?? item["dc:date"] ?? new Date().toISOString(),
    topic: source.topics[0],
    author: item.author ?? item["dc:creator"],
  };
}

function atomEntryToArticle(entry: AtomEntry, source: SourceConfig): RawArticle {
  const title = typeof entry.title === "object" ? entry.title["#text"] : entry.title;
  const link = Array.isArray(entry.link)
    ? entry.link[0]?.["@_href"]
    : entry.link?.["@_href"];
  const content = typeof entry.content === "object" ? entry.content["#text"] : entry.content;

  return {
    source_id: source.id,
    external_id: entry.id ?? link ?? title ?? "",
    title: title ?? "",
    url: link ?? "",
    body: content ?? entry.summary ?? "",
    published_at: entry.published ?? entry.updated ?? new Date().toISOString(),
    topic: source.topics[0],
    author: entry.author?.name,
  };
}
