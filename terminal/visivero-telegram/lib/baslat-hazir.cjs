'use strict';
// Tokeni tanimli ve henuz calismayan her botu KENDI AYRI izole Node penceresinde baslatir.
// Tokeni bos/ornek olan botlari atlar; calisan botlari cift baslatmaz; botlar-v1'e hic dokunmaz.
// Kullanim: node lib/baslat-hazir.cjs

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { isPidAlive } = require('./runner.cjs');

const ROOT = path.resolve(__dirname, '..');
const BOTS_DIR = path.join(ROOT, 'bots');
const CFG_DIR = path.join(ROOT, 'ayarlar');
const DATA_DIR = path.join(ROOT, 'data');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

const botKeys = fs.existsSync(BOTS_DIR)
  ? fs.readdirSync(BOTS_DIR).filter((f) => f.endsWith('.cjs')).map((f) => f.replace(/\.cjs$/, '')).sort()
  : [];

let started = 0;
let skipped = 0;

console.log('\n=== Izole Telegram Botlari Baslatici ===\n');
for (const key of botKeys) {
  const cfg = readJson(path.join(CFG_DIR, `${key}.json`));
  const token = String(cfg?.token || '').trim();
  if (!token || /BURAYA|TOKEN_YAZ/i.test(token)) {
    console.log(`[${key.padEnd(10)}] atlandi (token henuz girilmedi: ayarlar\\${key}.json)`);
    skipped++;
    continue;
  }

  const lock = readJson(path.join(DATA_DIR, key, 'bot.lock'));
  if (lock?.pid && isPidAlive(lock.pid)) {
    console.log(`[${key.padEnd(10)}] zaten calisiyor (PID ${lock.pid})`);
    continue;
  }

  // Her bot icin tamamen ayri pencere ve ayri Node sureci
  const child = spawn(
    'cmd.exe',
    ['/c', 'start', `Telegram Bot - ${key}`, 'cmd', '/k', 'node', path.join('bots', `${key}.cjs`)],
    { cwd: ROOT, detached: true, stdio: 'ignore' },
  );
  child.unref();
  console.log(`[${key.padEnd(10)}] kendi ayri Node penceresinde baslatildi`);
  started++;
}

console.log(`\nOzet: ${started} bot baslatildi, ${skipped} bot token bekliyor.\n`);
