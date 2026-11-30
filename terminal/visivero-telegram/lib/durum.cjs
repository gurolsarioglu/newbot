'use strict';
// Tum izole botlarin calisma durumunu (PID, son tarama, gonderilen mesaj, hata) salt-okunur gosterir.
// Kullanim: node lib/durum.cjs

const fs = require('node:fs');
const path = require('node:path');
const { isPidAlive } = require('./runner.cjs');

const ROOT = path.resolve(__dirname, '..');
const BOTS_DIR = path.join(ROOT, 'bots');
const DATA_DIR = path.join(ROOT, 'data');
const CFG_DIR = path.join(ROOT, 'ayarlar');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

const botKeys = fs.existsSync(BOTS_DIR)
  ? fs.readdirSync(BOTS_DIR).filter((f) => f.endsWith('.cjs')).map((f) => f.replace(/\.cjs$/, '')).sort()
  : [];

console.log('\n=== Visivero Telegram Botlari Durumu ===\n');
if (!botKeys.length) {
  console.log('Hic bot dosyasi bulunamadi.');
  process.exit(0);
}

for (const key of botKeys) {
  const lock = readJson(path.join(DATA_DIR, key, 'bot.lock'));
  const st = readJson(path.join(DATA_DIR, key, 'status.json'));
  const cfg = readJson(path.join(CFG_DIR, `${key}.json`));
  const hasToken = Boolean(cfg?.token && !/BURAYA|TOKEN_YAZ/i.test(cfg.token));
  const hasChat = Boolean(Array.isArray(cfg?.chatId) ? cfg.chatId.length : String(cfg?.chatId || '').trim());
  const alive = Boolean(lock?.pid && isPidAlive(lock.pid));

  const stateLabel = alive
    ? (st?.paused ? 'DURAKLATILDI' : 'CALISIYOR')
    : 'KAPALI';

  console.log(`[${key}] ${stateLabel}${alive ? ` (PID ${lock.pid})` : ''}`);
  console.log(`  Ayar : token=${hasToken ? 'VAR' : 'YOK'} | chatId=${hasChat ? 'VAR' : 'OTOMATIK (/start beklenir)'}`);
  if (st) {
    console.log(`  Bot  : ${st.botUsername ? '@' + st.botUsername : '-'} | RAM: ${st.memMB || 0} MB | Kuyruk: ${st.queueLength || 0}`);
    console.log(`  Sayi : gonderilen=${st.totalSent || 0} | tekrar=${st.totalDeduped || 0} | filtre=${st.totalFiltered || 0} | hata=${st.totalErrors || 0}`);
    console.log(`  Zaman: sonTarama=${st.lastPollAt || '-'} | sonGonderim=${st.lastSentAt || '-'}`);
    if (st.lastError) console.log(`  Son hata: ${st.lastError}`);
  } else {
    console.log('  Durum: henuz calistirilmadi');
  }
  console.log('');
}
