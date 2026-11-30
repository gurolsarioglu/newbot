'use strict';
// Adim 3: #R1 stratejisini hem 1d-hammer-pro (n=125, %100 00:00 UTC) hem hammer-pro (n=114, %97 :01-:04)
// uzerinde tum olasi gostergelerle tarayarak tam kuralini bulur.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

// Cache indeksle
const krIndex = new Map();
const kIndex = new Map();
for (const f of fs.readdirSync(CACHE)) {
  let m = f.match(/^kr_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (m) {
    const k = m[1] + '|' + m[2];
    if (!krIndex.has(k)) krIndex.set(k, []);
    krIndex.get(k).push({ file: f, s: +m[3], e: +m[4] });
    continue;
  }
  m = f.match(/^k_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (m) {
    const k = m[1] + '|' + m[2];
    if (!kIndex.has(k)) kIndex.set(k, []);
    kIndex.get(k).push({ file: f, t: +m[3], lim: +m[4] });
  }
}

const toBar = (k) => ({
  openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4],
  volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: k[8], takerBuyBase: +k[9],
});

const barMemo = new Map();
function loadBars(sym, tf) {
  const k = sym + '|' + tf;
  if (barMemo.has(k)) return barMemo.get(k);
  const map = new Map();
  for (const item of krIndex.get(k) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, item.file), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  for (const item of kIndex.get(k) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, item.file), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  const bars = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  barMemo.set(k, bars);
  return bars;
}

function loadRef(bot) {
  const seen = new Set(), out = [];
  for (const line of fs.readFileSync(path.join(REF, bot + '.jsonl'), 'utf8').split('\n')) {
    if (!line) continue;
    const raw = JSON.parse(line);
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const txt = raw.message.replace(/<[^>]*>/g, '');
    const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1] || null;
    const dir = txt.startsWith('🟢') ? 1 : -1;
    const boost = Number((txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/) || [])[1]);
    const price = Number((txt.match(/Current Price:\s*([\d.eE+-]+)/) || [])[1]);
    const prevPrice = Number((txt.match(/Previous Price:\s*([\d.eE+-]+)/) || [])[1]);
    const rsi = {}, srsi = {};
    const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = +v;
    const sl = txt.match(/^SRSI:(.*)$/m); if (sl) for (const [, tf, v] of sl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = +v;
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, price, prevPrice, rsi, srsi, txt });
  }
  return out.sort((a, b) => a.t - b.t);
}

// 1d-hammer-pro uzerinde #R1 vs tum gunluk mumlar (RSI1d >= 70 olan gunler)
const d1Ref = loadRef('1d-hammer-pro');
const d1R1 = d1Ref.filter((r) => r.st === '#R1');
const d1S1 = d1Ref.filter((r) => r.st === '#S1');
const d1W1 = d1Ref.filter((r) => r.st === '#W1');
console.log(`1d-hammer-pro: R1=${d1R1.length}, S1=${d1S1.length}, W1=${d1W1.length}`);

// R1 etiket seti: (sym, barCloseDayStart)
const r1Label = new Map();
for (const r of d1R1) {
  // 00:00 UTC'de gelen mesaj bir onceki gunun kapanan 1d mumudur (openTime = day - 86400000)
  const closeDay = Math.floor(r.t / 864e5) * 864e5;
  const openTime = closeDay - 864e5;
  r1Label.set(r.sym + '|' + openTime, r);
}

// Tum 1d cache sembollerini tara (2026-07-08 -> 2026-10-30 arasi)
const syms1d = new Set();
for (const k of [...krIndex.keys(), ...kIndex.keys()]) {
  if (k.endsWith('|1d')) syms1d.add(k.split('|')[0]);
}
console.log('1d cache coin sayisi:', syms1d.size);

const T_MIN = Date.parse('2026-07-09T00:00:00Z');
const T_MAX = Date.parse('2026-10-30T00:00:00Z');

// Her gunluk mum (RSI >= 68) icin zengin ozellik vektoru cikar
const pos = [], neg = [];
let matchedR1 = 0;

