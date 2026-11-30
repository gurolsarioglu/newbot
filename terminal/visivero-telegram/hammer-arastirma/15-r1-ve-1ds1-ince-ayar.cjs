'use strict';
// Adim 15:
//  1) 1m #R1'deki 11 FP ile 4 TP'yi karsilastir (eksik kapı var mi?)
//  2) 1d #S1 cooldown & extR & 1h-wick taramasi
//  3) 1m TRAIN vs HOLD ayri rapor + S1_STAR gercek referans sayisi + Visivero kendi sinyallerinin getirisi
//  4) hammer ve hammer-pro-plus turetme dogrulamasi (tum arsiv)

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
    const boost = +((txt.match(/Boost Value:\s*([0-9.]+)%/) || [])[1] || NaN);
    const star = txt.includes('⭐');
    out.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, star, txt });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ==================== 1) 1D #S1 COOLDOWN & THRESHOLD TARAMASI ====================
console.log('==================== 1) 1D #S1 INCE AYAR ====================');
const ref1d = loadRef('1d-hammer-pro');
const s1Map1d = new Map();
for (const r of ref1d) {
  if (r.st === '#S1') s1Map1d.set(`${r.sym}|${Math.floor(r.t / 864e5) * 864e5}|${r.dir}`, r);
}
const syms1d = [...new Set([...byKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0_1d = Date.parse('2026-07-09T00:00:00Z'), T1_1d = Date.parse('2026-10-30T00:00:00Z');

// Ham saatlik tetik adaylarini topla (hem close hem wick)
const rawS1_1d = [];
let totS1_1d = 0;
for (const sym of syms1d) {
  const b1d = loadTf(sym, '1d');
  if (b1d.length < 60) continue;
  const cl = b1d.map((b) => b.close);
  const { st, rsi } = rsiState(cl, 14);
  const sma = I.sma(rsi, 14);
  const b1h = loadTf(sym, '1h');
  const hByDay = new Map();
  for (const h of b1h) {
    const d = Math.floor(h.openTime / 864e5) * 864e5;
    if (!hByDay.has(d)) hByDay.set(d, []);
    hByDay.get(d).push(h);
  }
  for (let i = 40; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < T0_1d || b.openTime >= T1_1d) continue;
    const hours = hByDay.get(b.openTime);
    if (!hours || hours.length < 20) continue;
    const prevR = rsi[i - 1], prevS = sma[i - 1];
    const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
    for (const D of [1, -1]) {
      const y = s1Map1d.has(`${sym}|${b.openTime}|${D}`);
      if (y) totS1_1d++;
      if (!Number.isFinite(prevR) || !Number.isFinite(prevS)) continue;
      if (D * (prevR - prevS) >= 0) continue;
      let hitCloseExt = Infinity, hitWickExt = Infinity;
      let hitCloseT = null, hitWickT = null;
      for (const h of hours) {
        const rc = liveRsi1(st[i - 1], cl[i - 1], h.close, 14);
        const sc = (sum13 + rc) / 14;
        if (D * (rc - sc) >= 0) {
          const ex = D === 1 ? rc : 100 - rc;
          if (hitCloseT === null) { hitCloseT = h.closeTime; hitCloseExt = ex; }
        }
        const rw = liveRsi1(st[i - 1], cl[i - 1], D === 1 ? h.high : h.low, 14);
        const sw = (sum13 + rw) / 14;
        if (D * (rw - sw) >= 0) {
          const ex = D === 1 ? rw : 100 - rw;
          if (hitWickT === null) { hitWickT = h.closeTime; hitWickExt = ex; }
        }
      }
      if (hitCloseT !== null || hitWickT !== null) {
        const extPrevS = D === 1 ? prevS : 100 - prevS;
        rawS1_1d.push({ sym, t: b.openTime, D, y, hitCloseExt, hitWickExt, extPrevS });
      }
    }
  }
}

for (const mode of ['close', 'wick']) {
  for (const thr of [28.5, 29.0, 29.5, 30.0]) {
    for (const cdDays of [0, 1, 2, 3, 5]) {
      const last = new Map();
      let tp = 0, fp = 0;
      for (const x of rawS1_1d) {
        const val = mode === 'close' ? x.hitCloseExt : x.hitWickExt;
        if (!(val <= thr)) continue;
        const k = x.sym + '|' + x.D;
        if (cdDays > 0 && last.has(k) && x.t - last.get(k) < cdDays * 864e5) continue;
        last.set(k, x.t);
        if (x.y) tp++; else fp++;
      }
      const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, totS1_1d), f1 = 2 * p * r / Math.max(1e-9, p + r);
      if (f1 >= 0.74) {
        console.log(`  mode=${mode.padEnd(5)} ext<=${thr.toFixed(1)} cd=${cdDays}g | TP=${String(tp).padStart(3)}/${totS1_1d} FP=${String(fp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}%`);
      }
    }
  }
}

// ==================== 2) 1M #R1 DETAYLI FP vs TP INCELEMESI ====================
console.log('\n==================== 2) 1M #R1 FP vs TP ANATOMISI ====================');
const proAll = loadRef('hammer-pro');
const WINDOWS = [
  { name: 'TRAIN', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];
const syms1m = [...kr1m.keys()];

for (const W of WINDOWS) {
  const refR1 = proAll.filter((r) => r.st === '#R1' && r.t >= W.from && r.t <= W.to);
  const used = new Set();
  for (const sym of syms1m) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 2 * 3600e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;
    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const ema20 = I.ema(cl, 20, 'first');
    const b5 = [];
    for (const x of b1) {
      const ot = Math.floor(x.openTime / 300e3) * 300e3;
      const last = b5.at(-1);
      if (!last || last.openTime !== ot) b5.push({ openTime: ot, open: x.open, high: x.high, low: x.low, close: x.close, closeTime: ot + 300e3 - 1 });
      else { last.high = Math.max(last.high, x.high); last.low = Math.min(last.low, x.low); last.close = x.close; }
    }
    const cl5 = b5.map((x) => x.close);
    const { st: st5 } = rsiState(cl5, 14);
    const idx5 = new Map(b5.map((x, k) => [x.openTime, k]));
    const b1h = loadTf(sym, '1h'), cl1h = b1h.map((x) => x.close);
    const { st: st1h } = b1h.length > 30 ? rsiState(cl1h, 14) : { st: [] };

    let lastR1 = -1e15;
    for (let i = 60; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;
      if (rsi[i] >= 71 && (rsi[i - 1] - rsi[i]) >= 5 && sma[i] >= 65 && b.openTime - lastR1 >= 30 * 60e3) {
        const dist20 = (b.close / ema20[i] - 1) * 100;
        const chg15 = (b.close / b1[i - 15].close - 1) * 100;
        if (dist20 >= 4.5 && chg15 >= 9) {
          const j5 = (idx5.get(Math.floor(b.openTime / 300e3) * 300e3) ?? -1) - 1;
          const r5 = j5 >= 20 ? liveRsi1(st5[j5], cl5[j5], b.close, 14) : NaN;
          let jh = -1; for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime < b.openTime) { jh = k; break; }
          const r1h = jh >= 24 ? liveRsi1(st1h[jh], cl1h[jh], b.close, 14) : NaN;
          if (r5 >= 70 && r1h >= 70) {
            lastR1 = b.openTime;
            const m = refR1.find((r) => !used.has(r.id) && r.sym === sym && Math.abs(r.t - (b.openTime + 60e3)) <= 300e3);
            if (m) used.add(m.id);
            let boost5 = 0;
            for (let k = i - 4; k <= i; k++) boost5 = Math.max(boost5, (b1[k].high - b1[k].open) / b1[k].open * 100);
            const drop = rsi[i - 1] - rsi[i];
            const barRet = (b.close / b.open - 1) * 100;
            const chg60 = (b.close / b1[i - 60].close - 1) * 100;
            console.log(`  [${W.name}] ${m ? 'TP' : 'FP'} ${sym.padEnd(13)} ${new Date(b.openTime).toISOString().slice(5, 16)} | r1=${rsi[i].toFixed(1)} dr=${drop.toFixed(1)} sma=${sma[i].toFixed(1)} | r5=${r5.toFixed(1)} r1h=${r1h.toFixed(1)} | b5=${boost5.toFixed(1)}% bar=${barRet.toFixed(1)}% c15=${chg15.toFixed(1)}% c60=${chg60.toFixed(1)}% d20=${dist20.toFixed(1)}%`);
          }
        }
      }
    }
  }
}

