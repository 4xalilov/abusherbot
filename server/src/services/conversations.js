// Suhbatlar bilan ishlash logikasi.
import { query, withTransaction } from '../db.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';

// Foydalanuvchi shu suhbat ishtirokchisimi? Har bir amaldan oldin tekshiriladi.
export async function assertParticipant(conversationId, userId) {
  const { rows } = await query(
    'SELECT 1 FROM participants WHERE conversation_id = $1 AND user_id = $2',
    [conversationId, userId],
  );
  if (rows.length === 0) {
    throw forbidden('not_participant', 'Siz bu suhbat ishtirokchisi emassiz');
  }
}

export async function getParticipants(conversationId) {
  const { rows } = await query(
    `SELECT u.id, u.display_name, u.native_lang
     FROM participants p
     JOIN users u ON u.id = p.user_id
     WHERE p.conversation_id = $1`,
    [conversationId],
  );
  return rows;
}

// Ikki kishilik suhbat: agar allaqachon mavjud bo'lsa, yangisini yaratmaymiz.
export async function findDirectConversation(userAId, userBId) {
  const { rows } = await query(
    `SELECT p1.conversation_id AS id
     FROM participants p1
     JOIN participants p2 ON p1.conversation_id = p2.conversation_id
     WHERE p1.user_id = $1 AND p2.user_id = $2
     LIMIT 1`,
    [userAId, userBId],
  );
  return rows[0] ?? null;
}

// Invite code orqali suhbatga qo'shilish (spec 4-bo'lim: MVP auth = invite code).
export async function joinByInviteCode(currentUser, inviteCode) {
  const code = String(inviteCode ?? '').trim().toUpperCase();
  if (!code) throw badRequest('invalid_invite_code', 'Taklif kodi bo\'sh');

  const { rows } = await query(
    'SELECT id, display_name, native_lang FROM users WHERE invite_code = $1',
    [code],
  );
  const other = rows[0];
  if (!other) throw notFound('invite_code_not_found', 'Bunday taklif kodi topilmadi');
  if (other.id === currentUser.id) {
    throw badRequest('self_invite', 'O\'zingiz bilan suhbat ocholmaysiz');
  }

  const existing = await findDirectConversation(currentUser.id, other.id);
  if (existing) return { conversation_id: existing.id, created: false, peer: other };

  const conversationId = await withTransaction(async (client) => {
    const created = await client.query(
      'INSERT INTO conversations DEFAULT VALUES RETURNING id',
    );
    const id = created.rows[0].id;
    await client.query(
      `INSERT INTO participants (conversation_id, user_id)
       VALUES ($1, $2), ($1, $3)`,
      [id, currentUser.id, other.id],
    );
    return id;
  });

  return { conversation_id: conversationId, created: true, peer: other };
}

// Suhbatlar ro'yxati + oxirgi xabar (chat ro'yxati ekrani uchun).
export async function listConversations(userId) {
  const { rows } = await query(
    `SELECT
       c.id,
       c.created_at,
       peer.id           AS peer_id,
       peer.display_name AS peer_display_name,
       peer.native_lang  AS peer_native_lang,
       peer.last_seen_at AS peer_last_seen_at,
       last_msg.id            AS last_message_id,
       last_msg.text_original AS last_message_text_original,
       last_msg.text_uz       AS last_message_text_uz,
       last_msg.text_zh       AS last_message_text_zh,
       last_msg.status        AS last_message_status,
       last_msg.created_at    AS last_message_at
     FROM participants me
     JOIN conversations c ON c.id = me.conversation_id
     JOIN participants other
       ON other.conversation_id = c.id AND other.user_id <> me.user_id
     JOIN users peer ON peer.id = other.user_id
     LEFT JOIN LATERAL (
       SELECT m.id, m.text_original, m.text_uz, m.text_zh, m.status, m.created_at
       FROM messages m
       WHERE m.conversation_id = c.id
       ORDER BY m.created_at DESC
       LIMIT 1
     ) last_msg ON true
     WHERE me.user_id = $1
     ORDER BY COALESCE(last_msg.created_at, c.created_at) DESC`,
    [userId],
  );
  return rows;
}
