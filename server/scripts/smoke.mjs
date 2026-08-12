// Faza 0 uchun uchdan-uchgacha (end-to-end) tekshiruv.
// Ikkita foydalanuvchi yaratadi, suhbat ochadi, WebSocket orqali xabar almashadi
// va protokolning har bir bo'lagini tekshiradi.
//
// Ishlatish:  node scripts/smoke.mjs   (server allaqachon ishlab turgan bo'lishi kerak)
import WebSocket from 'ws';
import { randomUUID } from 'node:crypto';

const BASE = process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:8080';
const WS_BASE = BASE.replace(/^http/, 'ws');

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ✅ ${name}`);
  } else {
    failed += 1;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: response.status, body: json };
}

// WebSocket ulanib, kelgan barcha xabarlarni yig'ib boruvchi yordamchi.
function connect(token) {
  const socket = new WebSocket(`${WS_BASE}/ws?token=${encodeURIComponent(token)}`);
  const received = [];
  const waiters = [];

  socket.on('message', (raw) => {
    const payload = JSON.parse(raw.toString());
    received.push(payload);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      if (waiters[i].predicate(payload)) {
        waiters[i].resolve(payload);
        waiters.splice(i, 1);
      }
    }
  });

  return {
    socket,
    received,
    open: () =>
      new Promise((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
      }),
    send: (payload) => socket.send(JSON.stringify(payload)),
    // Berilgan shartga mos xabarni kutadi (allaqachon kelgan bo'lsa darhol qaytaradi).
    waitFor(predicate, timeoutMs = 5000) {
      const already = received.find(predicate);
      if (already) return Promise.resolve(already);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Kutilgan xabar kelmadi (${timeoutMs}ms)`)),
          timeoutMs,
        );
        waiters.push({
          predicate,
          resolve: (payload) => {
            clearTimeout(timer);
            resolve(payload);
          },
        });
      });
    },
    close: () => socket.close(),
  };
}

