// Oddiy sliding-window rate limiter (Faza 0 — xotirada).
// Faza 1 da Redis'ga ko'chadi, chunki bir nechta server instance bo'lishi mumkin.
import { config } from '../config.js';

const buckets = new Map(); // key -> number[] (timestamplar)

export function checkRateLimit(key) {
  const now = Date.now();
  const windowStart = now - config.rateLimitWindowMs;

  const hits = (buckets.get(key) ?? []).filter((ts) => ts > windowStart);
  if (hits.length >= config.rateLimitMessages) {
    buckets.set(key, hits);
    return { allowed: false, retryAfterMs: hits[0] + config.rateLimitWindowMs - now };
  }

  hits.push(now);
  buckets.set(key, hits);
  return { allowed: true, retryAfterMs: 0 };
}

// Vaqti o'tgan bucketlarni tozalash — xotira o'smasin.
export function startRateLimitCleanup() {
  const timer = setInterval(() => {
    const windowStart = Date.now() - config.rateLimitWindowMs;
    for (const [key, hits] of buckets) {
      const fresh = hits.filter((ts) => ts > windowStart);
      if (fresh.length === 0) buckets.delete(key);
      else buckets.set(key, fresh);
    }
  }, config.rateLimitWindowMs);
  timer.unref();
  return timer;
}
