'use strict';
// Adim 8: 1d #S1 (hizli O(1) artimli RSI) + 1m hammer-pro (#R1, #W1, #S1) tam kural taramasi.
// Tum 1m/5m/1h/1d verileri parity/data/cache'ten salt-okunur yuklenir; ag istegi SIFIR.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

// Incremental Wilder RSI state for O(1) live RSI calculation
function rsiState(closes, n = 14) {
  const st = new Array(closes.length).fill(null);
  const rsi = new Array(closes.length).fill(NaN);
  let g = 0, l = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i < n) { g += up; l += dn; continue; }
    if (i === n) { g = (g + up) / n; l = (l + dn) / n; }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    st[i] = { g, l };
    rsi[i] = l === 0 ? (g === 0 ? 50 : 100) : g === 0 ? 0 : 100 - 100 / (1 + g / l);
  }
  return { st, rsi };
}
function liveRsi1(st, prevClose, px, n = 14) {
  if (!st) return NaN;
  const d = px - prevClose;
  const g = (st.g * (n - 1) + Math.max(d, 0)) / n;
  const l = (st.l * (n - 1) + Math.max(-d, 0)) / n;
  return l === 0 ? (g === 0 ? 50 : 100) : g === 0 ? 0 : 100 - 100 / (1 + g / l);
}

const filesByKey = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d)_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const k = m[1] + '|' + m[2];
  if (!filesByKey.has(k)) filesByKey.set(k, []);
  filesByKey.get(k).push(f);
}