// ==================== 3) 1M TRAIN vs HOLD AYRI SKOR + VISIVERO KENDI GETIRISI ====================
console.log('\n==================== 3) 1M TRAIN vs HOLD AYRI + VISIVERO KENDI GETIRISI ====================');
const avg = (a) => { const v = a.filter(Number.isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
const win = (a) => { const v = a.filter(Number.isFinite); return v.length ? Math.round(100 * v.filter((x) => x > 0).length / v.length) : 0; };

for (const W of WINDOWS) {
  const seedW1 = new Map();
  for (const r of proAll) { if (r.t >= W.from) break; if (r.st === '#W1') seedW1.set(r.sym, { D: r.dir, t: r.t }); }
  const refByStrat = { R1: [], W1: [], S1: [], S1_STAR: [] };
  for (const r of proAll) {
    if (r.t < W.from || r.t > W.to) continue;
    if (r.st === '#R1') refByStrat.R1.push(r);
    if (r.st === '#W1') refByStrat.W1.push(r);
    if (r.st === '#S1') {
      refByStrat.S1.push(r);
      if (r.star || r.boost >= 2.0) refByStrat.S1_STAR.push(r);
    }
  }
  const used = { R1: new Set(), W1: new Set(), S1: new Set(), S1_STAR: new Set() };
  const mod = { R1: [], W1: [], S1: [], S1_STAR: [] };
  const vvOut = { R1: [], W1: [], S1: [], S1_STAR: [] };
  const refTot = { R1: 0, W1: 0, S1: 0, S1_STAR: 0 };

  const activeSyms = new Set();
  for (const sym of syms1m) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 2 * 3600e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;
    activeSyms.add(sym);
    const barByTime = new Map(b1.map((x, idx) => [x.openTime, idx]));
    const getOut = (i, D) => {
      if (i < 0 || i + 60 >= b1.length) return null;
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

    // Visivero kendi sinyallerinin getirisi
    for (const k of ['R1', 'W1', 'S1', 'S1_STAR']) {
      for (const r of refByStrat[k]) {
        if (r.sym !== sym) continue;
        const ot = Math.floor(r.t / 60e3) * 60e3 - (k === 'S1' || k === 'S1_STAR' ? 0 : 60e3);
        const idx = barByTime.get(ot);
        if (idx !== undefined) {
          const o = getOut(idx, r.dir);
          if (o) vvOut[k].push(o);
        }
      }
    }

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const wt = I.waveTrend(b1, 10, 21, 4, 'first');
    const ema20 = I.ema(cl, 20, 'first');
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

    let curW1 = seedW1.get(sym) ? { ...seedW1.get(sym) } : null;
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
        const winR = [...rsi5.slice(j5 - 12, j5 + 1), r5];
        const mn = Math.min(...winR), mx = Math.max(...winR);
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

      // #R1
      if (rsi[i] >= 71 && (rsi[i - 1] - rsi[i]) >= 5 && sma[i] >= 65 && b.openTime - lastR1At >= 30 * 60e3) {
        const dist20 = (b.close / ema20[i] - 1) * 100;
        const chg15 = (b.close / b1[i - 15].close - 1) * 100;
        if (dist20 >= 4.5 && chg15 >= 9) {
          const { r5 } = get5m(), { r1hL } = getH1();
          if (r5 >= 70 && r1hL >= 70) {
            lastR1At = b.openTime;
            const m = refByStrat.R1.find((r) => !used.R1.has(r.id) && r.sym === sym && Math.abs(r.t - (b.openTime + 60e3)) <= 300e3);
            if (m) used.R1.add(m.id);
            mod.R1.push({ y: Boolean(m), out: getOut(i, -1) });
          }
        }
      }

      // #W1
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
              const m = refByStrat.W1.find((r) => !used.W1.has(r.id) && r.sym === sym && r.dir === wx && Math.abs(r.t - (b.openTime + 60e3)) <= 180e3);
              if (m) used.W1.add(m.id);
              mod.W1.push({ y: Boolean(m), out: getOut(i, wx) });
            }
          }
        }
      }

      // #S1 & #S1_STAR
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
            const m = refByStrat.S1.find((r) => !used.S1.has(r.id) && r.sym === sym && r.dir === D && Math.abs(r.t - b.openTime) <= 300e3);
            if (m) used.S1.add(m.id);
            mod.S1.push({ y: Boolean(m), out: getOut(i, D) });
            if (imp5 >= 2.0 && b.openTime - lastS1StarAt[D] >= 30 * 60e3) {
              lastS1StarAt[D] = b.openTime;
              const ms = refByStrat.S1_STAR.find((r) => !used.S1_STAR.has(r.id) && r.sym === sym && r.dir === D && Math.abs(r.t - b.openTime) <= 300e3);
              if (ms) used.S1_STAR.add(ms.id);
              mod.S1_STAR.push({ y: Boolean(ms), out: getOut(i, D) });
            }
          }
        }
      }
    }
  }
  for (const k of ['R1', 'W1', 'S1', 'S1_STAR']) {
    for (const r of refByStrat[k]) if (activeSyms.has(r.sym)) refTot[k]++;
  }
  console.log(`\n  --- ${W.name} (${activeSyms.size} coin) ---`);
  for (const k of ['R1', 'W1', 'S1', 'S1_STAR']) {
    const arr = mod[k];
    const tp = arr.filter((x) => x.y).length, fp = arr.length - tp, tot = refTot[k];
    const p = tp / Math.max(1, arr.length), r = tp / Math.max(1, tot), f1 = 2 * p * r / Math.max(1e-9, p + r);
    const mo = arr.map((x) => x.out).filter(Boolean), vo = vvOut[k];
    console.log(`  MODEL #${k.padEnd(7)} | n=${String(arr.length).padStart(3)} TP=${String(tp).padStart(2)}/${String(tot).padStart(3)} FP=${String(fp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(f1 * 100).toFixed(1)}% | 1sa=${avg(mo.map((o) => o.r60)).toFixed(2)}% (kaz ${win(mo.map((o) => o.r60))}%)`);
    console.log(`  VISIV #${k.padEnd(7)} | n=${String(vo.length).padStart(3)} (gercek arsiv)       |                      | 1sa=${avg(vo.map((o) => o.r60)).toFixed(2)}% (kaz ${win(vo.map((o) => o.r60))}%)`);
  }
}

