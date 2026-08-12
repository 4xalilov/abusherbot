// Redis — Faza 0 da faqat presence uchun, Faza 1 da tarjima keshi ham shu yerda.
// Redis ishga tushmagan bo'lsa ham server ishlashi kerak: kesh majburiy emas.
import Redis from 'ioredis';
import { config } from './config.js';

let client = null;
let ready = false;

export function initRedis(logger) {
  client = new Redis(config.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    retryStrategy: (times) => Math.min(times * 500, 5_000),
  });

  client.on('ready', () => {
    ready = true;
    logger.info('Redis ulandi');
  });
  client.on('error', (err) => {
    ready = false;
    logger.warn({ err: err.message }, 'Redis xatosi — kesh vaqtincha o\'chirildi');
  });
  client.on('end', () => {
    ready = false;
  });

  client.connect().catch((err) => {
    logger.warn({ err: err.message }, 'Redis\'ga ulanib bo\'lmadi — keshsiz davom etamiz');
  });

  return client;
}

export function isRedisReady() {
  return ready;
}

// Redis yiqilsa ham chaqiruvchi kod buzilmasligi uchun barcha amallar "xavfsiz".
export async function safeRedis(fn, fallback = null) {
  if (!client || !ready) return fallback;
  try {
    return await fn(client);
  } catch {
    return fallback;
  }
}

export async function closeRedis() {
  if (client) {
    await client.quit().catch(() => {});
    client = null;
    ready = false;
  }
}
