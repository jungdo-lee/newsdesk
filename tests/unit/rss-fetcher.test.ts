import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchRss } from "../../src/collector/sources/rss-fetcher.js";
import type { SourceConfig } from "../../src/shared/types.js";

const rssFixture = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Test Feed</title>
    <item>
      <title>Fed Raises Rates</title>
      <link>https://example.com/article1</link>
      <description>The Federal Reserve raised interest rates.</description>
      <pubDate>Thu, 15 Jun 2024 10:00:00 GMT</pubDate>
      <guid>article-1</guid>
      <author>John Doe</author>
    </item>
    <item>
      <title>Markets React</title>
      <link>https://example.com/article2</link>
      <description>Stock markets reacted to the Fed decision.</description>
      <pubDate>Thu, 15 Jun 2024 11:00:00 GMT</pubDate>
      <guid>article-2</guid>
    </item>
  </channel>
</rss>`;

const atomFixture = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <entry>
    <title>Atom Article</title>
    <link href="https://example.com/atom1"/>
    <id>atom-1</id>
    <summary>Atom content here.</summary>
    <published>2024-06-15T10:00:00Z</published>
  </entry>
</feed>`;

const source: SourceConfig = {
  id: "test-rss",
  name: "Test RSS",
  type: "rss",
  url: "https://example.com/feed.xml",
  schedule: "normal",
  priority: 1,
  topics: ["test"],
  enabled: true,
};

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("rss-fetcher", () => {
  it("should parse RSS 2.0 feed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(rssFixture, { status: 200 })
    );

    const articles = await fetchRss(source);
    expect(articles).toHaveLength(2);
    expect(articles[0].title).toBe("Fed Raises Rates");
    expect(articles[0].external_id).toBe("article-1");
    expect(articles[0].source_id).toBe("test-rss");
  });

  it("should parse Atom feed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(atomFixture, { status: 200 })
    );

    const articles = await fetchRss(source);
    expect(articles).toHaveLength(1);
    expect(articles[0].title).toBe("Atom Article");
    expect(articles[0].external_id).toBe("atom-1");
  });

  it("should return empty array for 304 Not Modified", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 304 })
    );

    const articles = await fetchRss(source);
    expect(articles).toHaveLength(0);
  });

  it("should throw on HTTP error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Not Found", { status: 404 })
    );

    await expect(fetchRss(source)).rejects.toThrow("RSS fetch failed");
  });
});