const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7] });
function loadBars(sym, tf, filterFn) {
  const k = sym + '|' + tf;
  const list = filesByKey.get(k);
  if (!list || !list.length) return [];
  const map = new Map();
  for (const f of list) {
    if (filterFn && !filterFn(f)) continue;
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  return [...map.values()].sort((a, b) => a.openTime - b.openTime);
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
    const rsi = {}, srsi = {};
    const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = +v;
    const sl = txt.match(/^SRSI:(.*)$/m); if (sl) for (const [, tf, v] of sl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = +v;
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, price, rsi, srsi });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ==================== BOLUM A: HIZLI 1D #S1 ====================
console.log('==================== BOLUM A: 1D #S1 SAATLIK KAPANISLARDA (O(1)) ====================');
const d1Ref = loadRef('1d-hammer-pro');
const s1Map1d = new Map();
for (const r of d1Ref) {
  if (r.st === '#S1') {
    const dayStart = Math.floor(r.t / 864e5) * 864e5;
    s1Map1d.set(`${r.sym}|${dayStart}|${r.dir}`, r);
  }
}
const syms1d = [...new Set([...filesByKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0_1d = Date.parse('2026-07-09T00:00:00Z'), T1_1d = Date.parse('2026-10-30T00:00:00Z');
const s1Rows1d = [];
for (const sym of syms1d) {
  const b1d = loadBars(sym, '1d');
  const b1h = loadBars(sym, '1h');
  if (b1d.length < 40 || b1h.length < 100) continue;
  const cl = b1d.map((b) => b.close);
  const { st, rsi } = rsiState(cl, 14);
  const sma = I.sma(rsi, 14);
  const hByDay = new Map();
  for (const h of b1h) {
    const d = Math.floor(h.openTime / 864e5) * 864e5;
    if (!hByDay.has(d)) hByDay.set(d, []);
    hByDay.get(d).push(h);
  }
  for (let i = 28; i < b1d.length; i++) {
    const dayMs = b1d[i].openTime;
    if (dayMs < T0_1d || dayMs >= T1_1d) continue;
    const hours = hByDay.get(dayMs);
    if (!hours || hours.length < 20) continue;
    for (const D of [1, -1]) {
      const refEv = s1Map1d.get(`${sym}|${dayMs}|${D}`);
      const prevR = rsi[i - 1], prevS = sma[i - 1];
      if (!Number.isFinite(prevR) || !Number.isFinite(prevS)) continue;
      if (!refEv && D * (prevR - prevS) >= 0) continue;
      const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
      let firstCross = null;
      if (D * (prevR - prevS) < 0) {
        for (const h of hours) {
          const r = liveRsi1(st[i - 1], cl[i - 1], h.close, 14);
          const s = (sum13 + r) / 14;
          if (D * (r - s) >= 0) {
            firstCross = { h, r, s, extR: D === 1 ? r : 100 - r, extS: D === 1 ? s : 100 - s, extPrevR: D === 1 ? prevR : 100 - prevR, extPrevS: D === 1 ? prevS : 100 - prevS };
            break;
          }
        }
      }
      if (!refEv && (!firstCross || firstCross.extR > 32)) continue;
      s1Rows1d.push({ sym, day: new Date(dayMs).toISOString().slice(0, 10), D, y: Boolean(refEv), fc: firstCross, ref: refEv || null, extPrevR: D === 1 ? prevR : 100 - prevR, extPrevS: D === 1 ? prevS : 100 - prevS });
    }
  }
}
const s1Pos1d = s1Rows1d.filter((r) => r.y).length;
function sc1dS1(name, fn) {
  let tp = 0, fp = 0;
  for (const r of s1Rows1d) if (fn(r)) { if (r.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), rc = tp / Math.max(1, s1Pos1d);
  console.log(`  ${name.padEnd(50)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(3)} FN=${String(s1Pos1d - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(rc * 100).toFixed(1)}% F1=${(200 * p * rc / Math.max(1e-9, p + rc)).toFixed(1)}%`);
}
for (const thr of [28.5, 29.0, 29.5, 30.0]) {
  sc1dS1(`1h close cross & extR<=${thr}`, (r) => r.fc && r.fc.extR <= thr);
  sc1dS1(`1h close cross & extR<=${thr} & extS<=${thr}`, (r) => r.fc && r.fc.extR <= thr && r.fc.extS <= thr);
}
console.log('  1d #S1 FP ornekleri (extR<=29.5):');
for (const r of s1Rows1d.filter((x) => !x.y && x.fc && x.fc.extR <= 29.5).slice(0, 12)) {
  console.log(`    FP ${r.sym.padEnd(14)} ${r.day} D=${r.D} | prevR=${r.extPrevR.toFixed(1)} prevS=${r.extPrevS.toFixed(1)} -> extR=${r.fc.extR.toFixed(1)} extS=${r.fc.extS.toFixed(1)}`);
}

// ==================== BOLUM B: 1M HAMMER-PRO (#R1, #W1, #S1) ====================
// 20.10 16:00 -> 25.10 16:00 UTC arasi kr_1m cache olan tum coinler!
console.log('\n==================== BOLUM B: 1M HAMMER-PRO ANALIZI (20.10-25.10) ====================');
const proRef = loadRef('hammer-pro');
// Hangi tarih araliginda en cok 1m cache var?
const kr1mWindows = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^kr_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const win = `${new Date(+m[2]).toISOString().slice(5, 16)}..${new Date(+m[3]).toISOString().slice(5, 16)}`;
  kr1mWindows.set(win, (kr1mWindows.get(win) || 0) + 1);
}
console.log('En buyuk 1m cache pencereleri:', [...kr1mWindows.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6));

// 24.10 16:00 -> 25.10 16:00 (train) ve 20.10 16:00 -> 21.10 16:00 (holdout) icin test!
const WINDOWS = [
  { name: 'TRAIN (24-25.10)', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD  (20-21.10)', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];

const syms1m = [...new Set([...filesByKey.keys()].filter((k) => k.endsWith('|1m')).map((k) => k.split('|')[0]))];
console.log('1m cache coin sayisi:', syms1m.length);

for (const W of WINDOWS) {
  console.log(`\n--- ${W.name} ---`);
  const refW = proRef.filter((r) => r.t >= W.from && r.t <= W.to);
  const refR1 = new Map(), refW1 = new Map(), refS1 = new Map();
  for (const r of refW) {
    const closeMin = Math.floor(r.t / 60e3) * 60e3; // bar closeTime + 1
    if (r.st === '#R1') refR1.set(r.sym + '|' + (closeMin - 60e3), r);
    if (r.st === '#W1') refW1.set(r.sym + '|' + (closeMin - 60e3) + '|' + r.dir, r);
    if (r.st === '#S1') refS1.set(r.sym + '|' + closeMin + '|' + r.dir, r);
  }
  console.log(`Referans: R1=${refR1.size}, W1=${refW1.size}, S1=${refS1.size}`);

  const r1C = [], w1C = [], s1C = [];
  let loadedSyms = 0;

  for (const sym of syms1m) {
    const b1 = loadBars(sym, '1m', (f) => {
      const m = f.match(/^kr_[A-Z0-9]+_1m_(\d+)_(\d+)\.json$/);
      return m && +m[2] >= W.from && +m[1] <= W.to;
    });
    if (b1.length < 300) continue;
    // Pencereyi kapsiyor mu?
    if (b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;
    loadedSyms++;

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const wt = I.waveTrend(b1, 10, 21, 4, 'first');

    // 5m mumlar (1m'den uret - sifir ekstra I/O, birebir Binance 5m!)
    const b5 = [];
    for (const x of b1) {
      const ot = Math.floor(x.openTime / 300e3) * 300e3;
      const last = b5.at(-1);
      if (!last || last.openTime !== ot) b5.push({ openTime: ot, open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume, closeTime: ot + 300e3 - 1 });
      else { last.high = Math.max(last.high, x.high); last.low = Math.min(last.low, x.low); last.close = x.close; last.volume += x.volume; }
    }
    const cl5 = b5.map((b) => b.close);
    const sr5 = I.stochRsi(cl5, 14, 14, 3, 3);
    const r5Idx = new Map(b5.map((b, idx) => [b.openTime, idx]));

    for (let i = 60; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;

      // 5m index (son kapanmis 5m mum)
      const ot5 = Math.floor(b.openTime / 300e3) * 300e3;
      const j5 = (r5Idx.get(ot5) ?? -1) - 1;
      const r5Val = j5 >= 15 ? sr5.rsi[j5] : NaN;
      const k5Val = j5 >= 15 ? sr5.k[j5] : NaN;

      // --- 1) #R1 (bar close) ---
      const yR1 = refR1.has(sym + '|' + b.openTime);
      const drop = rsi[i - 1] - rsi[i];
      if (yR1 || (rsi[i] >= 70 && drop >= 4.5)) {
        const bDn5 = Math.max(...b1.slice(i - 4, i + 1).map((x) => (x.high - x.open) / x.open * 100));
        r1C.push({ sym, t: b.openTime, y: yR1, rsi: rsi[i], rsiP: rsi[i - 1], drop, sma: sma[i], r5: r5Val, k5: k5Val, bDn5, qv: b.quoteVolume });
      }

      // --- 2) #W1 (bar close) ---
      const wx = I.crossAt(wt.wt1, wt.wt2, i);
      const yW1Up = refW1.has(sym + '|' + b.openTime + '|1');
      const yW1Dn = refW1.has(sym + '|' + b.openTime + '|-1');
      if (wx !== 0 || yW1Up || yW1Dn) {
        const D = yW1Up ? 1 : yW1Dn ? -1 : wx;
        const z1 = D === 1 ? -wt.wt1[i] : wt.wt1[i];
        const z2 = D === 1 ? -wt.wt2[i] : wt.wt2[i];
        if (yW1Up || yW1Dn || z2 >= 50) {
          const b5imp = Math.max(...b1.slice(i - 4, i + 1).map((x) => (D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100)));
          let minExt = 99;
          for (let j = i - 4; j <= i; j++) {
            const rj = liveRsi1(st[j - 1], cl[j - 1], D === 1 ? b1[j].low : b1[j].high, 14);
            if (Number.isFinite(rj)) minExt = Math.min(minExt, D === 1 ? rj : 100 - rj);
          }
          w1C.push({
            sym, t: b.openTime, D, y: yW1Up || yW1Dn, wx, z1, z2, b5imp, minExt,
            rsi: D === 1 ? rsi[i] : 100 - rsi[i],
            r5: D === 1 ? r5Val : 100 - r5Val,
            k5: D === 1 ? k5Val : 100 - k5Val,
          });
        }
      }

      // --- 3) #S1 (intrabar on bar i) ---
      const prevR = rsi[i - 1], prevS = sma[i - 1];
      if (Number.isFinite(prevR) && Number.isFinite(prevS)) {
        for (const D of [1, -1]) {
          const yS1 = refS1.has(sym + '|' + b.openTime + '|' + D);
          const extPrevR = D === 1 ? prevR : 100 - prevR;
          const extPrevS = D === 1 ? prevS : 100 - prevS;
          if (!yS1 && (extPrevR > 32 || D * (prevR - prevS) >= 0)) continue;
          const rBest = liveRsi1(st[i - 1], cl[i - 1], D === 1 ? b.high : b.low, 14);
          const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
          const sBest = (sum13 + rBest) / 14;
          const cross = D * (prevR - prevS) < 0 && D * (rBest - sBest) >= 0;
          if (!yS1 && !cross) continue;
          const b5imp = Math.max(...b1.slice(i - 4, i + 1).map((x) => (D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100)));
          s1C.push({
            sym, t: b.openTime, D, y: yS1, cross, extPrevR, extPrevS,
            extR5: D === 1 ? r5Val : 100 - r5Val,
            extK5: D === 1 ? k5Val : 100 - k5Val,
            b5imp,
          });
        }
      }
    }
  }
  console.log(`Yuklenen 1m coin: ${loadedSyms}`);

  // R1 sonuclari
  const r1P = r1C.filter((c) => c.y).length;
  console.log(`  [1m #R1] toplam pos=${r1P}:`);
  for (const [nm, fn] of [
    ['rsi>=71 & drop>=5 & sma>=65', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65],
    ['rsi>=71 & drop>=5 & sma>=65 & r5>=65', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 65],
    ['rsi>=71 & drop>=5 & sma>=65 & r5>=70 & bDn5>=1.5', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.bDn5 >= 1.5],
  ]) {
    let tp = 0, fp = 0; for (const c of r1C) if (fn(c)) { if (c.y) tp++; else fp++; }
    console.log(`    ${nm.padEnd(50)} | TP=${tp} FP=${fp} FN=${r1P - tp}`);
  }

  // W1 sonuclari
  const w1P = w1C.filter((c) => c.y).length;
  console.log(`  [1m #W1] toplam pos=${w1P}:`);
  for (const [nm, fn] of [
    ['wx==D & z2>=53', (c) => c.wx === c.D && c.z2 >= 53],
    ['wx==D & z1>=55 & z2>=55', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55],
    ['wx==D & z1>=55 & z2>=55 & b5>=1', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.b5imp >= 1],
    ['wx==D & z1>=55 & z2>=55 & minExt<=26.5', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.minExt <= 26.5],
    ['wx==D & z1>=55 & z2>=55 & b5>=1 & minExt<=26.5', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.b5imp >= 1 && c.minExt <= 26.5],
    ['wx==D & z1>=55 & z2>=55 & r5<=40', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.r5 <= 40],
    ['wx==D & z1>=55 & z2>=55 & k5<=20', (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.k5 <= 20],
  ]) {
    let tp = 0, fp = 0; for (const c of w1C) if (fn(c)) { if (c.y) tp++; else fp++; }
    const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, w1P);
    console.log(`    ${nm.padEnd(50)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(4)} FN=${String(w1P - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
  }

  // S1 sonuclari
  const s1P = s1C.filter((c) => c.y).length;
  console.log(`  [1m #S1] toplam pos=${s1P}:`);
  for (const [nm, fn] of [
    ['cross & extPrevS<30', (c) => c.cross && c.extPrevS < 30],
    ['cross & extPrevS<30 & extR5<=35 & extK5<=15', (c) => c.cross && c.extPrevS < 30 && c.extR5 <= 35 && c.extK5 <= 15],
    ['cross & extPrevS<30 & extR5<=30 & extK5<=10', (c) => c.cross && c.extPrevS < 30 && c.extR5 <= 30 && c.extK5 <= 10],
    ['cross & extPrevS<30 & extR5<=25 & extK5<=5', (c) => c.cross && c.extPrevS < 30 && c.extR5 <= 25 && c.extK5 <= 5],
  ]) {
    let tp = 0, fp = 0; for (const c of s1C) if (fn(c)) { if (c.y) tp++; else fp++; }
    const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, s1P);
    console.log(`    ${nm.padEnd(50)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(4)} FN=${String(s1P - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
  }
}
