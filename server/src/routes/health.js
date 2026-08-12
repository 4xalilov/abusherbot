// Health check — Docker healthcheck va monitoring uchun.
import { query } from '../db.js';
import { isRedisReady } from '../redis.js';
import { onlineCount } from '../ws/hub.js';
import { config } from '../config.js';

export async function healthRoutes(fastify) {
  fastify.get('/health', async (_request, reply) => {
    let dbOk = false;
    try {
      await query('SELECT 1');
      dbOk = true;
    } catch {
      dbOk = false;
    }

    const ok = dbOk; // Redis majburiy emas — u faqat keshni tezlashtiradi
    reply.code(ok ? 200 : 503);
    return {
      ok,
      db: dbOk,
      redis: isRedisReady(),
      ws_online: onlineCount(),
      translation_provider: config.translation.provider,
      version: '0.1.0',
    };
  });
}
