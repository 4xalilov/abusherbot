// WebSocket server (spec 6-bo'lim).
// Ulanish: wss://api.domen.com/ws?token=<jwt>
import { WebSocketServer } from 'ws';
import { config } from '../config.js';
import { touchLastSeen, userFromToken } from '../auth.js';
import { checkRateLimit } from '../lib/rate-limit.js';
import { AppError } from '../lib/errors.js';
import { addSocket, removeSocket, closeAll, sendToUser } from './hub.js';
import { assertParticipant, getParticipants } from '../services/conversations.js';
import { createAndDeliver, retryTranslation } from '../services/messages.js';

export function attachWebSocket(fastify) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.wsMaxPayloadBytes });

  // Handshake: token tekshiruvi HTTP upgrade paytida bo'ladi —
  // yaroqsiz token bilan socket umuman ochilmaydi.
  fastify.server.on('upgrade', async (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      return rejectUpgrade(socket, 400, 'bad_request');
    }
    if (url.pathname !== '/ws') return rejectUpgrade(socket, 404, 'not_found');

    const token = url.searchParams.get('token');
    let user;
    try {
      user = await userFromToken(token);
    } catch {
      return rejectUpgrade(socket, 401, 'unauthorized');
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, user);
    });
    return undefined;
  });

  wss.on('connection', (ws, _request, user) => {
    ws.user = user;
    ws.isAlive = true;
    addSocket(user.id, ws);
    touchLastSeen(user.id).catch(() => {});

    fastify.log.info({ userId: user.id }, 'WS ulandi');

    send(ws, {
      type: 'connected',
      user: {
        id: user.id,
        display_name: user.display_name,
        native_lang: user.native_lang,
        invite_code: user.invite_code,
      },
      server_time: new Date().toISOString(),
    });

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (raw) => {
      handleMessage(fastify, ws, raw).catch((err) => {
        fastify.log.error({ err, userId: user.id }, 'WS xabarini qayta ishlashda xato');
        sendError(ws, err);
      });
    });

    ws.on('close', () => {
      removeSocket(user.id, ws);
      touchLastSeen(user.id).catch(() => {});
      fastify.log.info({ userId: user.id }, 'WS uzildi');
    });

    ws.on('error', (err) => {
      fastify.log.warn({ err: err.message, userId: user.id }, 'WS xatosi');
    });
  });

  // Har 25 soniyada ping — o'lik ulanishlar tozalanadi (spec 6-bo'lim).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, config.wsPingIntervalMs);
  heartbeat.unref();

  return {
    wss,
    async close() {
      clearInterval(heartbeat);
      closeAll();
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}

async function handleMessage(fastify, ws, raw) {
  let payload;
  try {
    payload = JSON.parse(raw.toString());
  } catch {
    return sendError(ws, new AppError('bad_json', 'JSON formati noto\'g\'ri', 400));
  }

  const { user } = ws;

  switch (payload.type) {
    case 'ping':
      return send(ws, { type: 'pong', ts: Date.now() });

    case 'message.send': {
      const limit = checkRateLimit(`msg:${user.id}`);
      if (!limit.allowed) {
        return sendError(
          ws,
          new AppError('rate_limited', `Juda tez yozyapsiz, ${Math.ceil(limit.retryAfterMs / 1000)}s kuting`, 429),
          payload.client_msg_id,
        );
      }

      const { message, duplicate } = await createAndDeliver({
        sender: user,
        conversationId: payload.conversation_id,
        clientMsgId: payload.client_msg_id,
        text: payload.text,
      });

      // Yuboruvchiga tasdiq: lokal (offline) xabarni server id'si bilan bog'lash uchun.
      return send(ws, {
        type: 'message.ack',
        client_msg_id: payload.client_msg_id ?? null,
        id: message.id,
        conversation_id: message.conversation_id,
        created_at: message.created_at,
        duplicate,
      });
    }

    case 'typing': {
      await assertParticipant(payload.conversation_id, user.id);
      const participants = await getParticipants(payload.conversation_id);
      for (const participant of participants) {
        if (participant.id === user.id) continue;
        sendToUser(participant.id, {
          type: 'typing',
          conversation_id: payload.conversation_id,
          user_id: user.id,
        });
      }
      return undefined;
    }

    case 'message.retry':
      await retryTranslation({ user, messageId: payload.id });
      return undefined;

    default:
      return sendError(ws, new AppError('unknown_type', `Noma'lum turdagi xabar: ${payload.type}`, 400));
  }
}

function send(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function sendError(ws, err, clientMsgId = null) {
  const isApp = err instanceof AppError;
  send(ws, {
    type: 'error',
    code: isApp ? err.code : 'internal_error',
    message: isApp ? err.message : 'Server xatosi',
    client_msg_id: clientMsgId,
  });
}

function rejectUpgrade(socket, statusCode, reason) {
  socket.write(`HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}
