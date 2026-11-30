'use strict';
// Adim 10: 1m #W1, #S1 ve #R1 icin ardisik durum (cooldown/toggle) + NW/BB/EMA/M1/hacim/volatilite
// kapilarini TRAIN (24-25.10) ve HOLD (20-21.10) uzerinde birebir olcer ve kalan FP'leri gosterir!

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

// Cache indeksle + memoize 1h/1w
const kr1m = new Map(), all1h = new Map(), all1w = new Map();
for (const f of fs.readdirSync(CACHE)) {
  let m = f.match(/^kr_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
  if (m) { if (!kr1m.has(m[1])) kr1m.set(m[1], []); kr1m.get(m[1]).push({ f, s: +m[2], e: +m[3] }); continue; }
  m = f.match(/^(?:kr|k)_([A-Z0-9]+)_1h_(\d+)_(\d+)\.json$/);
  if (m) { if (!all1h.has(m[1])) all1h.set(m[1], []); all1h.get(m[1]).push(f); continue; }
  m = f.match(/^(?:kr|k)_([A-Z0-9]+)_1w_(\d+)_(\d+)\.json$/);
  if (m) { if (!all1w.has(m[1])) all1w.set(m[1], []); all1w.get(m[1]).push(f); continue; }
}
const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: +k[8] || 0 });
const tfMemo = new Map();
function loadTf(mapFiles, sym, tag) {
  const mk = tag + '|' + sym;
  if (tfMemo.has(mk)) return tfMemo.get(mk);
  const list = mapFiles.get(sym); if (!list) { tfMemo.set(mk, []); return []; }
  const map = new Map();
  for (const f of list) { try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { } }
  const out = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  tfMemo.set(mk, out);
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

// Referans hammer-pro
const proAll = [];
const seen = new Set();
for (const line of fs.readFileSync(path.join(REF, 'hammer-pro.jsonl'), 'utf8').split('\n')) {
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
  proAll.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, st, dir, boost, rsi, srsi });
}
proAll.sort((a, b) => a.t - b.t);

// M1 referans zamanlari (son 15 dk icinde M1 geldi mi testi icin)
// (121 MB - stream okumak yerine sadece 20-25.10 satirlarini hizlica filtreleyelim? Hayir, 1m mumdan |h/o-1|>1% veya |l/o-1|>1% birebir M1 tetigidir!)

