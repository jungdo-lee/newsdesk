import type { NormalizedArticle } from "../shared/types.js";
import { createLogger } from "../shared/logger.js";

const log = createLogger("content-enricher");

const MIN_BODY_LENGTH = 200;
const FETCH_TIMEOUT_MS = 8_000;
const CONCURRENCY_LIMIT = 5;

// Patterns that indicate meta/boilerplate content rather than article body
const BOILERPLATE_PATTERNS = [
    /^\s*\d+\s+min\s+(read|ago)\s*$/i,           // "2 min read"
    /^\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d+/i, // date headers
    /^\s*advertisement\s*$/i,
    /^\s*sign\s+in\s*$/i,
    /^\s*subscribe\s*$/i,
    /^\s*follow\s+us\s*$/i,
    /^\s*share\s+(this|article)\s*$/i,
    /^\s*(related|trending|more)\s+(articles?|stories|news)\s*$/i,
];

function removeBoilerplateTags(html: string): string {
    return html
        .replace(/<(nav|header|footer|aside|figure|figcaption|noscript|iframe|form|button|svg)[^>]*>[\s\S]*?<\/\1>/gi, " ")
        .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
}

function htmlToText(html: string): string {
    return html
        .replace(/<\/p>/gi, " \n")
        .replace(/<\/li>/gi, " \n")
        .replace(/<br\s*\/?>/gi, " \n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/[ \t]+/g, " ")
        .trim();
}

// Score a text block by how much real content it has
function contentScore(text: string): number {
    const lines = text.split("\n").map(l => l.trim()).filter(l => l.length > 0);
    const boilerplateCount = lines.filter(l =>
        BOILERPLATE_PATTERNS.some(p => p.test(l))
    ).length;
    const longLines = lines.filter(l => l.length > 80).length;
    return longLines - boilerplateCount;
}

function extractArticleText(html: string): string {
    const cleaned = removeBoilerplateTags(html);

    const candidates: string[] = [];

    // 1. <article> tag
    const articleMatch = cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
    if (articleMatch) candidates.push(htmlToText(articleMatch[1]));

    // 2. <div> with article/content/story in class or id
    const contentDivMatches = cleaned.matchAll(
        /<div[^>]+(?:class|id)="[^"]*(?:article|content|story|body|text|post)[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
    );
    for (const m of contentDivMatches) candidates.push(htmlToText(m[1]));

    // 3. <main>
    const mainMatch = cleaned.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
    if (mainMatch) candidates.push(htmlToText(mainMatch[1]));

    // 4. All paragraphs concatenated
    const paragraphs = [...cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
        .map(m => htmlToText(m[1]))
        .filter(t => t.length > 40)
        .join(" ");
    if (paragraphs) candidates.push(paragraphs);

    // Pick highest scoring candidate
    let best = "";
    let bestScore = -Infinity;
    for (const c of candidates) {
        const score = contentScore(c);
        if (score > bestScore) {
            bestScore = score;
            best = c;
        }
    }

    // Remove boilerplate lines from the best candidate
    const lines = best
        .split("\n")
        .map(l => l.trim())
        .filter(l => l.length > 0 && !BOILERPLATE_PATTERNS.some(p => p.test(l)));

    return lines.join(" ").replace(/\s+/g, " ").slice(0, 3000);
}

/**
 * Resolve Google News redirect URLs to actual article URLs.
 * Google News RSS provides URLs like news.google.com/rss/articles/ENCODED
 * that redirect (302) to the real article URL.
 */
async function resolveRedirectUrl(url: string): Promise<string> {
    if (!url.includes("news.google.com/rss/articles/")) {
        return url;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            redirect: "follow",
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; NewsBot/1.0)",
            },
        });
        // response.url is the final URL after redirects
        return response.url || url;
    } catch {
        return url;
    } finally {
        clearTimeout(timer);
    }
}

async function fetchArticleBody(url: string): Promise<{ body: string; resolvedUrl?: string }> {
    const resolvedUrl = await resolveRedirectUrl(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
        const response = await fetch(resolvedUrl, {
            signal: controller.signal,
            headers: {
                "User-Agent": "Mozilla/5.0 (compatible; NewsBot/1.0)",
                "Accept": "text/html,application/xhtml+xml",
                "Accept-Language": "en-US,en;q=0.9",
            },
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.includes("text/html")) {
            throw new Error(`Unexpected content-type: ${contentType}`);
        }

        const html = await response.text();
        return {
            body: extractArticleText(html),
            resolvedUrl: resolvedUrl !== url ? resolvedUrl : undefined,
        };
    } finally {
        clearTimeout(timer);
    }
}

async function runWithConcurrency<T>(
    items: T[],
    fn: (item: T) => Promise<T>,
    limit: number
): Promise<T[]> {
    const results: T[] = [];
    let idx = 0;

    async function worker() {
        while (idx < items.length) {
            const current = idx++;
            results[current] = await fn(items[current]);
        }
    }

    const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
    await Promise.all(workers);
    return results;
}

export async function enrichArticleBodies(
    articles: NormalizedArticle[]
): Promise<NormalizedArticle[]> {
    const needsEnrichment = articles.filter(
        (a) => (a.body?.length ?? 0) < MIN_BODY_LENGTH && a.url
    );

    if (needsEnrichment.length === 0) return articles;

    log.info("Starting content enrichment", { count: needsEnrichment.length });

    const enriched = await runWithConcurrency(
        needsEnrichment,
        async (article) => {
            try {
                const result = await fetchArticleBody(article.url);
                const updated = { ...article };

                if (result.resolvedUrl) {
                    updated.url = result.resolvedUrl;
                }

                if (result.body.length > article.body.length) {
                    log.info("Enriched article body", {
                        title: article.title.slice(0, 50),
                        before: article.body.length,
                        after: result.body.length,
                        urlResolved: !!result.resolvedUrl,
                    });
                    updated.body = result.body;
                }

                return updated;
            } catch (err) {
                log.warn("Failed to enrich article", {
                    url: article.url,
                    error: (err as Error).message,
                });
            }
            return article;
        },
        CONCURRENCY_LIMIT
    );

    const enrichedById = new Map(enriched.map((a) => [a.id, a]));
    return articles.map((a) => enrichedById.get(a.id) ?? a);
}
