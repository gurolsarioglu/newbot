'use strict';
// Adim 4: 1d-hammer-pro uzerinde #R1, #W1 ve #S1 kurallarini tam cozmek.
// 1d mumlarinda zamanlama gurultusu sifira yakin oldugu icin eksik filtreler aninda gorunur!

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

const krIndex = new Map(), kIndex = new Map();
for (const f of fs.readdirSync(CACHE)) {
  let m = f.match(/^kr_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (m) { const k = m[1] + '|' + m[2]; if (!krIndex.has(k)) krIndex.set(k, []); krIndex.get(k).push(f); continue; }
  m = f.match(/^k_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (m) { const k = m[1] + '|' + m[2]; if (!kIndex.has(k)) kIndex.set(k, []); kIndex.get(k).push(f); }
}

const toBar = (k) => ({
  openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4],
  volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: k[8], takerBuyBase: +k[9],
});

const memo = new Map();
function loadBars(sym, tf) {
  const k = sym + '|' + tf;
  if (memo.has(k)) return memo.get(k);
  const map = new Map();
  for (const f of [...(krIndex.get(k) || []), ...(kIndex.get(k) || [])]) {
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
    const rsi = {}, srsi = {};
    const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = +v;
    const sl = txt.match(/^SRSI:(.*)$/m); if (sl) for (const [, tf, v] of sl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = +v;
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, rsi, srsi });
  }
  return out.sort((a, b) => a.t - b.t);
}

const ref = loadRef('1d-hammer-pro');
// 00:00 UTC patlamalarini/normal kapanislari gor
const byDayUtc = new Map();
for (const r of ref) {
  const day = r.createdAt.slice(0, 10);
  byDayUtc.set(day, (byDayUtc.get(day) || 0) + 1);
}

const r1Map = new Map();
const w1Map = new Map();
const s1Map = new Map();
for (const r of ref) {
  const dayStart = Math.floor(r.t / 864e5) * 864e5;
  const openTimeClosed = dayStart - 864e5; // 00:00 UTC kapanan gun
  if (r.st === '#R1') r1Map.set(r.sym + '|' + openTimeClosed, r);
  if (r.st === '#W1') {
    const h = Number(r.createdAt.slice(11, 13));
    if (h === 0) w1Map.set(r.sym + '|' + openTimeClosed, r);
  }
  if (r.st === '#S1') {
    // S1 gun icinde geliyor -> openTime = dayStart (canli gun!)
    s1Map.set(r.sym + '|' + dayStart, r);
  }
}