const WINDOWS = [
  { name: 'TRAIN (24-25.10)', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD  (20-21.10)', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];

const syms = [...kr1m.keys()];

for (const W of WINDOWS) {
  console.log(`\n============================== ${W.name} ==============================`);
  // Pencere oncesi referans durumu (tohumlama icin)
  const seedW1 = new Map(), seedS1 = new Map();
  for (const r of proAll) {
    if (r.t >= W.from) break;
    if (r.st === '#W1') seedW1.set(r.sym, { D: r.dir, t: r.t });
    if (r.st === '#S1') seedS1.set(r.sym, { D: r.dir, t: r.t });
  }
  const refW1 = new Map(), refS1 = new Map();
  for (const r of proAll) {
    if (r.t < W.from || r.t > W.to) continue;
    const cm = Math.floor(r.t / 60e3) * 60e3;
    if (r.st === '#W1') refW1.set(`${r.sym}|${cm - 60e3}|${r.dir}`, r);
    if (r.st === '#S1') refS1.set(`${r.sym}|${cm}|${r.dir}`, r);
  }

  const w1Pool = [], s1Pool = [];

  for (const sym of syms) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 60e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const wt = I.waveTrend(b1, 10, 21, 4, 'first');
    const ema20 = I.ema(cl, 20, 'first'), ema50 = I.ema(cl, 50, 'first');
    const bbMid = I.sma(cl, 20);
    const tr = b1.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - b1[i - 1].close), Math.abs(b.low - b1[i - 1].close)));
    const atr = I.rma(tr, 14);

    // 1h & 1w
    const b1h = loadTf(all1h, sym, '1h');
    const b1w = loadTf(all1w, sym, '1w');

    // M1 tetigi (|h/o-1|>1% veya |l/o-1|>1%) son 30 dk icin
    const m1HitUp = new Int8Array(b1.length), m1HitDn = new Int8Array(b1.length);
    for (let i = 0; i < b1.length; i++) {
      if ((b1[i].high / b1[i].open - 1) * 100 > 1.0) m1HitUp[i] = 1;
      if ((1 - b1[i].low / b1[i].open) * 100 > 1.0) m1HitDn[i] = 1;
    }

    // 5m (1m'den)
    const b5 = [];
    for (const x of b1) {
      const ot = Math.floor(x.openTime / 300e3) * 300e3;
      const last = b5.at(-1);
      if (!last || last.openTime !== ot) b5.push({ openTime: ot, open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume, closeTime: ot + 300e3 - 1 });
      else { last.high = Math.max(last.high, x.high); last.low = Math.min(last.low, x.low); last.close = x.close; last.volume += x.volume; }
    }
    const cl5 = b5.map((x) => x.close);
    const { st: st5, rsi: rsi5 } = rsiState(cl5, 14);
    const sr5 = I.stochRsi(cl5, 14, 14, 3, 3);
    const idx5 = new Map(b5.map((x, k) => [x.openTime, k]));

    const ctx24 = (t, px) => {
      let jh = -1; for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime < t) { jh = k; break; }
      let rng24 = NaN, qv24 = NaN;
      if (jh >= 24) {
        let hi = -Infinity, lo = Infinity, qv = 0;
        for (let k = jh - 23; k <= jh; k++) { hi = Math.max(hi, b1h[k].high); lo = Math.min(lo, b1h[k].low); qv += b1h[k].quoteVolume; }
        rng24 = (hi / lo - 1) * 100; qv24 = qv / 1e6;
      }
      let pivD = NaN;
      if (b1w.length >= 2) {
        let jw = -1; for (let k = b1w.length - 1; k >= 0; k--) if (b1w[k].closeTime < t) { jw = k; break; }
        if (jw >= 0) {
          const pw = b1w[jw], P = (pw.high + pw.low + pw.close) / 3, r = pw.high - pw.low;
          pivD = Math.min(...[P, P + .382 * r, P - .382 * r, P + .618 * r, P - .618 * r, P + r, P - r].map((v) => Math.abs(px - v) / px * 100));
        }
      }
      return { rng24, qv24, pivD };
    };

    for (let i = 100; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;

      // ---------- #W1 HAVUZU ----------
      const wx = I.crossAt(wt.wt1, wt.wt2, i);
      const yW1U = refW1.has(`${sym}|${b.openTime}|1`), yW1D = refW1.has(`${sym}|${b.openTime}|-1`);
      if (yW1U || yW1D || wx !== 0) {
        const D = yW1U ? 1 : yW1D ? -1 : wx;
        const z1 = D === 1 ? -wt.wt1[i] : wt.wt1[i];
        const z2 = D === 1 ? -wt.wt2[i] : wt.wt2[i];
        if (yW1U || yW1D || (wx === D && z1 >= 55 && z2 >= 55)) {
          let imp5 = 0, minExt5 = 99, qv5 = 0, qv60 = 0;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k];
            const v = D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
            if (v > imp5) imp5 = v;
            const rk = liveRsi1(st[k - 1], cl[k - 1], D === 1 ? x.low : x.high, 14);
            if (Number.isFinite(rk)) minExt5 = Math.min(minExt5, D === 1 ? rk : 100 - rk);
            qv5 += x.quoteVolume;
          }
          if (yW1U || yW1D || imp5 >= 0.95) {
            for (let k = i - 59; k <= i; k++) qv60 += b1[k].quoteVolume;
            const { rng24, qv24, pivD } = ctx24(b.openTime, b.close);
            const atrP = b.close > 0 ? atr[i] / b.close * 100 : NaN;
            // M1 son 5 barda ters yonde (sinyal dusus ise M1 UP, yukselis ise M1 DN)
            let m1In5 = 0;
            for (let k = i - 4; k <= i; k++) if (D === 1 ? m1HitDn[k] : m1HitUp[k]) m1In5 = 1;
            w1Pool.push({
              sym, t: b.openTime, D, y: yW1U || yW1D, wx, z1, z2, imp5, minExt5,
              rng24, qv24, pivD, atrP, volShare5: qv60 > 0 ? qv5 / qv60 * 100 : 0, m1In5,
              impAtr: atrP > 0 ? imp5 / atrP : 0,
            });
          }
        }
      }

      // ---------- #S1 HAVUZU ----------
      const prevR = rsi[i - 1], prevS = sma[i - 1];
      if (Number.isFinite(prevR) && Number.isFinite(prevS)) {
        for (const D of [1, -1]) {
          const yS1 = refS1.has(`${sym}|${b.openTime}|${D}`);
          const extPrevS = D === 1 ? prevS : 100 - prevS;
          if (!yS1 && (extPrevS >= 30 || D * (prevR - prevS) >= 0)) continue;
          const rBest = liveRsi1(st[i - 1], cl[i - 1], D === 1 ? b.high : b.low, 14);
          const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
          const sBest = (sum13 + rBest) / 14;
          const cross = D * (prevR - prevS) < 0 && D * (rBest - sBest) >= 0;
          if (!yS1 && !cross) continue;

          // Zengin ozellikler
          let imp5 = 0, hi5 = -Infinity, lo5 = Infinity, hi15 = -Infinity, lo15 = Infinity, hi60 = -Infinity, lo60 = Infinity;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k];
            const v = D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
            if (v > imp5) imp5 = v;
            hi5 = Math.max(hi5, x.high); lo5 = Math.min(lo5, x.low);
          }
          for (let k = i - 14; k <= i; k++) { hi15 = Math.max(hi15, b1[k].high); lo15 = Math.min(lo15, b1[k].low); }
          for (let k = i - 59; k <= i; k++) { hi60 = Math.max(hi60, b1[k].high); lo60 = Math.min(lo60, b1[k].low); }

          // 5m live RSI & SRSI (b.close uzerinde)
          const ot5 = Math.floor(b.openTime / 300e3) * 300e3;
          const j5 = (idx5.get(ot5) ?? -1) - 1;
          let r5L = NaN, k5L = NaN;
          if (j5 >= 20) {
            const r5v = liveRsi1(st5[j5], cl5[j5], b.close, 14);
            r5L = D === 1 ? r5v : 100 - r5v;
            const win = [...rsi5.slice(j5 - 12, j5 + 1), r5v];
            const mn = Math.min(...win), mx = Math.max(...win);
            const rawL = mx === mn ? 0 : 100 * (r5v - mn) / (mx - mn);
            const kv = (sr5.raw[j5 - 1] + sr5.raw[j5] + rawL) / 3;
            k5L = D === 1 ? kv : 100 - kv;
          }

          // M1 tetigi son 15 / 30 / 60 dk icinde ayni yone ters (dususte M1 DN, yukseliste M1 UP) geldi mi?
          let m1In5 = 0, m1In15 = 0, m1In30 = 0, m1In60 = 0;
          for (let k = i - 59; k <= i; k++) {
            const hit = D === 1 ? m1HitDn[k] : m1HitUp[k];
            if (!hit) continue;
            if (k >= i - 4) m1In5 = 1;
            if (k >= i - 14) m1In15 = 1;
            if (k >= i - 29) m1In30 = 1;
            m1In60 = 1;
          }

          // Nadaraya-Watson (h=8, mult=3, son 100 bar) - yalnizca imp5>=0.4 veya yS1 ise (hizli!)
          let nwOut = 0;
          if (yS1 || imp5 >= 0.4) {
            const nw = I.nwRepaint(cl.slice(Math.max(0, i - 100), i + 1), 8, 3, 100);
            nwOut = D === 1 ? (b.low < nw.lower ? 1 : 0) : (b.high > nw.upper ? 1 : 0);
          }

          const distEma20 = (b.close / ema20[i] - 1) * 100 * D;
          const distEma50 = (b.close / ema50[i] - 1) * 100 * D;
          const atrP = b.close > 0 ? atr[i] / b.close * 100 : NaN;
          const { rng24, qv24, pivD } = (yS1 || imp5 >= 0.4) ? ctx24(b.openTime, b.close) : { rng24: NaN, qv24: NaN, pivD: NaN };

          s1Pool.push({
            sym, t: b.openTime, D, y: yS1, cross, extPrevS,
            imp5, rng5: (hi5 / lo5 - 1) * 100, rng15: (hi15 / lo15 - 1) * 100, rng60: (hi60 / lo60 - 1) * 100,
            distEma20, distEma50, atrP, r5L, k5L, m1In5, m1In15, m1In30, m1In60, nwOut,
            rng24, qv24, pivD, qv1k: b.quoteVolume / 1e3, trades: b.trades,
            ref: refS1.get(`${sym}|${b.openTime}|${D}`) || null,
          });
        }
      }
    }
  }

  // ---- #W1 SEQUENTIAL STATE SIMULASYONU ----
  const w1Tot = w1Pool.filter((c) => c.y).length;
  console.log(`\n[1m #W1] toplam pos=${w1Tot}, havuz=${w1Pool.length}:`);
  function simW1(name, filterFn, stateMode, coolH = 0) {
    const stMap = new Map();
    if (stateMode !== 'none') for (const [s, v] of seedW1) stMap.set(s, { ...v });
    let tp = 0, fp = 0;
    const fps = [];
    for (const c of [...w1Pool].sort((a, b) => a.t - b.t)) {
      if (!filterFn(c)) continue;
      const prev = stMap.get(c.sym);
      if (stateMode === 'toggle' && prev && prev.D === c.D) continue;
      if (stateMode === 'coolSame' && prev && prev.D === c.D && c.t - prev.t < coolH * 3600e3) continue;
      if (stateMode === 'coolAny' && prev && c.t - prev.t < coolH * 3600e3) continue;
      stMap.set(c.sym, { D: c.D, t: c.t });
      if (c.y) tp++; else { fp++; fps.push(c); }
    }
    const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, w1Tot);
    console.log(`  ${name.padEnd(56)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(3)} FN=${String(w1Tot - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
    return fps;
  }
  const baseW1 = (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.imp5 >= 1.0 && c.minExt5 <= 26.5;
  simW1('base (z1&z2>=55 & imp5>=1 & minExt<=26.5)', baseW1, 'none');
  simW1('base + seeded toggle', baseW1, 'toggle');
  simW1('base + seeded coolSame 24h', baseW1, 'coolSame', 24);
  simW1('base + seeded coolSame 48h', baseW1, 'coolSame', 48);
  simW1('base + seeded coolSame 96h', baseW1, 'coolSame', 96);
  simW1('base + rng24<=23 + piv<=9 + toggle', (c) => baseW1(c) && !(c.rng24 > 23) && !(c.pivD > 9), 'toggle');
  const w1Fps = simW1('base + rng24<=23 + piv<=9 + coolSame 96h', (c) => baseW1(c) && !(c.rng24 > 23) && !(c.pivD > 9), 'coolSame', 96);
  simW1('base + rng24<=15 + piv<=9 + toggle', (c) => baseW1(c) && !(c.rng24 > 15) && !(c.pivD > 9), 'toggle');
  simW1('base + volShare5>=20 + toggle', (c) => baseW1(c) && c.volShare5 >= 20, 'toggle');
  simW1('base + rng24<=23 + volShare5>=15 + toggle', (c) => baseW1(c) && !(c.rng24 > 23) && c.volShare5 >= 15, 'toggle');
  console.log('  W1 kalan FP ornekleri (ilk 10):');
  for (const x of w1Fps.slice(0, 10)) {
    console.log(`    FP ${x.sym.padEnd(14)} ${new Date(x.t).toISOString().slice(5, 16)} D=${x.D} | z=${x.z1.toFixed(0)}/${x.z2.toFixed(0)} imp=${x.imp5.toFixed(2)} minE=${x.minExt5.toFixed(1)} rng24=${x.rng24?.toFixed(1)} piv=${x.pivD?.toFixed(1)} vSh5=${x.volShare5.toFixed(0)}% atr=${x.atrP?.toFixed(2)}`);
  }

  // ---- #S1 SEQUENTIAL STATE + KAPILAR ----
  const s1Tot = s1Pool.filter((c) => c.y).length;
  console.log(`\n[1m #S1] toplam pos=${s1Tot}, havuz=${s1Pool.length}:`);
  // Once S1 TPlerinde m1In5/15/30/60, nwOut, r5L, k5L oranlari ne?
  const s1Pos = s1Pool.filter((c) => c.y);
  const pct = (arr, fn) => arr.length ? Math.round(100 * arr.filter(fn).length / arr.length) + '%' : '-';
  console.log(`  S1 POS oranlari: m1In5=${pct(s1Pos, (c) => c.m1In5)} m1In15=${pct(s1Pos, (c) => c.m1In15)} m1In30=${pct(s1Pos, (c) => c.m1In30)} m1In60=${pct(s1Pos, (c) => c.m1In60)} | nwOut=${pct(s1Pos, (c) => c.nwOut)} | r5L<=35:${pct(s1Pos, (c) => c.r5L <= 35)} k5L<=15:${pct(s1Pos, (c) => c.k5L <= 15)} | distEma20<=-1:${pct(s1Pos, (c) => c.distEma20 <= -1)} rng5>=1:${pct(s1Pos, (c) => c.rng5 >= 1)} imp5>=0.5:${pct(s1Pos, (c) => c.imp5 >= 0.5)} atr>=0.35:${pct(s1Pos, (c) => c.atrP >= 0.35)}`);

  function simS1(name, filterFn, stateMode, coolH = 0) {
    const stMap = new Map();
    if (stateMode !== 'none') for (const [s, v] of seedS1) stMap.set(s, { ...v });
    let tp = 0, fp = 0;
    const fps = [];
    for (const c of [...s1Pool].sort((a, b) => a.t - b.t)) {
      if (!filterFn(c)) continue;
      const prev = stMap.get(c.sym);
      if (stateMode === 'toggle' && prev && prev.D === c.D) continue;
      if (stateMode === 'coolSame' && prev && prev.D === c.D && c.t - prev.t < coolH * 3600e3) continue;
      stMap.set(c.sym, { D: c.D, t: c.t });
      if (c.y) tp++; else { fp++; fps.push(c); }
    }
    const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, s1Tot);
    console.log(`  ${name.padEnd(56)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(4)} FN=${String(s1Tot - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
    return fps;
  }
  const baseS1 = (c) => c.cross && c.extPrevS < 30;
  simS1('base (cross & extPrevS<30)', baseS1, 'none');
  simS1('base + toggle', baseS1, 'toggle');
  simS1('base + imp5>=0.5 + toggle', (c) => baseS1(c) && c.imp5 >= 0.5, 'toggle');
  simS1('base + rng5>=1.0 + toggle', (c) => baseS1(c) && c.rng5 >= 1.0, 'toggle');
  simS1('base + distEma20<=-1.0 + toggle', (c) => baseS1(c) && c.distEma20 <= -1.0, 'toggle');
  simS1('base + rng5>=1.2 & distEma20<=-1.0 + toggle', (c) => baseS1(c) && c.rng5 >= 1.2 && c.distEma20 <= -1.0, 'toggle');
  simS1('base + m1In15 + toggle', (c) => baseS1(c) && c.m1In15, 'toggle');
  simS1('base + m1In15 & r5L<=35 & k5L<=15 + toggle', (c) => baseS1(c) && c.m1In15 && c.r5L <= 35 && c.k5L <= 15, 'toggle');
  const s1Fps = simS1('base + m1In15 & rng5>=1.2 & distEma20<=-1 & k5L<=15 + tog', (c) => baseS1(c) && c.m1In15 && c.rng5 >= 1.2 && c.distEma20 <= -1 && c.k5L <= 15, 'toggle');
  simS1('base + atr>=0.4 & distEma20<=-1.2 & r5L<=35 + toggle', (c) => baseS1(c) && c.atrP >= 0.4 && c.distEma20 <= -1.2 && c.r5L <= 35, 'toggle');
  simS1('base + nwOut & imp5>=0.5 + toggle', (c) => baseS1(c) && c.nwOut && c.imp5 >= 0.5, 'toggle');

  console.log('  S1 POS ilk 10 detay:');
  for (const x of s1Pos.slice(0, 10)) {
    console.log(`    TP ${x.sym.padEnd(14)} ${new Date(x.t).toISOString().slice(5, 16)} D=${x.D} | imp5=${x.imp5.toFixed(2)} rng5=${x.rng5.toFixed(2)} ema20=${x.distEma20.toFixed(2)} atr=${x.atrP.toFixed(2)} r5=${x.r5L?.toFixed(0)} k5=${x.k5L?.toFixed(0)} m1_15=${x.m1In15} nw=${x.nwOut} qv1=${x.qv1k.toFixed(0)}k tr=${x.trades}`);
  }
  console.log('  S1 FP ilk 10 detay:');
  for (const x of s1Fps.slice(0, 10)) {
    console.log(`    FP ${x.sym.padEnd(14)} ${new Date(x.t).toISOString().slice(5, 16)} D=${x.D} | imp5=${x.imp5.toFixed(2)} rng5=${x.rng5.toFixed(2)} ema20=${x.distEma20.toFixed(2)} atr=${x.atrP.toFixed(2)} r5=${x.r5L?.toFixed(0)} k5=${x.k5L?.toFixed(0)} m1_15=${x.m1In15} nw=${x.nwOut} qv1=${x.qv1k.toFixed(0)}k tr=${x.trades}`);
  }
}
