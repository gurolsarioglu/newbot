'use strict';
// Adim 5: 1d-hammer-pro uzerinde #R1, #W1 ve #S1'in EKSİK filtrelerini (1d + 4h + 1h + durum) kesinlestirir.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

const filesByKey = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const k = m[1] + '|' + m[2];
  if (!filesByKey.has(k)) filesByKey.set(k, []);
  filesByKey.get(k).push(f);
}

const toBar = (k) => ({
  openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4],
  volume: +k[5], closeTime: k[6], quoteVolume: +k[7],
});

const memo = new Map();
function loadBars(sym, tf) {
  const k = sym + '|' + tf;
  if (memo.has(k)) return memo.get(k);
  const map = new Map();
  for (const f of filesByKey.get(k) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  const bars = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  memo.set(k, bars);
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
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, price, prevPrice, rsi, srsi });
  }
  return out.sort((a, b) => a.t - b.t);
}

const ref = loadRef('1d-hammer-pro');
const r1Map = new Map(), w1Map = new Map(), s1List = [];
for (const r of ref) {
  const dayStart = Math.floor(r.t / 864e5) * 864e5;
  if (r.st === '#R1') r1Map.set(r.sym + '|' + (dayStart - 864e5), r);
  else if (r.st === '#W1' && r.createdAt.slice(11, 13) === '00') w1Map.set(r.sym + '|' + (dayStart - 864e5), r);
  else if (r.st === '#S1') s1List.push(r);
}

