/* eslint-disable camelcase */
// Boshlang'ich sxema — spec 5-bo'limidagi jadvallar.

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql('CREATE EXTENSION IF NOT EXISTS pgcrypto');

  pgm.sql(`
    CREATE TABLE users (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      display_name  TEXT NOT NULL,
      native_lang   TEXT NOT NULL CHECK (native_lang IN ('uz','zh')),
      invite_code   TEXT UNIQUE,
      created_at    TIMESTAMPTZ DEFAULT now(),
      last_seen_at  TIMESTAMPTZ
    );
  `);

  pgm.sql(`
    CREATE TABLE conversations (
      id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at  TIMESTAMPTZ DEFAULT now()
    );
  `);

  pgm.sql(`
    CREATE TABLE participants (
      conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
      user_id         UUID REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (conversation_id, user_id)
    );
  `);

  pgm.sql(`
    CREATE TABLE messages (
      id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id  UUID REFERENCES conversations(id) ON DELETE CASCADE,
      sender_id        UUID REFERENCES users(id),
      client_msg_id    TEXT,                       -- offline navbat uchun idempotentlik kaliti
      source_lang      TEXT NOT NULL,              -- 'zh' yoki 'uz'
      text_original    TEXT NOT NULL,
      text_zh          TEXT,                       -- xitoycha versiya
      text_uz          TEXT,                       -- o'zbekcha versiya
      translation_note TEXT,                       -- ixtiyoriy izoh (idioma, ohang)
      status           TEXT DEFAULT 'pending',     -- pending | done | failed
      engine           TEXT,                       -- 'cache' | 'deepseek-v4-flash' | ...
      latency_ms       INT,
      created_at       TIMESTAMPTZ DEFAULT now()
    );
  `);

  pgm.sql('CREATE INDEX idx_messages_conv ON messages(conversation_id, created_at DESC)');

  // Bir xil client_msg_id ikki marta kelsa (offline navbat qayta yuborsa) dublikat bo'lmasin.
  pgm.sql(`
    CREATE UNIQUE INDEX idx_messages_client_msg_id
      ON messages(sender_id, client_msg_id)
      WHERE client_msg_id IS NOT NULL;
  `);

  // Terminlar lug'ati: brend nomlari, mahsulot nomlari, o'lchov birliklari
  pgm.sql(`
    CREATE TABLE glossary (
      id       SERIAL PRIMARY KEY,
      term_zh  TEXT NOT NULL,
      term_uz  TEXT NOT NULL,
      note     TEXT,
      domain   TEXT DEFAULT 'general'
    );
  `);
  pgm.sql('CREATE UNIQUE INDEX idx_glossary_zh ON glossary(lower(term_zh))');

  // Tarjima keshi (Redis'dan tashqari doimiy nusxa)
  pgm.sql(`
    CREATE TABLE translation_cache (
      hash        TEXT PRIMARY KEY,   -- sha256(normalized_text + src + tgt)
      src_lang    TEXT,
      tgt_lang    TEXT,
      src_text    TEXT,
      tgt_text    TEXT,
      hit_count   INT DEFAULT 1,
      created_at  TIMESTAMPTZ DEFAULT now()
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql('DROP TABLE IF EXISTS translation_cache');
  pgm.sql('DROP TABLE IF EXISTS glossary');
  pgm.sql('DROP TABLE IF EXISTS messages');
  pgm.sql('DROP TABLE IF EXISTS participants');
  pgm.sql('DROP TABLE IF EXISTS conversations');
  pgm.sql('DROP TABLE IF EXISTS users');
};
