# Tarjimon

Xitoy ↔ O'zbek real-time chat ilovasi. Ikki suhbatdosh o'z ona tilida yozadi va
suhbatdoshining xabarini o'z tilida ko'radi — tarjima jarayoni ko'rinmaydi.

**Holat: Faza 0 (poydevor) tugadi.** Tarjima hali ulanmagan — matn o'zgarishsiz
o'tadi, lekin butun oqim (kesh → glossariy → LLM) uchun protokol va joylar tayyor.

---

## Nima ishlaydi

| | |
|---|---|
| ✅ | Fastify REST API + `ws` WebSocket server |
| ✅ | PostgreSQL 16 sxemasi + node-pg-migrate migratsiyalari |
| ✅ | Auth: invite code + 30 kunlik JWT (SMS yo'q) |
| ✅ | Real-time chat: yuborish, qabul qilish, typing, ping/pong |
| ✅ | Original xabar darhol yetkaziladi (`pending`), tarjima keyin ustiga tushadi |
| ✅ | Offline navbat uchun `client_msg_id` dublikat himoyasi |
| ✅ | Redis (presence + Faza 1 keshi uchun) — yiqilsa server ishlashda davom etadi |
| ✅ | Docker Compose (postgres + redis + migrate + api) |
| ✅ | 39 tekshiruvli end-to-end smoke test |
| ⬜ | Tarjima (Faza 1) — `server/src/translate/index.js` ichida stub turibdi |
| ⬜ | Mobil ilova (Faza 2) — Expo React Native |

---

## Papka tuzilishi

```
server/
  src/
    index.js              — kirish nuqtasi, graceful shutdown
    config.js             — barcha env sozlamalari
    db.js, redis.js       — ulanishlar
    auth.js               — invite code + JWT
    routes/               — REST: health, auth, conversations
    services/             — biznes logika: conversations, messages
    ws/                   — WebSocket server + ulanishlar hub'i
    translate/            — tarjima pipeline (Faza 0 da stub)
    lib/                  — xatoliklar, rate limit
  db/                     — node-pg-migrate migratsiyalari
  scripts/smoke.mjs       — end-to-end test
docker-compose.yml
.env.example
```

---

## Ishga tushirish

### Docker bilan (tavsiya etiladi)

```bash
cp .env.example .env
# JWT_SECRET ni almashtiring: openssl rand -hex 32
docker compose up -d --build

curl http://localhost:8080/health
```

`migrate` servisi API'dan oldin avtomatik ishlaydi va migratsiyalarni bajaradi.

### Lokal (Docker'siz)

```bash
cd server
npm install

export DATABASE_URL="postgres://tarjimon:tarjimon@localhost:5432/tarjimon"
export JWT_SECRET="dev-secret"
npm run migrate up
npm run dev
```

### Testni ishga tushirish

Server ishlab turganda:

```bash
cd server && npm run smoke
```

---

## API

### REST

| Metod | Yo'l | Izoh |
|---|---|---|
| `GET` | `/health` | DB/Redis holati, onlayn ulanishlar soni |
| `POST` | `/auth/register` | `{display_name, native_lang}` → `{token, user}` |
| `GET` | `/me` | Joriy foydalanuvchi (Bearer token) |
| `POST` | `/auth/refresh` | Tokenni yangilash |
| `POST` | `/conversations/join` | `{invite_code}` → suhbat ochadi yoki mavjudini qaytaradi |
| `GET` | `/conversations` | Suhbatlar + oxirgi xabar + peer onlayn holati |
| `GET` | `/conversations/:id` | Ishtirokchilar |
| `GET` | `/conversations/:id/messages` | Tarix (`?before=&limit=`) |

Auth: `Authorization: Bearer <jwt>`.

### WebSocket

Ulanish: `ws://host:8080/ws?token=<jwt>` — token yaroqsiz bo'lsa socket
umuman ochilmaydi (HTTP 401 upgrade paytida).

**Client → Server**

```json
{"type":"message.send","conversation_id":"…","client_msg_id":"uuid","text":"这个价格能再便宜点吗？"}
{"type":"typing","conversation_id":"…"}
{"type":"message.retry","id":"…"}
{"type":"ping"}
```

**Server → Client**

```json
{"type":"connected","user":{…},"server_time":"…"}
{"type":"message.ack","client_msg_id":"uuid","id":"…","duplicate":false}
{"type":"message.new","id":"…","text_original":"…","text_display":null,"status":"pending"}
{"type":"message.translation.delta","id":"…","delta":"Bu narxni "}
{"type":"message.translation.done","id":"…","text_display":"…","note":null,"latency_ms":640}
{"type":"message.translation.failed","id":"…","error":"translation_failed"}
{"type":"typing","conversation_id":"…","user_id":"…"}
{"type":"pong","ts":1234567890}
{"type":"error","code":"rate_limited","message":"…"}
```

Server har 25 soniyada ping yuboradi; javob bermagan ulanish uziladi.
Klient tomonda eksponensial backoff bilan qayta ulanish kerak (1s, 2s, 4s, 8s, max 30s).

**Xabar oqimi.** `message.new` darhol keladi — qabul qiluvchi tilida matn hali
yo'q (`text_display: null`, `status: "pending"`). Tarjima tayyor bo'lgach
`delta` chunk'lari, so'ng `done` keladi. Yuboruvchining o'zi va bir xil tildagi
ishtirokchi darhol to'liq matnni ko'radi.

---

## Foydalanish oqimi

1. Har ikkala foydalanuvchi `/auth/register` orqali ro'yxatdan o'tadi va o'z
   `invite_code`'ini oladi.
2. Biri ikkinchisiga kodni beradi.
3. Ikkinchisi `POST /conversations/join {invite_code}` chaqiradi — suhbat ochiladi.
4. Ikkalasi `/ws` ga ulanadi va yozishadi.

---

## Faza 1 ga o'tish

Tarjima faqat **bitta modul** ichida: `server/src/translate/index.js`.
U yerda `translate()` funksiyasi bor va `onDelta` callback orqali streaming
qiladi — chaqiruvchi kod (`services/messages.js`) o'zgarmaydi.

Qo'shiladigan narsalar:
1. **Qatlam 1 — kesh.** `cacheKey()` va `normalizeForCache()` allaqachon yozilgan;
   Redis `GET`/`SETEX` va `translation_cache` jadvaliga yozish qoldi.
2. **Qatlam 2 — glossariy.** `glossary` jadvali to'ldirilgan (13 ta termin),
   matndan termin qidirib promptga qo'shish kerak.
3. **Qatlam 3 — LLM.** `TRANSLATION_PROVIDER=deepseek` qilinadi, `TRANSLATION_MODEL`
   env orqali model tanlanadi. Kontekst uchun oxirgi 6 xabar
   (`TRANSLATION_CONTEXT_MESSAGES`).

Spec 10.1 talabi bajarilgan: **model nomi hech qayerda hard-code qilinmagan** —
almashtirish faqat env o'zgarishi.

Xatolik boshqaruvi ham joyida: tarjima yiqilsa xabar `status: 'failed'` bo'ladi,
klientga `message.translation.failed` keladi, `message.retry` bilan qayta urinish
mumkin.

---

## Sozlamalar

Barcha env o'zgaruvchilari `.env.example` da izohlar bilan.

Eng muhimlari:

| O'zgaruvchi | Default | Izoh |
|---|---|---|
| `JWT_SECRET` | — | **Production'da albatta almashtiring** |
| `TRANSLATION_PROVIDER` | `none` | Faza 1 da `deepseek` / `qwen` |
| `TRANSLATION_MODEL` | `deepseek-v4-flash` | Model almashtirish shu yerda |
| `RATE_LIMIT_MESSAGES` | `20` | 10 soniyada nechta xabar |
| `MAX_MESSAGE_LENGTH` | `4000` | Belgilar soni |

---

## Deploy haqida eslatma

Spec 2-bo'limi bo'yicha: mobil ilova **hech qachon** LLM API'ga to'g'ridan-to'g'ri
murojaat qilmaydi — faqat shu serverga ulanadi. Server Singapur yoki Gonkongda
turishi kerak (Toshkent → Singapur ≈ 120–160 ms, Shanxay → Singapur ≈ 40–70 ms).
