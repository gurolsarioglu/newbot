'use strict';
// Adim 14: Tam Hammer ailesi final dogrulamasi:
//  1) 1d-hammer-pro (#W1, #R1, #S1) — cooldown dahil tam Precision/Recall/F1 + 1g/3g/7g getiri
//  2) 1m #R1 — epizot bazli (30 dk tekrarsiz) tam Precision/Recall/F1 + 15dk/60dk getiri
//  3) 1m #W1 — yeni |wt1|>=55 & |wt2|>=55 kuralinin TRAIN+HOLD Precision/Recall/F1 + 15dk/60dk getiri
//  4) 1m #S1 — epizot bazli (±5 dk) gercek eslesme orani + 15dk/60dk getiri (yildizli vs hepsi)
//  5) hammer-pro-plus ve hammer turetme dogrulamasi

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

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

const byKey = new Map(), kr1m = new Map();
for (const f of fs.readdirSync(CACHE)) {
  let m = f.match(/^kr_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
  if (m) { if (!kr1m.has(m[1])) kr1m.set(m[1], []); kr1m.get(m[1]).push({ f, s: +m[2], e: +m[3] }); continue; }
  m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (m) { const k = m[1] + '|' + m[2]; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(f); }
}
const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7] });
const memo = new Map();
function loadTf(sym, tf) {
  const k = sym + '|' + tf;
  if (memo.has(k)) return memo.get(k);
  const map = new Map();
  for (const f of byKey.get(k) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  const out = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  memo.set(k, out);
  return out;
}
function load1m(sym, from, to) {
  const list = kr1m.get(sym); if (!list) return [];
  const map = new Map();
  for (const it of list) {
    if (it.e < from || it.s > to) continue;
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, it.f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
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
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ==================== 1) 1D-HAMMER-PRO FINAL SKORLARI + GETIRI ====================
console.log('==================== 1) 1D-HAMMER-PRO (4 AY, 784 COIN) ====================');
const ref1d = loadRef('1d-hammer-pro');
const w1Map1d = new Map(), r1Map1d = new Map(), s1Map1d = new Map();
for (const r of ref1d) {
  const dayStart = Math.floor(r.t / 864e5) * 864e5;
  if (r.st === '#W1' && r.createdAt.slice(11, 13) === '00') w1Map1d.set(`${r.sym}|${dayStart - 864e5}|${r.dir}`, r);
  if (r.st === '#R1') r1Map1d.set(`${r.sym}|${dayStart - 864e5}`, r);
  if (r.st === '#S1') s1Map1d.set(`${r.sym}|${dayStart}|${r.dir}`, r);
}
const syms1d = [...new Set([...byKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0_1d = Date.parse('2026-07-09T00:00:00Z'), T1_1d = Date.parse('2026-10-30T00:00:00Z');

const res1d = { W1: [], R1: [], S1: [] };
let tot1d = { W1: 0, R1: 0, S1: 0 };

for (const sym of syms1d) {
  const b1d = loadTf(sym, '1d');
  if (b1d.length < 60) continue;
  const cl = b1d.map((b) => b.close);
  const { st, rsi } = rsiState(cl, 14);
  const sma = I.sma(rsi, 14);
  const wt = I.waveTrend(b1d, 10, 21, 4, 'first');

  const b1h = loadTf(sym, '1h');
  const hByDay = new Map();
  for (const h of b1h) {
    const d = Math.floor(h.openTime / 864e5) * 864e5;
    if (!hByDay.has(d)) hByDay.set(d, []);
    hByDay.get(d).push(h);
  }

  let lastW1Same = { 1: -1e15, '-1': -1e15 };
  let lastS1Same = { 1: -1e15, '-1': -1e15 };
  let lastR1 = -1e15;

  for (let i = 40; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < T0_1d || b.openTime >= T1_1d) continue;
    const ret = (days, D) => (i + days < b1d.length ? D * (b1d[i + days].close / b.close - 1) * 100 : NaN);

    // #W1
    const refW1U = w1Map1d.has(`${sym}|${b.openTime}|1`), refW1D = w1Map1d.has(`${sym}|${b.openTime}|-1`);
    if (refW1U) tot1d.W1++;
    if (refW1D) tot1d.W1++;
    const wx = I.crossAt(wt.wt1, wt.wt2, i);
    if (wx !== 0) {
      const z1 = wx === 1 ? -wt.wt1[i] : wt.wt1[i];
      const z2 = wx === 1 ? -wt.wt2[i] : wt.wt2[i];
      if (z1 >= 55 && z2 >= 55 && b.openTime - lastW1Same[wx] >= 5 * 864e5) {
        lastW1Same[wx] = b.openTime;
        res1d.W1.push({ y: wx === 1 ? refW1U : refW1D, D: wx, r1: ret(1, wx), r3: ret(3, wx), r7: ret(7, wx) });
      }
    }

    // #R1
    const refR1 = r1Map1d.has(`${sym}|${b.openTime}`);
    if (refR1) tot1d.R1++;
    if (rsi[i] >= 71 && (rsi[i - 1] - rsi[i]) >= 5 && sma[i] >= 65 && b.openTime - lastR1 >= 2 * 864e5) {
      lastR1 = b.openTime;
      res1d.R1.push({ y: refR1, D: -1, r1: ret(1, -1), r3: ret(3, -1), r7: ret(7, -1) });
    }

    // #S1 (saatlik kapanislarda)
    const hours = hByDay.get(b.openTime);
    if (hours && hours.length >= 20) {
      for (const D of [1, -1]) {
        const refS1 = s1Map1d.has(`${sym}|${b.openTime}|${D}`);
        if (refS1) tot1d.S1++;
        const prevR = rsi[i - 1], prevS = sma[i - 1];
        if (!Number.isFinite(prevR) || !Number.isFinite(prevS)) continue;
        if (D * (prevR - prevS) < 0 && b.openTime - lastS1Same[D] >= 3 * 864e5) {
          const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
          for (const h of hours) {
            const r = liveRsi1(st[i - 1], cl[i - 1], h.close, 14);
            const s = (sum13 + r) / 14;
            const extR = D === 1 ? r : 100 - r;
            if (D * (r - s) >= 0 && extR <= 29.5) {
              lastS1Same[D] = b.openTime;
              const retH = (days) => (i + days < b1d.length ? D * (b1d[i + days].close / h.close - 1) * 100 : NaN);
              res1d.S1.push({ y: refS1, D, r1: retH(1), r3: retH(3), r7: retH(7) });
              break;
            }
          }
        }
      }
    }
  }
}

const avg = (a) => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
const win = (a) => { const v = a.filter(Number.isFinite); return v.length ? Math.round(100 * v.filter((x) => x > 0).length / v.length) : 0; };
for (const k of ['W1', 'R1', 'S1']) {
  const arr = res1d[k];
  const tp = arr.filter((x) => x.y).length, fp = arr.length - tp, fn = tot1d[k] - tp;
  const p = tp / Math.max(1, arr.length), r = tp / Math.max(1, tot1d[k]), f1 = 2 * p * r / Math.max(1e-9, p + r);
  console.log(`  1d #${k} | TP=${String(tp).padStart(4)} FP=${String(fp).padStart(3)} FN=${String(fn).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}% | 1g=${avg(arr.map((x) => x.r1)).toFixed(2)}% (kaz ${win(arr.map((x) => x.r1))}%) | 3g=${avg(arr.map((x) => x.r3)).toFixed(2)}% (kaz ${win(arr.map((x) => x.r3))}%) | 7g=${avg(arr.map((x) => x.r7)).toFixed(2)}% (kaz ${win(arr.map((x) => x.r7))}%)`);
}

// ==================== 2) 1M HAMMER-PRO EPIZOT BAZLI FINAL + GETIRI ====================
console.log('\n==================== 2) 1M HAMMER-PRO (TRAIN + HOLD BIRLESIK EPIZOT) ====================');
const proAll = loadRef('hammer-pro');
const WINDOWS = [
  { name: 'TRAIN', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];
const syms1m = [...kr1m.keys()];

const m1Res = { R1: [], W1: [], S1: [], S1_STAR: [] };
const m1RefTot = { R1: 0, W1: 0, S1: 0, S1_STAR: 0 };

for (const W of WINDOWS) {
  const seedW1 = new Map();
  for (const r of proAll) { if (r.t >= W.from) break; if (r.st === '#W1') seedW1.set(r.sym, { D: r.dir, t: r.t }); }
  const refByStrat = { R1: [], W1: [], S1: [] };
  for (const r of proAll) {
    if (r.t < W.from || r.t > W.to) continue;
    if (r.st === '#R1') refByStrat.R1.push(r);
    if (r.st === '#W1') refByStrat.W1.push(r);
    if (r.st === '#S1') refByStrat.S1.push(r);
  }
  const usedR1 = new Set(), usedW1 = new Set(), usedS1 = new Set();

  // Sadece 1m verisi olan coinlerdeki referanslari say
  const activeSyms = new Set();
  for (const sym of syms1m) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 2 * 3600e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;
    activeSyms.add(sym);

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const wt = I.waveTrend(b1, 10, 21, 4, 'first');
    const ema20 = I.ema(cl, 20, 'first');
    const bbMid = I.sma(cl, 20);
    const b5 = [];
    for (const x of b1) {
      const ot = Math.floor(x.openTime / 300e3) * 300e3;
      const last = b5.at(-1);
      if (!last || last.openTime !== ot) b5.push({ openTime: ot, open: x.open, high: x.high, low: x.low, close: x.close, closeTime: ot + 300e3 - 1 });
      else { last.high = Math.max(last.high, x.high); last.low = Math.min(last.low, x.low); last.close = x.close; }
    }
    const cl5 = b5.map((x) => x.close);
    const { st: st5, rsi: rsi5 } = rsiState(cl5, 14);
    const sr5 = I.stochRsi(cl5, 14, 14, 3, 3);
    const idx5 = new Map(b5.map((x, k) => [x.openTime, k]));

    const b1h = loadTf(sym, '1h'), cl1h = b1h.map((x) => x.close);
    const { st: st1h } = b1h.length > 30 ? rsiState(cl1h, 14) : { st: [] };
    const b1w = loadTf(sym, '1w');

    const getOut = (i, D) => {
      if (i + 60 >= b1.length) return null;
      const p = b1[i].close;
      let hi = -Infinity, lo = Infinity;
      for (let k = i + 1; k <= i + 60; k++) { hi = Math.max(hi, b1[k].high); lo = Math.min(lo, b1[k].low); }
      return {
        r15: D * (b1[i + 15].close / p - 1) * 100,
        r60: D * (b1[i + 60].close / p - 1) * 100,
        mfe: D === 1 ? (hi / p - 1) * 100 : (1 - lo / p) * 100,
        mae: D === 1 ? (lo / p - 1) * 100 : (1 - hi / p) * 100,
      };
    };

    const lastW1 = seedW1.get(sym) ? { ...seedW1.get(sym) } : null;
    let curW1 = lastW1;
    let lastR1At = -1e15;
    const lastS1At = { 1: -1e15, '-1': -1e15 };
    const lastS1StarAt = { 1: -1e15, '-1': -1e15 };

    for (let i = 60; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;

      const get5m = () => {
        const j5 = (idx5.get(Math.floor(b.openTime / 300e3) * 300e3) ?? -1) - 1;
        if (j5 < 20) return { r5: NaN, k5: NaN };
        const r5 = liveRsi1(st5[j5], cl5[j5], b.close, 14);
        const win = [...rsi5.slice(j5 - 12, j5 + 1), r5];
        const mn = Math.min(...win), mx = Math.max(...win);
        const rawL = mx === mn ? 0 : 100 * (r5 - mn) / (mx - mn);
        return { r5, k5: (sr5.raw[j5 - 1] + sr5.raw[j5] + rawL) / 3 };
      };
      const getH1 = () => {
        let jh = -1; for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime < b.openTime) { jh = k; break; }
        let rng24 = NaN, r1hL = NaN;
        if (jh >= 24) {
          let hi = -Infinity, lo = Infinity;
          for (let k = jh - 23; k <= jh; k++) { hi = Math.max(hi, b1h[k].high); lo = Math.min(lo, b1h[k].low); }
          rng24 = (hi / lo - 1) * 100; r1hL = liveRsi1(st1h[jh], cl1h[jh], b.close, 14);
        }
        let pivD = NaN;
        if (b1w.length >= 2) {
          let jw = -1; for (let k = b1w.length - 1; k >= 0; k--) if (b1w[k].closeTime < b.openTime) { jw = k; break; }
          if (jw >= 0) {
            const pw = b1w[jw], P = (pw.high + pw.low + pw.close) / 3, r = pw.high - pw.low;
            pivD = Math.min(...[P, P + .382 * r, P - .382 * r, P + .618 * r, P - .618 * r, P + r, P - r].map((v) => Math.abs(b.close - v) / b.close * 100));
          }
        }
        return { rng24, r1hL, pivD };
      };

      // --- #R1 (30 dk epizot tekrarsiz) ---
      if (rsi[i] >= 71 && (rsi[i - 1] - rsi[i]) >= 5 && sma[i] >= 65 && b.openTime - lastR1At >= 30 * 60e3) {
        const dist20 = (b.close / ema20[i] - 1) * 100;
        const chg15 = (b.close / b1[i - 15].close - 1) * 100;
        if (dist20 >= 4.5 && chg15 >= 9) {
          const { r5 } = get5m(), { r1hL } = getH1();
          if (r5 >= 70 && r1hL >= 70) {
            lastR1At = b.openTime;
            const m = refByStrat.R1.find((r) => !usedR1.has(r.id) && r.sym === sym && Math.abs(r.t - (b.openTime + 60e3)) <= 300e3);
            if (m) usedR1.add(m.id);
            m1Res.R1.push({ sym, t: b.openTime, y: Boolean(m), D: -1, out: getOut(i, -1) });
          }
        }
      }

      // --- #W1 (|wt1|>=55 & |wt2|>=55 + imp5>=1 + minExt<=26.5 + rng24<=18 + piv<=9 + 96h) ---
      const wx = I.crossAt(wt.wt1, wt.wt2, i);
      if (wx !== 0) {
        const z1 = wx === 1 ? -wt.wt1[i] : wt.wt1[i], z2 = wx === 1 ? -wt.wt2[i] : wt.wt2[i];
        if (z1 >= 55 && z2 >= 55) {
          let imp5 = 0, minExt = 99;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k], v = wx === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
            if (v > imp5) imp5 = v;
            const rk = liveRsi1(st[k - 1], cl[k - 1], wx === 1 ? x.low : x.high, 14);
            if (Number.isFinite(rk)) minExt = Math.min(minExt, wx === 1 ? rk : 100 - rk);
          }
          if (imp5 >= 1.0 && minExt <= 26.5) {
            const { rng24, pivD } = getH1();
            if (!(rng24 > 18) && !(pivD > 9) && !(curW1 && curW1.D === wx && b.openTime - curW1.t < 96 * 3600e3)) {
              curW1 = { D: wx, t: b.openTime };
              const m = refByStrat.W1.find((r) => !usedW1.has(r.id) && r.sym === sym && r.dir === wx && Math.abs(r.t - (b.openTime + 60e3)) <= 180e3);
              if (m) usedW1.add(m.id);
              m1Res.W1.push({ sym, t: b.openTime, y: Boolean(m), D: wx, out: getOut(i, wx) });
            }
          }
        }
      }

      // --- #S1 (epizot 30 dk tekrarsiz, ±5 dk esleme) ---
      const prevR = rsi[i - 1], prevS = sma[i - 1];
      if (Number.isFinite(prevR) && Number.isFinite(prevS)) {
        for (const D of [1, -1]) {
          const extPrevS = D === 1 ? prevS : 100 - prevS;
          if (extPrevS >= 30 || D * (prevR - prevS) >= 0) continue;
          const rBest = liveRsi1(st[i - 1], cl[i - 1], D === 1 ? b.high : b.low, 14);
          const sBest = (rsi.slice(i - 13, i).reduce((a, v) => a + v, 0) + rBest) / 14;
          if (!(D * (rBest - sBest) >= 0)) continue;
          let imp5 = 0, hi5 = -Infinity, lo5 = Infinity;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k], v = D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
            if (v > imp5) imp5 = v; hi5 = Math.max(hi5, x.high); lo5 = Math.min(lo5, x.low);
          }
          const rng5 = (hi5 / lo5 - 1) * 100;
          const dist20 = (b.close / ema20[i] - 1) * 100 * D;
          const { k5 } = get5m();
          const extK5 = D === 1 ? k5 : 100 - k5;
          if (rng5 >= 1.5 && dist20 <= -1.5 && extK5 <= 15 && b.openTime - lastS1At[D] >= 30 * 60e3) {
            lastS1At[D] = b.openTime;
            const m = refByStrat.S1.find((r) => !usedS1.has(r.id) && r.sym === sym && r.dir === D && Math.abs(r.t - b.openTime) <= 300e3);
            if (m) usedS1.add(m.id);
            m1Res.S1.push({ sym, t: b.openTime, y: Boolean(m), D, imp5, out: getOut(i, D) });
            if (imp5 >= 2.0 && b.openTime - lastS1StarAt[D] >= 30 * 60e3) {
              lastS1StarAt[D] = b.openTime;
              m1Res.S1_STAR.push({ sym, t: b.openTime, y: Boolean(m), D, imp5, out: getOut(i, D) });
            }
          }
        }
      }
    }
  }
  for (const r of refByStrat.R1) if (activeSyms.has(r.sym)) m1RefTot.R1++;
  for (const r of refByStrat.W1) if (activeSyms.has(r.sym)) m1RefTot.W1++;
  for (const r of refByStrat.S1) if (activeSyms.has(r.sym)) m1RefTot.S1++;
}

for (const k of ['R1', 'W1', 'S1', 'S1_STAR']) {
  const arr = m1Res[k];
  const tp = arr.filter((x) => x.y).length, fp = arr.length - tp;
  const tot = m1RefTot[k] || tp;
  const p = tp / Math.max(1, arr.length), r = tp / Math.max(1, tot), f1 = 2 * p * r / Math.max(1e-9, p + r);
  const outs = arr.map((x) => x.out).filter(Boolean);
  const mfe1 = outs.length ? Math.round(100 * outs.filter((o) => o.mfe >= 1).length / outs.length) : 0;
  console.log(`  1m #${k.padEnd(7)} | n=${String(arr.length).padStart(3)} (TP=${String(tp).padStart(3)}/${String(tot).padStart(3)} FP=${String(fp).padStart(3)}) | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}% | 15dk=${avg(outs.map((o) => o.r15)).toFixed(2)}% | 1sa=${avg(outs.map((o) => o.r60)).toFixed(2)}% (kaz ${win(outs.map((o) => o.r60))}%) | lehte>=1%:${mfe1}% | mae=${avg(outs.map((o) => o.mae)).toFixed(2)}%`);
}
