// Tarjimon API server — kirish nuqtasi.
import Fastify from 'fastify';
import { config } from './config.js';
import { closeDb, query } from './db.js';
import { initRedis, closeRedis } from './redis.js';
import { AppError } from './lib/errors.js';
import { startRateLimitCleanup } from './lib/rate-limit.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { conversationRoutes } from './routes/conversations.js';
import { attachWebSocket } from './ws/server.js';

const fastify = Fastify({
  logger: {
    level: config.logLevel,
    transport: config.env === 'development' ? { target: 'pino-pretty' } : undefined,
  },
  trustProxy: true,
});

// Barcha xatoliklar bir xil formatda qaytadi.
fastify.setErrorHandler((error, request, reply) => {
  if (error instanceof AppError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  if (error.validation) {
    return reply.code(400).send({ error: 'validation_error', message: error.message });
  }
  request.log.error({ err: error }, 'Kutilmagan xato');
  return reply.code(500).send({ error: 'internal_error', message: 'Server xatosi' });
});

await fastify.register(healthRoutes);
await fastify.register(authRoutes);
await fastify.register(conversationRoutes);

initRedis(fastify.log);
startRateLimitCleanup();

// Server ishga tushishidan oldin DB tayyorligini tekshiramiz —
// migratsiya bajarilmagan bo'lsa darhol tushunarli xato beramiz.
try {
  await query('SELECT 1 FROM users LIMIT 1');
} catch (err) {
  fastify.log.error(
    { err: err.message },
    'DB tayyor emas. Migratsiyani bajaring: npm run migrate up',
  );
  process.exit(1);
}

const ws = attachWebSocket(fastify);

await fastify.listen({ host: config.host, port: config.port });
fastify.log.info(
  `Tarjimon server ishga tushdi: http://${config.host}:${config.port} (ws: /ws)`,
);

// Toza to'xtash — Docker SIGTERM yuborganda ochiq ulanishlar yopiladi.
let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    fastify.log.info(`${signal} olindi — server to'xtatilmoqda`);
    try {
      await ws.close();
      await fastify.close();
      await closeRedis();
      await closeDb();
    } finally {
      process.exit(0);
    }
  });
}
