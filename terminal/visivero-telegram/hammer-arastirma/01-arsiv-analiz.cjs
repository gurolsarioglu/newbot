'use strict';
// Adim 1: Tum Hammer ailesi Visivero arsivlerinin (60.539 mesaj) derin istatistiksel adli analizi.
// Salt-okunur: parity/data/ref/hammer*.jsonl dosyalarini okur, botlar-v1'e hic dokunmaz.

const fs = require('node:fs');
const path = require('node:path');

const REF_DIR = path.resolve(__dirname, '..', '..', 'parity', 'data', 'ref');
const BOTS = ['hammer-pro', 'hammer', 'hammer-pro-plus', '1d-hammer-pro'];

function parseMsg(raw) {
  const txt = String(raw.message || '').replace(/<[^>]*>/g, '');
  const lines = txt.split('\n').map((l) => l.trim()).filter(Boolean);
  const dir = txt.startsWith('🟢') ? 1 : txt.startsWith('🔴') ? -1 : 0;
  const stMatch = txt.match(/Strategy:\s*(\S+)/);
  const strategy = stMatch ? stMatch[1] : null;
  const boostMatch = txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/);
  const boost = boostMatch ? Number(boostMatch[1]) : NaN;
  const pxMatch = txt.match(/Current Price:\s*([\d.eE+-]+)/);
  const prevMatch = txt.match(/Previous Price:\s*([\d.eE+-]+)/);
  const price = pxMatch ? Number(pxMatch[1]) : NaN;
  const prevPrice = prevMatch ? Number(prevMatch[1]) : NaN;
  const rsi = {}, srsi = {};
  const rsiLine = txt.match(/^RSI:(.*)$/m);
  if (rsiLine) for (const [, tf, v] of rsiLine[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = Number(v);
  const srsiLine = txt.match(/^SRSI:(.*)$/m);
  if (srsiLine) for (const [, tf, v] of srsiLine[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = Number(v);
  const wtLine = (txt.match(/^WT:(.*)$/m) || [])[1]?.trim() || null;
  const divLine = (txt.match(/^Divergence:(.*)$/m) || [])[1]?.trim() || null;
  const hasPivot = /^Pivot:/m.test(txt);
  const hasE200 = /^4H\.E200:/m.test(txt);
  const hasFr = /^FR:/m.test(txt);
  const hasBtc = /^BTC Status:/m.test(txt);
  const hasNew = /^Coin Status:/m.test(txt);
  const stars = ((lines[0] || '').match(/⭐/g) || []).length;
  return {
    id: raw.id,
    bot: raw.botId,
    symbol: raw.symbol,
    t: Date.parse(raw.createdAt),
    createdAt: raw.createdAt,
    dir,
    strategy,
    boost,
    price,
    prevPrice,
    rsi,
    srsi,
    wtLine,
    divLine,
    hasPivot,
    hasE200,
    hasFr,
    hasBtc,
    hasNew,
    stars,
  };
}

function quant(arr, ps = [0, 0.01, 0.05, 0.25, 0.5, 0.75, 0.95, 0.99, 1]) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return 'yok';
  return ps.map((p) => {
    const v = a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))];
    return `${Math.round(p * 100)}%:${Number.isInteger(v) ? v : v.toFixed(2)}`;
  }).join(' ');
}

const ALL = {};
for (const bot of BOTS) {
  const file = path.join(REF_DIR, bot + '.jsonl');
  const seen = new Set();
  const rows = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    const raw = JSON.parse(line);
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    rows.push(parseMsg(raw));
  }
  rows.sort((a, b) => a.t - b.t);
  ALL[bot] = rows;
  const syms = new Set(rows.map((r) => r.symbol));
  const strats = {};
  for (const r of rows) {
    const k = `${r.strategy || '(yok)'} ${r.dir === 1 ? 'UP' : 'DN'}`;
    strats[k] = (strats[k] || 0) + 1;
  }
  console.log(`\n==================== ${bot} ====================`);
  console.log(`Tekil mesaj: ${rows.length} | Coin: ${syms.size} | Aralik: ${rows[0]?.createdAt} -> ${rows.at(-1)?.createdAt}`);
  console.log('Strateji/Yon:', strats);
}

// 1) hammer-pro detayli dagilimlar (strateji x yon)
console.log('\n==================== HAMMER-PRO STRATEJI PARMAK IZLERI ====================');
const pro = ALL['hammer-pro'];
const groups = new Map();
for (const r of pro) {
  const k = `${r.strategy || 'NONE'}|${r.dir}`;
  if (!groups.has(k)) groups.set(k, []);
  groups.get(k).push(r);
}