// ==================== 4) HAMMER & HAMMER-PRO-PLUS TURETME DOGRULAMASI ====================
console.log('\n==================== 4) HAMMER & HAMMER-PRO-PLUS TURETME (TUM ARSIV) ====================');
const plainAll = loadRef('hammer');
const plusAll = loadRef('hammer-pro-plus');
// Ortak zaman araligi
const tStart = Math.max(proAll[0].t, plainAll[0].t, plusAll[0].t);
const tEnd = Math.min(proAll.at(-1).t, plainAll.at(-1).t, plusAll.at(-1).t);
const proC = proAll.filter((r) => r.t >= tStart && r.t <= tEnd);
const plainC = plainAll.filter((r) => r.t >= tStart && r.t <= tEnd);
const plusC = plusAll.filter((r) => r.t >= tStart && r.t <= tEnd);

const idxNear = (arr) => {
  const bySym = new Map();
  for (const r of arr) { if (!bySym.has(r.sym)) bySym.set(r.sym, []); bySym.get(r.sym).push(r); }
  return (sym, t, dir) => (bySym.get(sym) || []).some((x) => x.dir === dir && Math.abs(x.t - t) <= 15e3);
};
const hasPlain = idxNear(plainC);
const hasPlus = idxNear(plusC);
const hasPro = idxNear(proC);

