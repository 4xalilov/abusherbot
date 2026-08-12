// Xabar oqimi (spec 3-bo'lim: "Xabar oqimi zh -> uz").
//
// Muhim tamoyil: ORIGINAL xabar darhol yetkaziladi (status: pending),
// tarjima keyin ustiga tushadi. Foydalanuvchi kutib o'tirmaydi.

import { config } from '../config.js';
import { query } from '../db.js';
import { badRequest } from '../lib/errors.js';
import { sendToUser } from '../ws/hub.js';
import { translate } from '../translate/index.js';
import { assertParticipant, getParticipants } from './conversations.js';

const TEXT_COLUMN = { uz: 'text_uz', zh: 'text_zh' };

// Tarjima matnidan "[izoh: ...]" qatorini ajratib olamiz (system prompt 8-qoidasi).
export function extractNote(raw) {
  const match = raw.match(/\n\s*\[izoh:\s*([\s\S]+?)\]\s*$/i);
  if (!match) return { text: raw.trim(), note: null };
  return { text: raw.slice(0, match.index).trim(), note: match[1].trim() };
}

// Bitta xabarni ma'lum bir ko'ruvchi tili uchun tayyorlash.
export function serializeForViewer(row, viewerLang) {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    sender_id: row.sender_id,
    client_msg_id: row.client_msg_id,
    source_lang: row.source_lang,
    text_original: row.text_original,
    text_display: row[TEXT_COLUMN[viewerLang]] ?? null,
    note: row.translation_note ?? null,
    status: row.status,
    engine: row.engine,
    latency_ms: row.latency_ms,
    created_at: row.created_at,
  };
}

export async function listMessages(conversationId, userId, { before, limit = 50 } = {}) {
  await assertParticipant(conversationId, userId);
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

  const { rows } = await query(
    `SELECT * FROM messages
     WHERE conversation_id = $1
       AND ($2::timestamptz IS NULL OR created_at < $2)
     ORDER BY created_at DESC
     LIMIT $3`,
    [conversationId, before ?? null, safeLimit],
  );
  return rows.reverse(); // eskidan yangiga — klient shu tartibda kutadi
}

/**
 * Xabarni saqlaydi, darhol yetkazadi, so'ng tarjimani stream qiladi.
 * @returns {Promise<{message: object, duplicate: boolean}>}
 */
export async function createAndDeliver({ sender, conversationId, clientMsgId, text }) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw badRequest('empty_text', 'Xabar bo\'sh bo\'lishi mumkin emas');
  if (trimmed.length > config.maxMessageLength) {
    throw badRequest('text_too_long', `Xabar ${config.maxMessageLength} belgidan uzun`);
  }

  await assertParticipant(conversationId, sender.id);

  const sourceLang = sender.native_lang;
  const sourceColumn = TEXT_COLUMN[sourceLang];

  // Offline navbat qayta yuborsa dublikat yaratilmasin (client_msg_id unikal indeksi).
  const inserted = await query(
    `INSERT INTO messages
       (conversation_id, sender_id, client_msg_id, source_lang, text_original, ${sourceColumn}, status)
     VALUES ($1, $2, $3, $4, $5, $5, 'pending')
     ON CONFLICT (sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL DO NOTHING
     RETURNING *`,
    [conversationId, sender.id, clientMsgId ?? null, sourceLang, trimmed],
  );

  if (inserted.rows.length === 0) {
    // Ayni shu client_msg_id allaqachon saqlangan — qaytadan yuborilgan xabar.
    const { rows } = await query(
      'SELECT * FROM messages WHERE sender_id = $1 AND client_msg_id = $2',
      [sender.id, clientMsgId],
    );
    return { message: rows[0], duplicate: true };
  }

  let message = inserted.rows[0];
  const participants = await getParticipants(conversationId);

  // Qaysi tillarga tarjima kerak? (manba tilidan boshqa har bir ishtirokchi tili)
  const targetLangs = [
    ...new Set(participants.map((p) => p.native_lang).filter((lang) => lang !== sourceLang)),
  ];

  if (targetLangs.length === 0) {
    // Ikkala tomon bir tilda — tarjima kerak emas.
    const done = await query(
      `UPDATE messages SET status = 'done', engine = 'passthrough', latency_ms = 0
       WHERE id = $1 RETURNING *`,
      [message.id],
    );
    message = done.rows[0];
  }

  // 1-qadam: original xabarni DARHOL yetkazamiz.
  for (const participant of participants) {
    sendToUser(participant.id, {
      type: 'message.new',
      ...serializeForViewer(message, participant.native_lang),
    });
  }

  // 2-qadam: tarjima (fon rejimida — yuboruvchini kutkazmaymiz).
  for (const tgtLang of targetLangs) {
    const recipients = participants.filter((p) => p.native_lang === tgtLang);
    runTranslation({ message, sourceLang, tgtLang, recipients }).catch(() => {
      // runTranslation ichida allaqachon qayd etiladi va 'failed' yuboriladi.
    });
  }

  return { message, duplicate: false };
}

async function runTranslation({ message, sourceLang, tgtLang, recipients }) {
  const tgtColumn = TEXT_COLUMN[tgtLang];

  try {
    const result = await translate({
      text: message.text_original,
      srcLang: sourceLang,
      tgtLang,
      onDelta: (delta) => {
        for (const recipient of recipients) {
          sendToUser(recipient.id, {
            type: 'message.translation.delta',
            id: message.id,
            conversation_id: message.conversation_id,
            delta,
          });
        }
      },
    });

    const { text, note } = extractNote(result.text);

    const { rows } = await query(
      `UPDATE messages
       SET ${tgtColumn} = $2,
           translation_note = COALESCE($3, translation_note),
           status = 'done',
           engine = $4,
           latency_ms = $5
       WHERE id = $1
       RETURNING *`,
      [message.id, text, note, result.engine, result.latencyMs],
    );
    const updated = rows[0];

    for (const recipient of recipients) {
      sendToUser(recipient.id, {
        type: 'message.translation.done',
        id: updated.id,
        conversation_id: updated.conversation_id,
        text_display: text,
        note,
        engine: updated.engine,
        latency_ms: updated.latency_ms,
      });
    }
  } catch (err) {
    await query('UPDATE messages SET status = $2 WHERE id = $1', [message.id, 'failed']);
    for (const recipient of recipients) {
      sendToUser(recipient.id, {
        type: 'message.translation.failed',
        id: message.id,
        conversation_id: message.conversation_id,
        error: 'translation_failed',
        message: err.message,
      });
    }
    throw err;
  }
}

// Muvaffaqiyatsiz tarjimani qayta urinish (klientdagi "qayta urinish" tugmasi).
export async function retryTranslation({ user, messageId }) {
  const { rows } = await query('SELECT * FROM messages WHERE id = $1', [messageId]);
  const message = rows[0];
  if (!message) throw badRequest('message_not_found', 'Xabar topilmadi');

  await assertParticipant(message.conversation_id, user.id);

  const participants = await getParticipants(message.conversation_id);
  const targetLangs = [
    ...new Set(
      participants.map((p) => p.native_lang).filter((lang) => lang !== message.source_lang),
    ),
  ];

  await query('UPDATE messages SET status = $2 WHERE id = $1', [message.id, 'pending']);

  for (const tgtLang of targetLangs) {
    const recipients = participants.filter((p) => p.native_lang === tgtLang);
    runTranslation({ message, sourceLang: message.source_lang, tgtLang, recipients }).catch(
      () => {},
    );
  }
  return { ok: true };
}
