interface Bucket {
  tokens: number;
  lastRefill: number;
  maxTokens: number;
  refillRate: number; // tokens per ms
}

const buckets = new Map<string, Bucket>();

export function canProceed(sourceId: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  let bucket = buckets.get(sourceId);

  if (!bucket) {
    bucket = {
      tokens: maxRequests,
      lastRefill: now,
      maxTokens: maxRequests,
      refillRate: maxRequests / windowMs,
    };
    buckets.set(sourceId, bucket);
  }

  // Refill tokens
  const elapsed = now - bucket.lastRefill;
  bucket.tokens = Math.min(bucket.maxTokens, bucket.tokens + elapsed * bucket.refillRate);
  bucket.lastRefill = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return true;
  }

  return false;
}