let pTp = 0, pFp = 0;
const proSR = proC.filter((r) => r.st === '#S1' || r.st === '#R1');
for (const r of proSR) if (hasPlain(r.sym, r.t, r.dir)) pTp++; else pFp++;
const plainHit = plainC.filter((r) => hasPro(r.sym, r.t, r.dir)).length;
console.log(`  hammer (duz) = pro(#S1+#R1) | pro(#S1+#R1)->plain: ${pTp}/${proSR.length} (${(100 * pTp / proSR.length).toFixed(1)}%) | plain->pro: ${plainHit}/${plainC.length} (${(100 * plainHit / plainC.length).toFixed(1)}%)`);

// hammer-pro-plus = pro(star || boost>=2.0 || 6-way extreme)
const parse6Way = (txt, dir) => {
  const r1 = +((txt.match(/1m:\s*([0-9.]+)/) || [])[1] || NaN);
  const r5 = +((txt.match(/5m:\s*([0-9.]+)/) || [])[1] || NaN);
  const r1h = +((txt.match(/1h:\s*([0-9.]+)/) || [])[1] || NaN);
  const m = txt.match(/SRSI[\s\S]*?1m:\s*([0-9.]+)[\s\S]*?5m:\s*([0-9.]+)[\s\S]*?1h:\s*([0-9.]+)/);
  const s1 = m ? +m[1] : NaN, s5 = m ? +m[2] : NaN, s1h = m ? +m[3] : NaN;
  if (dir === 1) return r1 <= 22 && r5 <= 23 && r1h <= 27 && s1 <= 10 && s5 <= 10 && s1h <= 10;
  return r1 >= 78 && r5 >= 77 && r1h >= 73 && s1 >= 90 && s5 >= 90 && s1h >= 90;
};
const proPlusPred = proC.filter((r) => r.boost >= 2.0 || parse6Way(r.txt, r.dir));
let ppTp = 0;
for (const r of proPlusPred) if (hasPlus(r.sym, r.t, r.dir)) ppTp++;
const plusHit = plusC.filter((r) => proPlusPred.some((x) => x.sym === r.sym && x.dir === r.dir && Math.abs(x.t - r.t) <= 15e3)).length;
console.log(`  hammer-pro-plus = pro(boost>=2 || 6way) | P=${(100 * ppTp / proPlusPred.length).toFixed(1)}% (${ppTp}/${proPlusPred.length}) | R=${(100 * plusHit / plusC.length).toFixed(1)}% (${plusHit}/${plusC.length})`);
