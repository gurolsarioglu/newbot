'use strict';
// Adim 12: Elektron mikroskobu — Neden IOSTUSDT 19:04 #S1 degil ama 21:02 #S1?
// Neden GRIFFAINUSDT 19:48 / TAUSDT 16:23 / FOLKSUSDT 23:56 #W1 degil?
// 1m, 5m, 15m, 1h, 4h, 1d TUM mum ve gostergelerini yan yana basar + onceki Visivero mesajlarini gosterir!

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

const byKey = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const k = m[1] + '|' + m[2];
  if (!byKey.has(k)) byKey.set(k, []);
  byKey.get(k).push(f);
}
const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: +k[8] || 0 });
function loadTf(sym, tf) {
  const map = new Map();
  for (const f of byKey.get(sym + '|' + tf) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  return [...map.values()].sort((a, b) => a.openTime - b.openTime);
}

// Tum hammer-pro mesajlarini sembole gore yukle
const refBySym = new Map();
const seen = new Set();
for (const line of fs.readFileSync(path.join(REF, 'hammer-pro.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  const raw = JSON.parse(line);
  if (seen.has(raw.id)) continue;
  seen.add(raw.id);
  const txt = raw.message.replace(/<[^>]*>/g, '');
  const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1];
  const dir = txt.startsWith('🟢') ? 'UP' : 'DN';
  const boost = (txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/) || [])[1];
  if (!refBySym.has(raw.symbol)) refBySym.set(raw.symbol, []);
  refBySym.get(raw.symbol).push({ t: Date.parse(raw.createdAt), at: raw.createdAt.slice(5, 19), st, dir, boost, txt });
}
for (const arr of refBySym.values()) arr.sort((a, b) => a.t - b.t);

function microscope(sym, isoTime, label) {
  const T = Date.parse(isoTime);
  console.log(`\n==================== ${label}: ${sym} @ ${isoTime} ====================`);
  // 1) Bu coinin bu zamandan onceki ve sonraki tum hammer-pro mesajlari (son 10 gun)
  const hist = (refBySym.get(sym) || []).filter((x) => Math.abs(x.t - T) <= 7 * 864e5);
  console.log(`  Visivero hammer-pro gecmisi (±7g, n=${hist.length}):`);
  for (const h of hist.slice(-10)) {
    const dtH = ((h.t - T) / 3600e3).toFixed(1);
    console.log(`    ${h.at} (${dtH.padStart(6)}h) ${h.st} ${h.dir} boost=${h.boost}%`);
  }
  const ever = (refBySym.get(sym) || []).length;
  console.log(`  Visivero hammer-pro toplam mesaj (tum zamanlar): ${ever}`);

  // 2) 1m mumlar & gostergeler (son 8 bar)
  const b1 = loadTf(sym, '1m');
  let i = b1.findIndex((b) => b.openTime === Math.floor(T / 60e3) * 60e3);
  if (i < 40) { console.log('  1m bar yok'); return; }
  const cl = b1.slice(0, i + 2).map((b) => b.close);
  const rsi = I.rsi(cl, 14), sma = I.sma(rsi, 14), sr = I.stochRsi(cl, 14, 14, 3, 3);
  const wt = I.waveTrend(b1.slice(0, i + 2), 10, 21, 4, 'first');
  const ema9 = I.ema(cl, 9, 'first'), dema9 = ema9.map((v, k) => 2 * v - I.ema(ema9, 9, 'first')[k]);
  console.log('  1m son 6 mum (t | o->c | chg% | rsi/sma | k/d | wt1/wt2 | qv$k | trades):');
  for (let k = i - 4; k <= i + 1 && k < b1.length; k++) {
    const b = b1[k];
    const chg = ((b.close - b.open) / b.open * 100).toFixed(2);
    const mark = k === i ? ' <<<' : '';
    console.log(`    ${new Date(b.openTime).toISOString().slice(11, 16)} | ${b.open}->${b.close} (${chg.padStart(6)}%) | R=${rsi[k]?.toFixed(1)}/S=${sma[k]?.toFixed(1)} | K=${sr.k[k]?.toFixed(0)}/D=${sr.d[k]?.toFixed(0)} | WT=${wt.wt1[k]?.toFixed(1)}/${wt.wt2[k]?.toFixed(1)} | $${(b.quoteVolume / 1e3).toFixed(0)}k tr=${b.trades}${mark}`);
  }

  // 3) Ust zaman dilimleri (5m, 15m, 1h, 4h, 1d)
  for (const tf of ['5m', '15m', '1h', '4h', '1d']) {
    const bt = loadTf(sym, tf);
    if (bt.length < 30) { console.log(`  ${tf.padEnd(3)}: cache yok (${bt.length})`); continue; }
    let j = -1;
    for (let k = bt.length - 1; k >= 0; k--) if (bt[k].closeTime < T) { j = k; break; }
    if (j < 20) { console.log(`  ${tf.padEnd(3)}: j=${j}`); continue; }
    const ct = [...bt.slice(0, j + 1).map((b) => b.close), b1[i].close];
    const rt = I.rsi(ct, 14), smt = I.sma(rt, 14), srt = I.stochRsi(ct, 14, 14, 3, 3);
    const wtt = I.waveTrend(bt.slice(0, j + 1), 10, 21, 4, 'first');
    const qvLast = bt[j].quoteVolume;
    console.log(`  ${tf.padEnd(3)}: closedR=${rt.at(-2)?.toFixed(1)} liveR=${rt.at(-1)?.toFixed(1)} sma=${smt.at(-1)?.toFixed(1)} | K=${srt.k.at(-1)?.toFixed(0)} D=${srt.d.at(-1)?.toFixed(0)} | WT=${wtt.wt1[j]?.toFixed(0)}/${wtt.wt2[j]?.toFixed(0)} | qv=$${(qvLast / 1e3).toFixed(0)}k`);
  }
}

// #S1 karsilastirma (ayni coin IOSTUSDT FP vs TP, + COMPUSDT & SOPHUSDT FP vs BIRBUSDT & ARIAUSDT TP!)
microscope('IOSTUSDT', '2026-10-20T19:04:00Z', 'S1-FP');
microscope('IOSTUSDT', '2026-10-20T21:02:00Z', 'S1-TP');
microscope('COMPUSDT', '2026-10-20T16:39:00Z', 'S1-FP');
microscope('SOPHUSDT', '2026-10-20T16:40:00Z', 'S1-FP');
microscope('ARIAUSDT', '2026-10-21T03:02:00Z', 'S1-TP');

// #W1 karsilastirma (temiz FP'ler!)
microscope('GRIFFAINUSDT', '2026-10-24T19:48:00Z', 'W1-FP');
microscope('SONICUSDT', '2026-10-24T22:18:00Z', 'W1-FP');
microscope('FOLKSUSDT', '2026-10-20T23:56:00Z', 'W1-FP');
microscope('TAUSDT', '2026-10-20T16:23:00Z', 'W1-FP');
