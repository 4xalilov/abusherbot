/* eslint-disable camelcase */
// Boshlang'ich glossariy — spec 13-bo'limidagi test jumlalarini qoplaydigan minimal to'plam.
// Faza 3 da admin panel orqali kengaytiriladi.

exports.shorthands = undefined;

const TERMS = [
  ['鞋底', 'poyabzal tagligi', 'aynan "taglik", "podoshva" emas', 'poyabzal'],
  ['鞋面', 'poyabzal yuzasi', null, 'poyabzal'],
  ['码', "o'lcham", "poyabzal o'lchami: 几号鞋 -> nechanchi o'lcham", 'poyabzal'],
  ['起订量', 'minimal buyurtma miqdori', 'MOQ', 'savdo'],
  ['发货', "jo'natish", null, 'logistika'],
  ['运费', 'yetkazib berish narxi', null, 'logistika'],
  ['海运', 'dengiz yo\'li bilan tashish', null, 'logistika'],
  ['空运', 'havo yo\'li bilan tashish', null, 'logistika'],
  ['样品', 'namuna', null, 'savdo'],
  ['批发价', 'ulgurji narx', null, 'savdo'],
  ['双', 'juft', "o'lchov birligi", 'general'],
  ['元', 'yuan', 'valyuta — aynan saqlanadi', 'general'],
  ['亲', 'aka', 'onlayn savdo jargoni, murojaat', 'savdo'],
];

exports.up = async (pgm) => {
  for (const [zh, uz, note, domain] of TERMS) {
    await pgm.db.query(
      `INSERT INTO glossary (term_zh, term_uz, note, domain)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [zh, uz, note, domain],
    );
  }
};

exports.down = (pgm) => {
  pgm.sql('DELETE FROM glossary');
};
