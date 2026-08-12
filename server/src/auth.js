// Auth — MVP uchun SMS emas, invite code + uzoq muddatli JWT (spec 4-bo'lim).
// Foydalanuvchi ro'yxatdan o'tadi -> o'zining invite_code'ini oladi ->
// suhbatdoshga shu kodni beradi -> suhbatdosh kod orqali suhbat ochadi.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db.js';
import { unauthorized } from './lib/errors.js';

// Chalkashtiradigan belgilar (0/O, 1/I) olib tashlangan alifbo.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

export function generateInviteCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}

export function signToken(userId) {
  return jwt.sign({ sub: userId }, config.jwtSecret, {
    expiresIn: `${config.jwtTtlDays}d`,
  });
}

export function verifyToken(token) {
  try {
    return jwt.verify(token, config.jwtSecret);
  } catch {
    throw unauthorized('invalid_token', 'Token yaroqsiz yoki muddati tugagan');
  }
}

// Token -> foydalanuvchi. WebSocket handshake va REST ikkalasida ishlatiladi.
export async function userFromToken(token) {
  if (!token) throw unauthorized('no_token', 'Token yuborilmagan');
  const payload = verifyToken(token);
  const { rows } = await query(
    `SELECT id, display_name, native_lang, invite_code, created_at
     FROM users WHERE id = $1`,
    [payload.sub],
  );
  if (rows.length === 0) throw unauthorized('user_not_found', 'Foydalanuvchi topilmadi');
  return rows[0];
}

// Fastify preHandler: Authorization: Bearer <jwt>
export async function authenticate(request) {
  const header = request.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  request.user = await userFromToken(token);
}

export async function touchLastSeen(userId) {
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [userId]);
}
