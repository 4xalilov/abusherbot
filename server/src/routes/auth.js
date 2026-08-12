// Auth route'lari — ro'yxatdan o'tish va joriy foydalanuvchi.
import { authenticate, generateInviteCode, signToken } from '../auth.js';
import { query } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { LANGS } from '../config.js';

export async function authRoutes(fastify) {
  // Ro'yxatdan o'tish: ism + til. SMS yo'q (spec 4-bo'lim: MVP uchun invite code yetarli).
  fastify.post('/auth/register', async (request, reply) => {
    const displayName = String(request.body?.display_name ?? '').trim();
    const nativeLang = String(request.body?.native_lang ?? '').trim();

    if (displayName.length < 1 || displayName.length > 60) {
      throw badRequest('invalid_display_name', 'Ism 1–60 belgi bo\'lishi kerak');
    }
    if (!LANGS.includes(nativeLang)) {
      throw badRequest('invalid_native_lang', `Til faqat: ${LANGS.join(', ')}`);
    }

    // invite_code unikal — juda kam ehtimol bo'lsa-da to'qnashuvda qayta urinamiz.
    let user = null;
    for (let attempt = 0; attempt < 5 && !user; attempt += 1) {
      try {
        const { rows } = await query(
          `INSERT INTO users (display_name, native_lang, invite_code)
           VALUES ($1, $2, $3)
           RETURNING id, display_name, native_lang, invite_code, created_at`,
          [displayName, nativeLang, generateInviteCode()],
        );
        user = rows[0];
      } catch (err) {
        if (err.code !== '23505') throw err; // 23505 = unique_violation
      }
    }
    if (!user) throw badRequest('invite_code_collision', 'Taklif kodi yaratilmadi, qayta urinib ko\'ring');

    reply.code(201);
    return { token: signToken(user.id), user };
  });

  // Joriy foydalanuvchi — ilova ishga tushganda token hali amal qiladimi tekshiradi.
  fastify.get('/me', { preHandler: authenticate }, async (request) => ({ user: request.user }));

  // Tokenni yangilash (eskisi amal qilayotgan bo'lsa).
  fastify.post('/auth/refresh', { preHandler: authenticate }, async (request) => ({
    token: signToken(request.user.id),
    user: request.user,
  }));
}
