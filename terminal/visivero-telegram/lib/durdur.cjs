'use strict';
// YALNIZCA visivero-telegram altindaki bot.lock dosyalarinda kayitli bot sureclerini durdurur.
// botlar-v1 veya bilgisayardaki diger Node sureclerine ASLA dokunmaz.
// Kullanim: node lib/durdur.cjs [m1] [m1-premium]  (arguman verilmezse tum visivero-telegram botlari)

const fs = require('node:fs');
const path = require('node:path');
const { isPidAlive } = require('./runner.cjs');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

const wanted = process.argv.slice(2);
const targets = wanted.length
  ? wanted
  : (fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter((d) => fs.statSync(path.join(DATA_DIR, d)).isDirectory()) : []);

if (!targets.length) {
  console.log('Durdurulacak calisan bot bulunamadi.');
  process.exit(0);
}

for (const key of targets) {
  const lockPath = path.join(DATA_DIR, key, 'bot.lock');
  if (!fs.existsSync(lockPath)) {
    console.log(`[${key}] zaten kapali.`);
    continue;
  }
  let lock;
  try { lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')); } catch { continue; }
  if (!lock?.pid || !isPidAlive(lock.pid)) {
    try { fs.unlinkSync(lockPath); } catch { }
    console.log(`[${key}] eski kilit temizlendi (zaten kapaliydi).`);
    continue;
  }
  try {
    process.kill(lock.pid, 'SIGTERM');
    console.log(`[${key}] durdurma sinyali gonderildi (PID ${lock.pid}).`);
  } catch (err) {
    console.log(`[${key}] durdurulamadi (PID ${lock.pid}): ${err.message}`);
  }
}