for (const [k, list] of [...groups.entries()].sort()) {
  const [st, dStr] = k.split('|');
  const D = Number(dStr);
  console.log(`\n--- ${st} ${D === 1 ? '🟢 UP' : '🔴 DN'} (n=${list.length}) ---`);
  console.log('  Boost   :', quant(list.map((r) => r.boost)));
  console.log('  RSI 1m  :', quant(list.map((r) => r.rsi['1m'])));
  console.log('  RSI 5m  :', quant(list.map((r) => r.rsi['5m'])));
  console.log('  RSI 1h  :', quant(list.map((r) => r.rsi['1h'])));
  console.log('  SRSI 1m :', quant(list.map((r) => r.srsi['1m'])));
  console.log('  SRSI 5m :', quant(list.map((r) => r.srsi['5m'])));
  console.log('  SRSI 1h :', quant(list.map((r) => r.srsi['1h'])));

  // Current Price vs Previous Price
  const diffs = list.map((r) => (r.price - r.prevPrice) / r.prevPrice * 100 * D);
  const posPx = diffs.filter((x) => x > 0).length;
  const zeroPx = diffs.filter((x) => x === 0).length;
  const negPx = diffs.filter((x) => x < 0).length;
  console.log(`  D*(px-prev)%: >0:${posPx} (${(100 * posPx / list.length).toFixed(1)}%) | =0:${zeroPx} | <0:${negPx} (${(100 * negPx / list.length).toFixed(1)}%)`);
  console.log('  D*(px-prev)%:', quant(diffs, [0.05, 0.25, 0.5, 0.75, 0.95]));

  // Saniye dagilimi (dakika icinde 0..59)
  const secBuckets = new Array(12).fill(0);
  const secExact = new Array(60).fill(0);
  for (const r of list) {
    const s = Math.floor((r.t % 60000) / 1000);
    secBuckets[Math.floor(s / 5)]++;
    secExact[s]++;
  }
  console.log('  Saniye (5sn kova 0..59):', secBuckets.map((c, i) => `${i * 5}:${c}`).join(' '));
  const topSecs = secExact.map((c, s) => [s, c]).sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('  En sik saniyeler:', topSecs.map(([s, c]) => `:${String(s).padStart(2, '0')}=${c}`).join(' '));

  // Ek satirlar
  const hasWt = list.filter((r) => r.wtLine).length;
  const hasDiv = list.filter((r) => r.divLine).length;
  const hasPiv = list.filter((r) => r.hasPivot).length;
  const hasE2 = list.filter((r) => r.hasE200).length;
  const hasFr = list.filter((r) => r.hasFr).length;
  console.log(`  Ekler: WT=${hasWt} (${(100 * hasWt / list.length).toFixed(1)}%) | Div=${hasDiv} (${(100 * hasDiv / list.length).toFixed(1)}%) | Pivot=${hasPiv} | E200=${hasE2} | FR=${hasFr}`);

  // Boost < 1 orani zamanla degisti mi?
  const lt1 = list.filter((r) => r.boost < 1);
  if (lt1.length) {
    console.log(`  Boost < 1%: ${lt1.length} (${(100 * lt1.length / list.length).toFixed(1)}%) | tarih: ${lt1[0].createdAt.slice(0, 16)} -> ${lt1.at(-1).createdAt.slice(0, 16)}`);
  }
}

// 2) Kapanis / patlama / zaman serisi analizi: gunlere gore strateji sayilari
console.log('\n==================== GUNLERE GORE HAMMER-PRO (SON 20 GUN) ====================');
const byDay = new Map();
for (const r of pro) {
  const day = r.createdAt.slice(0, 10);
  if (!byDay.has(day)) byDay.set(day, { W1: 0, W1_lt1: 0, S1: 0, R1: 0, other: 0 });
  const d = byDay.get(day);
  if (r.strategy === '#W1') { d.W1++; if (r.boost < 1) d.W1_lt1++; }
  else if (r.strategy === '#S1') d.S1++;
  else if (r.strategy === '#R1') d.R1++;
  else d.other++;
}
for (const [day, d] of [...byDay.entries()].sort().slice(-20)) {
  console.log(`${day} | W1=${String(d.W1).padStart(4)} (boost<1:${String(d.W1_lt1).padStart(3)}) | S1=${String(d.S1).padStart(4)} | R1=${String(d.R1).padStart(3)} | other=${d.other}`);
}