// 1d-hammer-pro'nun tum 1d cache'li coinleri (ve aktif gun araligi)
const syms = [...new Set([...krIndex.keys(), ...kIndex.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0 = Date.parse('2026-07-09T00:00:00Z');
const T1 = Date.parse('2026-10-30T00:00:00Z');

// ========== 1) #R1 KESIN KURAL TESTI ==========
const r1Cands = [];
for (const sym of syms) {
  const bars = loadBars(sym, '1d');
  if (bars.length < 40) continue;
  const closes = bars.map((b) => b.close);
  const rsi = I.rsi(closes, 14);
  const sma14 = I.sma(rsi, 14);
  const sr = I.stochRsi(closes, 14, 14, 3, 3);
  const wt = I.waveTrend(bars, 10, 21, 4, 'first');
  for (let i = 20; i < bars.length; i++) {
    const b = bars[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const y = r1Map.has(sym + '|' + b.openTime);
    if (!y && !(rsi[i] >= 69 && rsi[i - 1] - rsi[i] >= 3)) continue;
    const bDn5 = Math.max(...bars.slice(i - 4, i + 1).map((x) => (x.high - x.open) / x.open * 100));
    r1Cands.push({
      sym, day: new Date(b.openTime).toISOString().slice(0, 10), y,
      rsi: rsi[i], rsiP: rsi[i - 1], drop: rsi[i - 1] - rsi[i],
      sma: sma14[i], smaP: sma14[i - 1], k: sr.k[i], kP: sr.k[i - 1], d: sr.d[i],
      wt1: wt.wt1[i], wt2: wt.wt2[i], bDn5, isRed: b.close < b.open,
      chg: (b.close - bars[i - 1].close) / bars[i - 1].close * 100,
      qv: b.quoteVolume,
    });
  }
}

console.log('=== 1D #R1 KURAL TARAMASI ===');
const totalR1 = r1Cands.filter((c) => c.y).length;
function testR1(name, fn) {
  let tp = 0, fp = 0;
  for (const c of r1Cands) {
    if (fn(c)) { if (c.y) tp++; else fp++; }
  }
  const fnC = totalR1 - tp;
  const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, totalR1);
  console.log(`${name.padEnd(55)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(3)} FN=${String(fnC).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
}
testR1('rsi>70 & drop>=4.5', (c) => c.rsi > 70 && c.drop >= 4.5);
testR1('rsi>70 & drop>=5', (c) => c.rsi > 70 && c.drop >= 5);
testR1('rsi>=70.5 & drop>=5', (c) => c.rsi >= 70.5 && c.drop >= 5);
testR1('round(rsi)>=71 & drop>=5', (c) => Math.round(c.rsi) >= 71 && c.drop >= 5);
testR1('rsi>70 & drop>=5 & rsiP>=78', (c) => c.rsi > 70 && c.drop >= 5 && c.rsiP >= 78);
testR1('rsi>70 & drop>=5 & sma>=65', (c) => c.rsi > 70 && c.drop >= 5 && c.sma >= 65);
testR1('rsi>70 & drop>=5 & rsiP>smaP', (c) => c.rsi > 70 && c.drop >= 5 && c.rsiP > c.smaP);
testR1('rsi>70 & drop>=5 & kP>=50', (c) => c.rsi > 70 && c.drop >= 5 && c.kP >= 50);
testR1('rsi>70 & drop>=5 & isRed', (c) => c.rsi > 70 && c.drop >= 5 && c.isRed);
testR1('rsi>70 & drop>=5.5', (c) => c.rsi > 70 && c.drop >= 5.5);
testR1('rsi>70 & drop>=6', (c) => c.rsi > 70 && c.drop >= 6);
testR1('rsi>70 & drop>=5 & bDn5>=2', (c) => c.rsi > 70 && c.drop >= 5 && c.bDn5 >= 2);
testR1('rsi>70 & drop>=5 & chg<=-1', (c) => c.rsi > 70 && c.drop >= 5 && c.chg <= -1);
testR1('rsi>70 & drop>=5 & rsiP>=75 & rsiP>smaP', (c) => c.rsi > 70 && c.drop >= 5 && c.rsiP >= 75 && c.rsiP > c.smaP);

console.log('\n1D #R1 FP ornekleri (rsi>70 & drop>=5):');
const r1Fps = r1Cands.filter((c) => !c.y && c.rsi > 70 && c.drop >= 5);
for (const c of r1Fps.slice(0, 15)) {
  console.log(`  FP ${c.sym.padEnd(14)} ${c.day} | rsi=${c.rsiP.toFixed(1)}->${c.rsi.toFixed(1)} (drop=${c.drop.toFixed(1)}) sma=${c.sma.toFixed(1)} k=${c.kP.toFixed(0)}->${c.k.toFixed(0)} chg=${c.chg.toFixed(1)}% bDn5=${c.bDn5.toFixed(1)}% qv=${Math.round(c.qv / 1e6)}M`);
}
console.log('1D #R1 FN ornekleri (rsi>70 & drop>=5 kacirilanlar):');
for (const c of r1Cands.filter((c) => c.y && !(c.rsi > 70 && c.drop >= 5))) {
  console.log(`  FN ${c.sym.padEnd(14)} ${c.day} | rsi=${c.rsiP.toFixed(1)}->${c.rsi.toFixed(1)} (drop=${c.drop.toFixed(1)}) sma=${c.sma.toFixed(1)} k=${c.kP.toFixed(0)}->${c.k.toFixed(0)} chg=${c.chg.toFixed(1)}%`);
}

// ========== 2) 1D #W1 TAM ANALIZ (00:00 UTC) ==========
console.log('\n=== 1D #W1 ANALIZI (00:00 UTC kapanan gunluk mumlar) ===');
const w1Pos = [], w1Neg = [];
for (const sym of syms) {
  const bars = loadBars(sym, '1d');
  if (bars.length < 60) continue;
  const closes = bars.map((b) => b.close);
  const rsi = I.rsi(closes, 14);
  const sma14 = I.sma(rsi, 14);
  const sr = I.stochRsi(closes, 14, 14, 3, 3);
  const wt = I.waveTrend(bars, 10, 21, 4, 'first');
  const wt9 = I.waveTrend(bars, 9, 12, 4, 'first');
  for (let i = 40; i < bars.length; i++) {
    const b = bars[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const x = I.crossAt(wt.wt1, wt.wt2, i);
    const refEv = w1Map.get(sym + '|' + b.openTime);
    if (!refEv && x === 0) continue;
    const D = refEv ? refEv.dir : x;
    const zone = D === 1 ? -wt.wt2[i] : wt.wt2[i];
    if (!refEv && zone < 45) continue;
    const b5 = Math.max(...bars.slice(i - 4, i + 1).map((z) => (D === 1 ? (z.open - z.low) / z.low * 100 : (z.high - z.open) / z.open * 100)));
    // Son 5 mumda RSI ucu
    let minExt = 99;
    for (let j = i - 4; j <= i; j++) {
      const c2 = closes.slice(0, j + 1);
      c2[j] = D === 1 ? bars[j].low : bars[j].high;
      const rj = I.rsi(c2).at(-1);
      if (Number.isFinite(rj)) minExt = Math.min(minExt, D === 1 ? rj : 100 - rj);
    }
    const vol20 = bars.slice(i - 20, i).reduce((a, z) => a + z.quoteVolume, 0) / 20;
    const rec = {
      sym, day: new Date(b.openTime).toISOString().slice(0, 10), openTime: b.openTime,
      y: Boolean(refEv && refEv.dir === D), D, x,
      wt1: D * wt.wt1[i], wt2: D * wt.wt2[i], zone,
      rsi: D === 1 ? rsi[i] : 100 - rsi[i],
      sma: D === 1 ? sma14[i] : 100 - sma14[i],
      k: D === 1 ? sr.k[i] : 100 - sr.k[i],
      d: D === 1 ? sr.d[i] : 100 - sr.d[i],
      b5, minExt,
      qv: b.quoteVolume, qv20: vol20,
      volRatio: vol20 > 0 ? b.quoteVolume / vol20 : 0,
      barsListed: i,
    };
    (rec.y ? w1Pos : w1Neg).push(rec);
  }
}
console.log(`1d #W1 (00:00): pos=${w1Pos.length} / ${w1Map.size} | neg (WTx & |wt2|>=45)=${w1Neg.length}`);
const w1All = [...w1Pos, ...w1Neg];
function testW1(name, fn) {
  let tp = 0, fp = 0;
  for (const c of w1All) if (fn(c)) { if (c.y) tp++; else fp++; }
  const fnC = w1Pos.length - tp;
  const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, w1Pos.length);
  console.log(`${name.padEnd(50)} | TP=${String(tp).padStart(4)} FP=${String(fp).padStart(4)} FN=${String(fnC).padStart(4)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
}
testW1('WT cross & zone>=53', (c) => c.x === c.D && c.zone >= 53);
testW1('WT cross & zone>=53 & minExt<=30', (c) => c.x === c.D && c.zone >= 53 && c.minExt <= 30);
testW1('WT cross & zone>=53 & b5>=1', (c) => c.x === c.D && c.zone >= 53 && c.b5 >= 1);
testW1('WT cross & zone>=60', (c) => c.x === c.D && c.zone >= 60);
testW1('WT cross & zone>=53 & wt1<=-53', (c) => c.x === c.D && c.zone >= 53 && c.wt1 <= -53);
testW1('WT cross & zone>=53 & qv>=5M', (c) => c.x === c.D && c.zone >= 53 && c.qv >= 5e6);

// 1d #W1 FP'lerin neden FP oldugunu incele (hangi tarihlerde / hangi coinlerde?)
const w1FpByMonth = {};
const w1TpByMonth = {};
for (const c of w1All.filter((c) => c.x === c.D && c.zone >= 53)) {
  const m = c.day.slice(0, 7);
  if (c.y) w1TpByMonth[m] = (w1TpByMonth[m] || 0) + 1;
  else w1FpByMonth[m] = (w1FpByMonth[m] || 0) + 1;
}
console.log('1d #W1 (zone>=53) aylara gore TP:', w1TpByMonth, '| FP:', w1FpByMonth);
const w1FpSamples = w1Neg.filter((c) => c.x === c.D && c.zone >= 53 && c.day >= '2026-10-01');
console.log(`Ekim 2026 1d #W1 (zone>=53): TP=${w1Pos.filter((c) => c.x === c.D && c.zone >= 53 && c.day >= '2026-10-01').length} FP=${w1FpSamples.length}`);
for (const c of w1FpSamples.slice(0, 15)) {
  console.log(`  FP ${c.sym.padEnd(14)} ${c.day} D=${c.D} | wt1=${c.wt1.toFixed(1)} wt2=${c.wt2.toFixed(1)} rsi=${c.rsi.toFixed(1)} minExt=${c.minExt.toFixed(1)} b5=${c.b5.toFixed(1)}% qv=${(c.qv / 1e6).toFixed(1)}M listed=${c.barsListed}`);
}
