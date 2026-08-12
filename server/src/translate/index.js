// Tarjima pipeline (spec 7-bo'lim).
//
// FAZA 0: bu yerda haqiqiy tarjima YO'Q — matn o'zgarishsiz qaytadi (engine: 'none').
// Maqsad: protokol va oqim to'liq ishlashi, Faza 1 da faqat shu modul ichi almashtirilishi.
//
// Faza 1 da qo'shiladi:
//   Qatlam 1 — Redis kesh (sha256(normalized + src + tgt))
//   Qatlam 2 — glossariy injeksiyasi
//   Qatlam 3 — LLM streaming (DeepSeek -> Qwen fallback)

import crypto from 'node:crypto';
import { config } from '../config.js';

// Kesh kaliti uchun normalizatsiya: ortiqcha bo'shliqlar, tinish belgilari, emoji olib tashlanadi.
export function normalizeForCache(text) {
  return text
    .toLowerCase()
    .normalize('NFKC')
    // emoji va boshqa piktogrammalar
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    // lotin, kirill, xitoy ieroglifi, raqam va bo'shliqdan boshqa hammasi
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cacheKey(text, srcLang, tgtLang) {
  const normalized = normalizeForCache(text);
  return crypto
    .createHash('sha256')
    .update(`${normalized}|${srcLang}|${tgtLang}`)
    .digest('hex');
}

/**
 * Matnni tarjima qiladi.
 *
 * @param {object} params
 * @param {string} params.text        — manba matn
 * @param {string} params.srcLang     — 'zh' | 'uz'
 * @param {string} params.tgtLang     — 'zh' | 'uz'
 * @param {Array}  [params.context]   — oxirgi xabarlar (Faza 1)
 * @param {(delta: string) => void} [params.onDelta] — streaming chunk callback
 * @returns {Promise<{text: string, engine: string, note: string|null, latencyMs: number}>}
 */
export async function translate({ text, srcLang, tgtLang, onDelta }) {
  const startedAt = Date.now();

  // Bir xil til bo'lsa tarjima kerak emas.
  if (srcLang === tgtLang) {
    onDelta?.(text);
    return { text, engine: 'passthrough', note: null, latencyMs: Date.now() - startedAt };
  }

  if (config.translation.provider === 'none') {
    // Faza 0: matn o'zgarishsiz o'tadi, lekin klient streaming oqimini ham sinab ko'rsin.
    onDelta?.(text);
    return { text, engine: 'none', note: null, latencyMs: Date.now() - startedAt };
  }

  // Faza 1 da bu yerga LLM chaqiruvi keladi.
  throw new Error(`Tarjima provayderi hali ulanmagan: ${config.translation.provider}`);
}