async function main() {
  console.log(`\nTarjimon Faza 0 — smoke test (${BASE})\n`);

  // --- 1. Health ---
  console.log('1. Health');
  const health = await api('/health');
  check('GET /health 200 qaytardi', health.status === 200, `status=${health.status}`);
  check('DB ulangan', health.body?.db === true);

  // --- 2. Ro'yxatdan o'tish ---
  console.log('\n2. Ro\'yxatdan o\'tish');
  const zh = await api('/auth/register', {
    method: 'POST',
    body: { display_name: '李伟', native_lang: 'zh' },
  });
  const uz = await api('/auth/register', {
    method: 'POST',
    body: { display_name: 'Alisher', native_lang: 'uz' },
  });
  check('Xitoylik user yaratildi', zh.status === 201, JSON.stringify(zh.body));
  check('O\'zbek user yaratildi', uz.status === 201, JSON.stringify(uz.body));
  check('Taklif kodi berildi', typeof zh.body?.user?.invite_code === 'string');
  check('Token berildi', typeof uz.body?.token === 'string');

  const badLang = await api('/auth/register', {
    method: 'POST',
    body: { display_name: 'X', native_lang: 'ru' },
  });
  check('Noto\'g\'ri til rad etildi', badLang.status === 400, `status=${badLang.status}`);

  const zhToken = zh.body.token;
  const uzToken = uz.body.token;

  // --- 3. Auth tekshiruvi ---
  console.log('\n3. Auth');
  const me = await api('/me', { token: uzToken });
  check('GET /me ishladi', me.status === 200 && me.body?.user?.native_lang === 'uz');
  const noAuth = await api('/me');
  check('Tokensiz 401', noAuth.status === 401, `status=${noAuth.status}`);

  // --- 4. Taklif kodi orqali suhbat ---
  console.log('\n4. Suhbat ochish');
  const join = await api('/conversations/join', {
    method: 'POST',
    token: uzToken,
    body: { invite_code: zh.body.user.invite_code },
  });
  check('Suhbat yaratildi', join.status === 201, JSON.stringify(join.body));
  const conversationId = join.body.conversation_id;

  const joinAgain = await api('/conversations/join', {
    method: 'POST',
    token: uzToken,
    body: { invite_code: zh.body.user.invite_code },
  });
  check(
    'Takroriy join yangi suhbat yaratmadi',
    joinAgain.status === 200 && joinAgain.body.conversation_id === conversationId,
  );

  const badCode = await api('/conversations/join', {
    method: 'POST',
    token: uzToken,
    body: { invite_code: 'YOQKODXX' },
  });
  check('Noto\'g\'ri kod 404', badCode.status === 404, `status=${badCode.status}`);

  // --- 5. WebSocket ---
  console.log('\n5. WebSocket ulanish');
  const badToken = connect('buzuq-token');
  const rejected = await new Promise((resolve) => {
    badToken.socket.once('error', () => resolve(true));
    badToken.socket.once('open', () => resolve(false));
  });
  check('Yaroqsiz token bilan ulanish rad etildi', rejected === true);

  const zhClient = connect(zhToken);
  const uzClient = connect(uzToken);
  await Promise.all([zhClient.open(), uzClient.open()]);
  check('Ikkala klient ulandi', true);

  await zhClient.waitFor((m) => m.type === 'connected');
  await uzClient.waitFor((m) => m.type === 'connected');
  check('"connected" xabari keldi', true);

  zhClient.send({ type: 'ping' });
  await zhClient.waitFor((m) => m.type === 'pong');
  check('ping -> pong ishladi', true);

  // --- 6. Xabar oqimi: zh -> uz ---
  console.log('\n6. Xabar oqimi (zh -> uz)');
  const clientMsgId = randomUUID();
  const zhText = '这个价格能再便宜点吗？';
  zhClient.send({
    type: 'message.send',
    conversation_id: conversationId,
    client_msg_id: clientMsgId,
    text: zhText,
  });

  const ack = await zhClient.waitFor((m) => m.type === 'message.ack');
  check('Yuboruvchi ack oldi', ack.client_msg_id === clientMsgId && Boolean(ack.id));

  const incoming = await uzClient.waitFor((m) => m.type === 'message.new');
  check('Qabul qiluvchiga xabar darhol yetdi', incoming.text_original === zhText);
  check('Original xabar "pending" holatda keldi', incoming.status === 'pending');
  check('text_display hali bo\'sh', incoming.text_display === null);

  const delta = await uzClient.waitFor((m) => m.type === 'message.translation.delta');
  check('Tarjima delta keldi', typeof delta.delta === 'string' && delta.delta.length > 0);

  const done = await uzClient.waitFor((m) => m.type === 'message.translation.done');
  check('Tarjima yakunlandi', done.id === ack.id);
  check(
    'Faza 0 da matn o\'zgarishsiz o\'tdi (tarjima hali yo\'q)',
    done.text_display === zhText,
    `keldi: ${done.text_display}`,
  );
  check('latency_ms qaytdi', typeof done.latency_ms === 'number');

  const senderEcho = zhClient.received.find((m) => m.type === 'message.new');
  check('Yuboruvchi ham o\'z xabarini ko\'rdi', senderEcho?.text_display === zhText);

  // --- 7. Teskari yo'nalish: uz -> zh ---
  console.log('\n7. Xabar oqimi (uz -> zh)');
  const uzText = 'Assalomu alaykum, narxlar ro\'yxatini yuboring';
  uzClient.send({
    type: 'message.send',
    conversation_id: conversationId,
    client_msg_id: randomUUID(),
    text: uzText,
  });
  const zhIncoming = await zhClient.waitFor(
    (m) => m.type === 'message.new' && m.text_original === uzText,
  );
  check('Xitoylik xabarni oldi', zhIncoming.source_lang === 'uz');
  await zhClient.waitFor(
    (m) => m.type === 'message.translation.done' && m.id === zhIncoming.id,
  );
  check('Teskari yo\'nalishda ham tarjima yakunlandi', true);

  // --- 8. Typing ---
  console.log('\n8. Typing');
  uzClient.send({ type: 'typing', conversation_id: conversationId });
  const typing = await zhClient.waitFor((m) => m.type === 'typing');
  check('Typing signali yetdi', typing.user_id === uz.body.user.id);

  // --- 9. Offline navbat: dublikat client_msg_id ---
  console.log('\n9. Dublikat himoyasi');
  zhClient.send({
    type: 'message.send',
    conversation_id: conversationId,
    client_msg_id: clientMsgId,
    text: zhText,
  });
  const dupAck = await zhClient.waitFor((m) => m.type === 'message.ack' && m.duplicate === true);
  check('Takroriy client_msg_id dublikat sifatida qaytdi', dupAck.id === ack.id);

  // --- 10. Xatoliklar ---
  console.log('\n10. Xatolik boshqaruvi');
  zhClient.send({ type: 'message.send', conversation_id: conversationId, text: '   ' });
  const emptyErr = await zhClient.waitFor((m) => m.type === 'error' && m.code === 'empty_text');
  check('Bo\'sh xabar rad etildi', Boolean(emptyErr));

  zhClient.send({ type: 'qandaydir.notogri', conversation_id: conversationId });
  const unknownErr = await zhClient.waitFor((m) => m.type === 'error' && m.code === 'unknown_type');
  check('Noma\'lum tur rad etildi', Boolean(unknownErr));

  const foreign = await api('/conversations/00000000-0000-0000-0000-000000000000/messages', {
    token: uzToken,
  });
  check('Begona suhbatga kirish taqiqlandi', foreign.status === 403, `status=${foreign.status}`);

  // --- 11. REST tarix ---
  console.log('\n11. REST tarix');
  const history = await api(`/conversations/${conversationId}/messages`, { token: uzToken });
  check('Tarix o\'qildi', history.status === 200);
  check('Ikkita xabar saqlangan', history.body?.messages?.length === 2,
    `soni=${history.body?.messages?.length}`);
  check(
    'Tarix eskidan yangiga tartiblangan',
    history.body?.messages?.[0]?.text_original === zhText,
  );
  check(
    'Tarixda tarjima matni bor',
    history.body?.messages?.[0]?.text_display === zhText,
  );

  const list = await api('/conversations', { token: zhToken });
  check('Suhbatlar ro\'yxati keldi', list.status === 200 && list.body.conversations.length === 1);
  check('Suhbatdosh onlayn ko\'rindi', list.body.conversations[0].peer.online === true);
  check('Oxirgi xabar ko\'rsatildi', Boolean(list.body.conversations[0].last_message));

  zhClient.close();
  uzClient.close();

  console.log(`\n${'─'.repeat(48)}`);
  console.log(`Natija: ${passed} o'tdi, ${failed} yiqildi`);
  console.log(`${'─'.repeat(48)}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('\nSmoke test yiqildi:', err);
  process.exit(1);
});
