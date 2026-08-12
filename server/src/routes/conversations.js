// Suhbat va xabar route'lari.
import { authenticate } from '../auth.js';
import {
  joinByInviteCode,
  listConversations,
  assertParticipant,
  getParticipants,
} from '../services/conversations.js';
import { listMessages, serializeForViewer } from '../services/messages.js';
import { isOnline } from '../ws/hub.js';

export async function conversationRoutes(fastify) {
  fastify.addHook('preHandler', authenticate);

  // Suhbatlar ro'yxati (chat ro'yxati ekrani).
  fastify.get('/conversations', async (request) => {
    const rows = await listConversations(request.user.id);
    const viewerLang = request.user.native_lang;

    return {
      conversations: rows.map((row) => ({
        id: row.id,
        created_at: row.created_at,
        peer: {
          id: row.peer_id,
          display_name: row.peer_display_name,
          native_lang: row.peer_native_lang,
          last_seen_at: row.peer_last_seen_at,
          online: isOnline(row.peer_id),
        },
        last_message: row.last_message_id
          ? {
              id: row.last_message_id,
              text_original: row.last_message_text_original,
              text_display:
                viewerLang === 'uz' ? row.last_message_text_uz : row.last_message_text_zh,
              status: row.last_message_status,
              created_at: row.last_message_at,
            }
          : null,
      })),
    };
  });

  // Taklif kodi orqali suhbatga qo'shilish.
  fastify.post('/conversations/join', async (request, reply) => {
    const result = await joinByInviteCode(request.user, request.body?.invite_code);
    reply.code(result.created ? 201 : 200);
    return {
      conversation_id: result.conversation_id,
      created: result.created,
      peer: result.peer,
    };
  });

  // Xabarlar tarixi. `before` — sahifalash uchun (eski xabarlarni yuklash).
  fastify.get('/conversations/:id/messages', async (request) => {
    const { id } = request.params;
    const rows = await listMessages(id, request.user.id, {
      before: request.query?.before,
      limit: request.query?.limit,
    });
    return { messages: rows.map((row) => serializeForViewer(row, request.user.native_lang)) };
  });

  // Suhbat ishtirokchilari.
  fastify.get('/conversations/:id', async (request) => {
    const { id } = request.params;
    await assertParticipant(id, request.user.id);
    return { id, participants: await getParticipants(id) };
  });
}
