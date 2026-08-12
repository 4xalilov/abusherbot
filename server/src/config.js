// Barcha sozlamalar shu yerda markazlashadi.
// MUHIM: spec 10.1 bo'yicha modelni almashtirish faqat env o'zgarishi bo'lishi kerak,
// shuning uchun model nomlari hech qayerda hard-code qilinmaydi.

function required(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || value === '') {
    throw new Error(`Majburiy env o'zgaruvchisi yo'q: ${name}`);
  }
  return value;
}

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) throw new Error(`${name} butun son bo'lishi kerak`);
  return parsed;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  host: process.env.HOST ?? '0.0.0.0',
  port: int('PORT', 8080),
  logLevel: process.env.LOG_LEVEL ?? 'info',

  databaseUrl: required('DATABASE_URL', 'postgres://tarjimon:tarjimon@localhost:5432/tarjimon'),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',

  // Auth — MVP uchun invite code + uzoq muddatli JWT (spec 4-bo'lim)
  jwtSecret: required('JWT_SECRET', 'dev-only-secret-almashtiring'),
  jwtTtlDays: int('JWT_TTL_DAYS', 30),

  // WebSocket
  wsPingIntervalMs: int('WS_PING_INTERVAL_MS', 25_000),
  wsMaxPayloadBytes: int('WS_MAX_PAYLOAD_BYTES', 32 * 1024),
  maxMessageLength: int('MAX_MESSAGE_LENGTH', 4000),

  // Rate limit — Faza 0 da xotirada, Faza 1 da Redis'ga ko'chadi
  rateLimitMessages: int('RATE_LIMIT_MESSAGES', 20),
  rateLimitWindowMs: int('RATE_LIMIT_WINDOW_MS', 10_000),

  // Tarjima — Faza 1 da ishlatiladi, hozir faqat o'qib qo'yiladi
  translation: {
    provider: process.env.TRANSLATION_PROVIDER ?? 'none',
    model: process.env.TRANSLATION_MODEL ?? 'deepseek-v4-flash',
    fallbackModel: process.env.TRANSLATION_FALLBACK_MODEL ?? 'qwen3.5-flash',
    timeoutMs: int('TRANSLATION_TIMEOUT_MS', 8000),
    contextMessages: int('TRANSLATION_CONTEXT_MESSAGES', 6),
    cacheTtlSeconds: int('TRANSLATION_CACHE_TTL_SECONDS', 60 * 60 * 24 * 30),
  },
};

export const LANGS = ['uz', 'zh'];