for (const sym of syms1d) {
  const bars = loadBars(sym, '1d');
  if (bars.length < 40) continue;
  const closes = bars.map((b) => b.close);
  const rsi = I.rsi(closes, 14);
  const sma14 = I.sma(rsi, 14);
  const ema9 = I.ema(closes, 9, 'first');
  const dema9 = ema9.map((v, idx) => 2 * v - I.ema(ema9, 9, 'first')[idx]);
  const sr = I.stochRsi(closes, 14, 14, 3, 3);
  const wt = I.waveTrend(bars, 10, 21, 4, 'first');
  const rsi21 = I.rsi(closes, 21);
  const rsi21ema = I.ema(rsi21.map((v) => (Number.isFinite(v) ? v : NaN)), 10, 'sma');
  // Bollinger 20,2
  const bbMid = I.sma(closes, 20);
  // Nadaraya-Watson (h=8, mult=3) - son 200 pencere pahali, sadece RSI>=68 ise veya hizli hesap
  for (let i = 25; i < bars.length; i++) {
    const b = bars[i];
    if (b.openTime < T_MIN || b.openTime >= T_MAX) continue;
    const isP = r1Label.has(sym + '|' + b.openTime);
    if (!isP && !(rsi[i] >= 69)) continue;
    if (isP) matchedR1++;

    const prev = bars[i - 1];
    const prev2 = bars[i - 2];
    const body = (b.close - b.open) / b.open * 100;
    const prevBody = (prev.close - prev.open) / prev.open * 100;
    const chg = (b.close - prev.close) / prev.close * 100;
    const rng = (b.high - b.low) / b.low * 100;
    const uw = b.high > b.low ? (b.high - Math.max(b.open, b.close)) / (b.high - b.low) : 0;
    const lw = b.high > b.low ? (Math.min(b.open, b.close) - b.low) / (b.high - b.low) : 0;
    const bDn5 = Math.max(...bars.slice(i - 4, i + 1).map((x) => (x.high - x.open) / x.open * 100));
    const maxRsi5 = Math.max(...rsi.slice(Math.max(0, i - 4), i + 1));
    const maxRsiPrev3 = Math.max(rsi[i - 1], rsi[i - 2], rsi[i - 3]);
    // Ardisik yesil mum sayisi (i-1'e kadar)
    let greenRun = 0;
    for (let j = i - 1; j >= 0 && bars[j].close > bars[j].open; j--) greenRun++;
    // Ardisik RSI>70 sayisi (i dahil)
    let obRun = 0;
    for (let j = i; j >= 0 && rsi[j] > 70; j--) obRun++;
    // 20 bar std for BB
    let s2 = 0;
    for (let j = i - 19; j <= i; j++) s2 += (closes[j] - bbMid[i]) ** 2;
    const bbStd = Math.sqrt(s2 / 20);
    const bbPos = bbStd > 0 ? (b.close - bbMid[i]) / bbStd : 0;
    const bbHighPos = bbStd > 0 ? (b.high - bbMid[i]) / bbStd : 0;
    // Volume ratio
    const vol20 = bars.slice(i - 20, i).reduce((a, x) => a + x.volume, 0) / 20;
    const volRatio = vol20 > 0 ? b.volume / vol20 : 0;

    const feat = {
      sym, day: new Date(b.openTime).toISOString().slice(0, 10),
      rsi: rsi[i], rsiP1: rsi[i - 1], rsiP2: rsi[i - 2],
      dRsi: rsi[i] - rsi[i - 1],
      sma: sma14[i], rsiMinusSma: rsi[i] - sma14[i], rsiPMinusSmaP: rsi[i - 1] - sma14[i - 1],
      k: sr.k[i], kP1: sr.k[i - 1], d: sr.d[i], kMinusD: sr.k[i] - sr.d[i],
      wt1: wt.wt1[i], wt2: wt.wt2[i], wt1P: wt.wt1[i - 1], wt2P: wt.wt2[i - 1],
      wtCross: I.crossAt(wt.wt1, wt.wt2, i),
      rsi21: rsi21[i], rsi21Gap: rsi21[i] - rsi21ema[i],
      body, prevBody, chg, rng, uw, lw, bDn5,
      maxRsi5, maxRsiPrev3, greenRun, obRun, bbPos, bbHighPos, volRatio,
      isRed: b.close < b.open ? 1 : 0,
      prevGreen: prev.close > prev.open ? 1 : 0,
      closeBelowPrevOpen: b.close < prev.open ? 1 : 0,
      closeBelowPrevLow: b.close < prev.low ? 1 : 0,
      highAbovePrevHigh: b.high > prev.high ? 1 : 0,
      refRsi: isP ? r1Label.get(sym + '|' + b.openTime).rsi['1d'] : null,
      refBoost: isP ? r1Label.get(sym + '|' + b.openTime).boost : null,
    };
    (isP ? pos : neg).push(feat);
  }
}

console.log(`1d #R1 eslesen: ${matchedR1}/${d1R1.length} | pos=${pos.length} | neg (RSI>=69)=${neg.length}\n`);

function q(arr, p) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(p * (a.length - 1)))] : NaN;
}
const keys = ['rsi', 'rsiP1', 'dRsi', 'sma', 'rsiMinusSma', 'rsiPMinusSmaP', 'k', 'kP1', 'd', 'kMinusD',
  'wt1', 'wt2', 'wtCross', 'rsi21', 'rsi21Gap', 'body', 'prevBody', 'chg', 'rng', 'uw', 'lw',
  'bDn5', 'maxRsi5', 'maxRsiPrev3', 'greenRun', 'obRun', 'bbPos', 'bbHighPos', 'volRatio',
  'isRed', 'prevGreen', 'closeBelowPrevOpen', 'closeBelowPrevLow', 'highAbovePrevHigh'];

console.log('Ozellik            | POS [min   p05   p50   p95   max ] | NEG [p05   p50   p95 ]');
console.log('-'.repeat(82));
for (const k of keys) {
  const pv = pos.map((x) => x[k]);
  const nv = neg.map((x) => x[k]);
  const f = (v) => (Number.isFinite(v) ? v.toFixed(2).padStart(6) : '   NaN');
  console.log(`${k.padEnd(18)} | [${f(q(pv, 0))} ${f(q(pv, 0.05))} ${f(q(pv, 0.5))} ${f(q(pv, 0.95))} ${f(q(pv, 1))}] | [${f(q(nv, 0.05))} ${f(q(nv, 0.5))} ${f(q(nv, 0.95))}]`);
}

console.log('\nIlk 12 1d #R1 ornegi:');
for (const p of pos.slice(0, 12)) {
  console.log(`${p.sym.padEnd(14)} ${p.day} | rsi=${p.rsiP2?.toFixed(1)}->${p.rsiP1?.toFixed(1)}->${p.rsi?.toFixed(1)} (ref:${p.refRsi}) sma=${p.sma?.toFixed(1)} | k=${p.kP1?.toFixed(0)}->${p.k?.toFixed(0)} d=${p.d?.toFixed(0)} | body=${p.body.toFixed(1)}% chg=${p.chg.toFixed(1)}% | wt=${p.wt1?.toFixed(0)}/${p.wt2?.toFixed(0)}(x=${p.wtCross}) | obRun=${p.obRun} greenRun=${p.greenRun}`);
}
