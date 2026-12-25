export interface ConditionalHeaders {
  etag?: string;
  lastModified?: string;
}

const cache = new Map<string, ConditionalHeaders>();

export function buildConditionalHeaders(sourceId: string): Record<string, string> {
  const cached = cache.get(sourceId);
  if (!cached) return {};

  const headers: Record<string, string> = {};
  if (cached.etag) {
    headers["If-None-Match"] = cached.etag;
  }
  if (cached.lastModified) {
    headers["If-Modified-Since"] = cached.lastModified;
  }
  return headers;
}

export function extractConditionalHeaders(sourceId: string, response: Response): void {
  const etag = response.headers.get("ETag");
  const lastModified = response.headers.get("Last-Modified");

  if (etag || lastModified) {
    cache.set(sourceId, {
      etag: etag ?? undefined,
      lastModified: lastModified ?? undefined,
    });
  }
}

export function isNotModified(response: Response): boolean {
  return response.status === 304;
}