const syms = [...new Set([...filesByKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0 = Date.parse('2026-07-09T00:00:00Z');
const T1 = Date.parse('2026-10-30T00:00:00Z');

// ========== 1) #R1 KALAN 41 FP NEDEN FP? ==========
console.log('==================== 1D #R1 DERIN ANALIZ ====================');
const r1Rows = [];
for (const sym of syms) {
  const b1d = loadBars(sym, '1d');
  if (b1d.length < 40) continue;
  const cl = b1d.map((b) => b.close);
  const rsi = I.rsi(cl, 14);
  const sma14 = I.sma(rsi, 14);
  const ema14 = I.ema(rsi, 14, 'first');
  const sr = I.stochRsi(cl, 14, 14, 3, 3);
  const b4h = loadBars(sym, '4h');
  const r4h = b4h.length > 30 ? I.rsi(b4h.map((b) => b.close), 14) : null;
  const sr4h = b4h.length > 30 ? I.stochRsi(b4h.map((b) => b.close), 14, 14, 3, 3) : null;
  const b1h = loadBars(sym, '1h');
  const r1h = b1h.length > 30 ? I.rsi(b1h.map((b) => b.close), 14) : null;

  for (let i = 20; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const y = r1Map.has(sym + '|' + b.openTime);
    const drop = rsi[i - 1] - rsi[i];
    if (!y && !(rsi[i] > 70 && drop >= 4.5)) continue;

    // 4h ve 1h degerleri gun kapanisinda (closeTime = b.openTime + 864e5 - 1)
    let j4 = -1;
    if (b4h.length) for (let k = b4h.length - 1; k >= 0; k--) if (b4h[k].closeTime <= b.closeTime + 1000) { j4 = k; break; }
    let j1 = -1;
    if (b1h.length) for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime <= b.closeTime + 1000) { j1 = k; break; }

    // RSI>70 kac gun surdu (i-1 dahil)
    let obPrev = 0; for (let k = i - 1; k >= 0 && rsi[k] > 70; k--) obPrev++;
    // Son 3 gunde rsi hep >70 mi?
    const rsiP2 = rsi[i - 2], rsiP3 = rsi[i - 3];
    // Son 10 gunde en yuksek RSI ve uzakligi
    let peakRsi = 0, peakAgo = 0;
    for (let k = i - 1; k >= Math.max(0, i - 10); k--) if (rsi[k] > peakRsi) { peakRsi = rsi[k]; peakAgo = i - k; }

    r1Rows.push({
      sym, day: new Date(b.openTime).toISOString().slice(0, 10), openTime: b.openTime, y,
      rsi: rsi[i], rsiP1: rsi[i - 1], rsiP2, rsiP3, drop,
      sma: sma14[i], smaP1: sma14[i - 1], ema: ema14[i],
      obPrev, peakRsi, peakAgo,
      rsi4h: j4 >= 0 ? r4h[j4] : NaN,
      k4h: j4 >= 0 ? sr4h.k[j4] : NaN,
      rsi1h: j1 >= 0 ? r1h[j1] : NaN,
      k1d: sr.k[i], d1d: sr.d[i],
      rsiAboveSmaPrev: rsi[i - 1] > sma14[i - 1],
      prevUpRsi: rsi[i - 1] > rsi[i - 2],
      prevGreen: b1d[i - 1].close > b1d[i - 1].open,
      ref: r1Map.get(sym + '|' + b.openTime) || null,
    });
  }
}

const posR1 = r1Rows.filter((r) => r.y);
const fpR1 = r1Rows.filter((r) => !r.y && r.rsi > 70 && r.drop >= 5 && r.sma >= 65);
console.log(`R1 pos=${posR1.length} | rsi>70 & drop>=5 & sma>=65 -> TP=${posR1.filter((r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65).length}, FP=${fpR1.length}`);
console.log('  pos obPrev dagilimi:', posR1.reduce((m, r) => { m[Math.min(r.obPrev, 6)] = (m[Math.min(r.obPrev, 6)] || 0) + 1; return m; }, {}));
console.log('  FP  obPrev dagilimi:', fpR1.reduce((m, r) => { m[Math.min(r.obPrev, 6)] = (m[Math.min(r.obPrev, 6)] || 0) + 1; return m; }, {}));
console.log('  pos peakAgo dagilimi:', posR1.reduce((m, r) => { m[r.peakAgo] = (m[r.peakAgo] || 0) + 1; return m; }, {}));
console.log('  FP  peakAgo dagilimi:', fpR1.reduce((m, r) => { m[r.peakAgo] = (m[r.peakAgo] || 0) + 1; return m; }, {}));

function evalR1(name, fn) {
  let tp = 0, fp = 0;
  for (const r of r1Rows) if (fn(r)) { if (r.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), rc = tp / Math.max(1, posR1.length);
  console.log(`  ${name.padEnd(55)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(3)} FN=${String(posR1.length - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(rc * 100).toFixed(1)}% F1=${(200 * p * rc / Math.max(1e-9, p + rc)).toFixed(1)}%`);
}
evalR1('rsi>70 & drop>=5 & sma>=65', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65);
evalR1('rsi>70 & drop>=5 & smaP1>=65', (r) => r.rsi > 70 && r.drop >= 5 && r.smaP1 >= 65);
evalR1('rsi>70 & drop>=5 & obPrev>=2', (r) => r.rsi > 70 && r.drop >= 5 && r.obPrev >= 2);
evalR1('rsi>70 & drop>=5 & obPrev>=3', (r) => r.rsi > 70 && r.drop >= 5 && r.obPrev >= 3);
evalR1('rsi>70 & drop>=5 & sma>=65 & obPrev>=3', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.obPrev >= 3);
evalR1('rsi>70 & drop>=5 & sma>=65 & peakAgo==1', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.peakAgo === 1);
evalR1('rsi>70 & drop>=5 & sma>=65 & prevUpRsi', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.prevUpRsi);
evalR1('rsi>70 & drop>=5 & sma>=65 & prevGreen', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.prevGreen);
evalR1('rsi>70 & drop>=5 & sma>=65 & rsiP2>70', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.rsiP2 > 70);
evalR1('rsi>70 & drop>=5 & sma>=65 & rsiP2>=75', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && r.rsiP2 >= 75);
evalR1('rsi>70 & drop>=5 & ema>=70', (r) => r.rsi > 70 && r.drop >= 5 && r.ema >= 70);
evalR1('rsi>70 & drop>=5 & sma>=65 & rsi4h>=50 (if avail)', (r) => r.rsi > 70 && r.drop >= 5 && r.sma >= 65 && !(r.rsi4h < 50));

console.log('\nKalan FP detaylari (rsi>70 & drop>=5 & sma>=65 & prevUpRsi):');
for (const r of r1Rows.filter((x) => !x.y && x.rsi > 70 && x.drop >= 5 && x.sma >= 65 && x.prevUpRsi)) {
  console.log(`  FP ${r.sym.padEnd(14)} ${r.day} | rsi=${r.rsiP3?.toFixed(0)}->${r.rsiP2?.toFixed(0)}->${r.rsiP1?.toFixed(1)}->${r.rsi?.toFixed(1)} sma=${r.sma?.toFixed(1)} obPrev=${r.obPrev} r4h=${r.rsi4h?.toFixed(0)} r1h=${r.rsi1h?.toFixed(0)}`);
}
console.log('Kacan TP detaylari (rsi>70 & drop>=5 & sma>=65 & prevUpRsi):');
for (const r of posR1.filter((x) => !(x.rsi > 70 && x.drop >= 5 && x.sma >= 65 && x.prevUpRsi))) {
  console.log(`  FN ${r.sym.padEnd(14)} ${r.day} | rsi=${r.rsiP3?.toFixed(0)}->${r.rsiP2?.toFixed(0)}->${r.rsiP1?.toFixed(1)}->${r.rsi?.toFixed(1)} sma=${r.sma?.toFixed(1)} obPrev=${r.obPrev} refRsi=${JSON.stringify(r.ref?.rsi)}`);
}

// ========== 2) 1D #W1 DERIN ANALIZ (440 FP'nin sirri ne?) ==========
console.log('\n==================== 1D #W1 DERIN ANALIZ ====================');
const w1Rows = [];
for (const sym of syms) {
  const b1d = loadBars(sym, '1d');
  if (b1d.length < 60) continue;
  const cl = b1d.map((b) => b.close);
  const rsi = I.rsi(cl, 14);
  const sma14 = I.sma(rsi, 14);
  const sr = I.stochRsi(cl, 14, 14, 3, 3);
  const wt = I.waveTrend(b1d, 10, 21, 4, 'first');
  const wtSma = I.waveTrend(b1d, 10, 21, 4, 'sma');
  const b4h = loadBars(sym, '4h');
  const r4h = b4h.length > 30 ? I.rsi(b4h.map((b) => b.close), 14) : null;
  const sr4h = b4h.length > 30 ? I.stochRsi(b4h.map((b) => b.close), 14, 14, 3, 3) : null;

  let lastW1Dir = 0, lastW1Time = 0;
  let lastRefDir = 0, lastRefTime = 0;
  for (let i = 40; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const x = I.crossAt(wt.wt1, wt.wt2, i);
    const refEv = w1Map.get(sym + '|' + b.openTime);
    const y = Boolean(refEv);
    if (!y && x === 0) continue;
    const D = refEv ? refEv.dir : x;
    const zone = D === 1 ? -wt.wt2[i] : wt.wt2[i];
    const zone1 = D === 1 ? -wt.wt1[i] : wt.wt1[i];
    const zonePrev2 = D === 1 ? -wt.wt2[i - 1] : wt.wt2[i - 1];
    const zonePrev1 = D === 1 ? -wt.wt1[i - 1] : wt.wt1[i - 1];
    if (!y && !(zone >= 50 && zone1 >= 50)) continue;

    // 4h gun sonu
    let j4 = -1;
    if (b4h.length) for (let k = b4h.length - 1; k >= 0; k--) if (b4h[k].closeTime <= b.closeTime + 1000) { j4 = k; break; }

    // wt2 en uc degeri son 5 barda
    const maxZone5 = Math.max(...[0, 1, 2, 3, 4].map((k) => (D === 1 ? -wt.wt2[i - k] : wt.wt2[i - k])));
    const maxZone1_5 = Math.max(...[0, 1, 2, 3, 4].map((k) => (D === 1 ? -wt.wt1[i - k] : wt.wt1[i - k])));
    // Son ayni/ters ref ile fark
    const sameRefDir = lastRefDir === D;
    const dtRefDays = lastRefTime ? (b.openTime - lastRefTime) / 864e5 : 999;

    const row = {
      sym, day: new Date(b.openTime).toISOString().slice(0, 10), openTime: b.openTime, y, D, x,
      xSma: I.crossAt(wtSma.wt1, wtSma.wt2, i),
      zone, zone1, zonePrev1, zonePrev2, maxZone5, maxZone1_5,
      rsi: D === 1 ? rsi[i] : 100 - rsi[i],
      sma: D === 1 ? sma14[i] : 100 - sma14[i],
      k: D === 1 ? sr.k[i] : 100 - sr.k[i],
      rsi4h: j4 >= 0 ? (D === 1 ? r4h[j4] : 100 - r4h[j4]) : NaN,
      k4h: j4 >= 0 ? (D === 1 ? sr4h.k[j4] : 100 - sr4h.k[j4]) : NaN,
      sameRefDir, dtRefDays,
      qv: b.quoteVolume,
    };
    w1Rows.push(row);
    if (y) { lastRefDir = D; lastRefTime = b.openTime; }
  }
}

const w1Pos = w1Rows.filter((r) => r.y);
function evalW1(name, fn) {
  let tp = 0, fp = 0;
  for (const r of w1Rows) if (fn(r)) { if (r.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), rc = tp / Math.max(1, w1Pos.length);
  console.log(`  ${name.padEnd(55)} | TP=${String(tp).padStart(4)} FP=${String(fp).padStart(4)} FN=${String(w1Pos.length - tp).padStart(4)} | P=${(p * 100).toFixed(1)}% R=${(rc * 100).toFixed(1)}% F1=${(200 * p * rc / Math.max(1e-9, p + rc)).toFixed(1)}%`);
}
evalW1('x==D & zone>=53 & zone1>=53', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53);
evalW1('x==D & zone>=53 & zone1>=53 & !sameRefDir', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && !r.sameRefDir);
evalW1('x==D & zone>=53 & zone1>=53 & dtRefDays>5 (if same)', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && (!r.sameRefDir || r.dtRefDays > 5));
evalW1('x==D & zone>=53 & zone1>=53 & dtRefDays>14 (if same)', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && (!r.sameRefDir || r.dtRefDays > 14));
evalW1('x==D & zone>=55 & zone1>=55', (r) => r.x === r.D && r.zone >= 55 && r.zone1 >= 55);
evalW1('x==D & zone>=53 & zone1>=53 & zonePrev1>=60', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && r.zonePrev1 >= 60);
evalW1('x==D & zone>=53 & zone1>=53 & maxZone1_5>=60', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && r.maxZone1_5 >= 60);
evalW1('x==D & zone>=53 & zone1>=53 & maxZone5>=60', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && r.maxZone5 >= 60);
evalW1('x==D & zone>=53 & zone1>=53 & rsi<=45', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && r.rsi <= 45);
evalW1('x==D & zone>=53 & zone1>=53 & rsi<=40', (r) => r.x === r.D && r.zone >= 53 && r.zone1 >= 53 && r.rsi <= 40);
evalW1('xSma==D & zone>=53 & zone1>=53', (r) => r.xSma === r.D && r.zone >= 53 && r.zone1 >= 53);

// W1'de FP vs TP ozellik dagilimi (x==D & zone>=53 & zone1>=53 icinde)
const w1TPs = w1Rows.filter((r) => r.y && r.x === r.D && r.zone >= 53 && r.zone1 >= 53);
const w1FPs = w1Rows.filter((r) => !r.y && r.x === r.D && r.zone >= 53 && r.zone1 >= 53);
function q(a, p) { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.floor(p * (s.length - 1))].toFixed(1) : 'NaN'; }
console.log(`\nW1 (zone>=53 & zone1>=53) TP=${w1TPs.length} vs FP=${w1FPs.length}:`);
for (const k of ['zone', 'zone1', 'zonePrev1', 'zonePrev2', 'maxZone5', 'maxZone1_5', 'rsi', 'sma', 'k', 'rsi4h', 'k4h', 'dtRefDays']) {
  console.log(`  ${k.padEnd(12)} | TP [${q(w1TPs.map((r) => r[k]), 0.05)} / ${q(w1TPs.map((r) => r[k]), 0.5)} / ${q(w1TPs.map((r) => r[k]), 0.95)}] | FP [${q(w1FPs.map((r) => r[k]), 0.05)} / ${q(w1FPs.map((r) => r[k]), 0.5)} / ${q(w1FPs.map((r) => r[k]), 0.95)}]`);
}
console.log('  sameRefDir orani: TP=', (100 * w1TPs.filter((r) => r.sameRefDir).length / w1TPs.length).toFixed(1) + '% | FP=', (100 * w1FPs.filter((r) => r.sameRefDir).length / w1FPs.length).toFixed(1) + '%');

// Kalan FP'ler belirli coinlerde mi toplanmis?
const everIn1d = new Set(ref.map((r) => r.sym));
console.log('  1d-hammer-pro\'da HIC cikmamis coinlerdeki FP sayisi:', w1FPs.filter((r) => !everIn1d.has(r.sym)).length, '/', w1FPs.length);
console.log('  Hic cikmamis coin ornekleri:', [...new Set(w1FPs.filter((r) => !everIn1d.has(r.sym)).map((r) => r.sym))].slice(0, 20).join(', '));
console.log('  Ayni gun icinde W1 olan ama S1/R1 olan coin var mi?');
for (const r of w1FPs.filter((x) => everIn1d.has(x.sym)).slice(0, 15)) {
  console.log(`    FP ${r.sym.padEnd(14)} ${r.day} D=${r.D} | z1=${r.zone1.toFixed(1)} z2=${r.zone.toFixed(1)} prevZ1=${r.zonePrev1.toFixed(1)} rsi=${r.rsi.toFixed(1)} sameDir=${r.sameRefDir} dt=${r.dtRefDays.toFixed(0)}d`);
}