// 3) Cooldown / yon nobeti analizi (ayni coin, son 10 gun - patlama dakikalari haric)
console.log('\n==================== ARDISIK SINYAL ARALIKLARI (COOLDOWN / TOGGLE) ====================');
// 1 dk icinde >20 mesaj gelen patlama dakikalarini isaretle (Visivero restart)
const minCnt = new Map();
for (const r of pro) {
  const m = Math.floor(r.t / 60000);
  minCnt.set(m, (minCnt.get(m) || 0) + 1);
}
const bursts = [...minCnt.entries()].filter(([, c]) => c >= 30).sort((a, b) => a[0] - b[0]);
console.log(`Patlama dakikalari (>=30 mesaj/dk): ${bursts.length} dk`);
console.log('  Ornek patlamalar (son 15):', bursts.slice(-15).map(([m, c]) => `${new Date(m * 60000).toISOString().slice(5, 16)}(${c})`).join(', '));

// Ayni coin icinde strateji bazli ardisik sinyaller (patlama dakikalari disinda)
const isBurst = (t) => (minCnt.get(Math.floor(t / 60000)) || 0) >= 30;
const bySymStrat = new Map();
for (const r of pro) {
  if (r.t < Date.parse('2026-10-15T00:00:00Z') || isBurst(r.t)) continue;
  const k = `${r.symbol}|${r.strategy}`;
  if (!bySymStrat.has(k)) bySymStrat.set(k, []);
  bySymStrat.get(k).push(r);
}
for (const strat of ['#W1', '#S1', '#R1']) {
  const sameDirH = [], oppDirH = [];
  for (const [k, list] of bySymStrat) {
    if (!k.endsWith('|' + strat)) continue;
    for (let i = 1; i < list.length; i++) {
      const dtH = (list[i].t - list[i - 1].t) / 3600e3;
      if (list[i].dir === list[i - 1].dir) sameDirH.push(dtH);
      else oppDirH.push(dtH);
    }
  }
  console.log(`\n${strat} ardisik aralik (saat, 15.10+, patlamalar haric):`);
  console.log(`  Ayni yon (n=${sameDirH.length}):`, quant(sameDirH, [0, 0.01, 0.05, 0.1, 0.25, 0.5, 0.9]));
  console.log(`  Ters yon (n=${oppDirH.length}):`, quant(oppDirH, [0, 0.01, 0.05, 0.1, 0.25, 0.5, 0.9]));
}

// 4) Ayni coin icinde FARKLI stratejiler arasi aralik (#S1 <-> #W1)
const bySymAll = new Map();
for (const r of pro) {
  if (r.t < Date.parse('2026-10-15T00:00:00Z') || isBurst(r.t)) continue;
  if (!bySymAll.has(r.symbol)) bySymAll.set(r.symbol, []);
  bySymAll.get(r.symbol).push(r);
}
const s1ToW1 = [], w1ToS1 = [];
for (const list of bySymAll.values()) {
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i];
    if (a.dir !== b.dir) continue;
    const dtMin = (b.t - a.t) / 60e3;
    if (dtMin > 60) continue;
    if (a.strategy === '#S1' && b.strategy === '#W1') s1ToW1.push(dtMin);
    if (a.strategy === '#W1' && b.strategy === '#S1') w1ToS1.push(dtMin);
  }
}
console.log(`\nAyni coin + ayni yon <=60 dk gecisler: #S1->#W1 n=${s1ToW1.length} (${quant(s1ToW1, [0.1, 0.5, 0.9])}) | #W1->#S1 n=${w1ToS1.length} (${quant(w1ToS1, [0.1, 0.5, 0.9])})`);

// 5) 1d-hammer-pro ozeti
console.log('\n==================== 1D-HAMMER-PRO PARMAK IZLERI ====================');
const d1 = ALL['1d-hammer-pro'];
const d1Groups = new Map();
for (const r of d1) {
  const k = `${r.strategy || 'NONE'}|${r.dir}`;
  if (!d1Groups.has(k)) d1Groups.set(k, []);
  d1Groups.get(k).push(r);
}
for (const [k, list] of [...d1Groups.entries()].sort()) {
  const hours = {};
  for (const r of list) { const h = r.createdAt.slice(11, 13); hours[h] = (hours[h] || 0) + 1; }
  const topH = Object.entries(hours).sort((a, b) => b[1] - a[1]).slice(0, 6);
  console.log(`${k} n=${list.length} | Boost: ${quant(list.map((r) => r.boost), [0, 0.05, 0.5, 0.95])} | RSI1d: ${quant(list.map((r) => r.rsi['1d']), [0, 0.05, 0.5, 0.95, 1])} | UTC saat: ${topH.map(([h, c]) => `${h}:${c}`).join(' ')}`);
}
