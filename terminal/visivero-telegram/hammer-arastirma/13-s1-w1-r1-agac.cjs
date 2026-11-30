'use strict';
// Adim 13: Toggle-siz ve kesin TRAIN vs HOLD ayrimiyla:
//  1) 1m #R1 kesin hassasiyet/yakalama testi
//  2) 1m #S1 icin toggle-siz 50+ ozellikli kural kesfi + kalan FP anatomisi (neden 6044 -> 43?)
//  3) 1m #W1 icin kalan 54 FP'nin kesin ayiricisi (hacim, mum yonu, 5m, 15m, LinReg, HA, cooldown)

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
  proAll.push({ id: raw.id, sym: raw.symbol, t: Date.parse(raw.createdAt), st, dir });
}
proAll.sort((a, b) => a.t - b.t);

const WINDOWS = [
  { name: 'TRAIN', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];

const syms = [...kr1m.keys()];
const DATA = { TRAIN: { r1: [], s1: [], w1: [] }, HOLD: { r1: [], s1: [], w1: [] } };
const SEEDS = { TRAIN: { w1: new Map(), s1: new Map() }, HOLD: { w1: new Map(), s1: new Map() } };

for (const W of WINDOWS) {
  for (const r of proAll) {
    if (r.t >= W.from) break;
    if (r.st === '#W1') SEEDS[W.name].w1.set(r.sym, { D: r.dir, t: r.t });
    if (r.st === '#S1') SEEDS[W.name].s1.set(r.sym, { D: r.dir, t: r.t });
  }
  const refR1 = new Map(), refW1 = new Map(), refS1 = new Map();
  for (const r of proAll) {
    if (r.t < W.from || r.t > W.to) continue;
    const cm = Math.floor(r.t / 60e3) * 60e3;
    if (r.st === '#R1') refR1.set(`${r.sym}|${cm - 60e3}`, r);
    if (r.st === '#W1') refW1.set(`${r.sym}|${cm - 60e3}|${r.dir}`, r);
    if (r.st === '#S1') refS1.set(`${r.sym}|${cm}|${r.dir}`, r);
  }

  for (const sym of syms) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 60e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const sr1 = I.stochRsi(cl, 14, 14, 3, 3);
    const wt = I.waveTrend(b1, 10, 21, 4, 'first');
    const ema20 = I.ema(cl, 20, 'first'), ema50 = I.ema(cl, 50, 'first');
    const tr = b1.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - b1[i - 1].close), Math.abs(b.low - b1[i - 1].close)));
    const atr = I.rma(tr, 14);
    const bbMid = I.sma(cl, 20);

    // Heikin Ashi
    const haOpen = new Float64Array(b1.length), haClose = new Float64Array(b1.length);
    for (let i = 0; i < b1.length; i++) {
      haClose[i] = (b1[i].open + b1[i].high + b1[i].low + b1[i].close) / 4;
      haOpen[i] = i === 0 ? (b1[i].open + b1[i].close) / 2 : (haOpen[i - 1] + haClose[i - 1]) / 2;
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

    const b1h = loadTf(all1h, sym, '1h');
    const cl1h = b1h.map((x) => x.close);
    const { st: st1h, rsi: rsi1h } = b1h.length > 30 ? rsiState(cl1h, 14) : { st: [], rsi: [] };
    const b1w = loadTf(all1w, sym, '1w');

    const getH1 = (t, px) => {
      let jh = -1; for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime < t) { jh = k; break; }
      let rng24 = NaN, qv24 = NaN, r1hL = NaN, qv1h = NaN;
      if (jh >= 24) {
        let hi = -Infinity, lo = Infinity, qv = 0;
        for (let k = jh - 23; k <= jh; k++) { hi = Math.max(hi, b1h[k].high); lo = Math.min(lo, b1h[k].low); qv += b1h[k].quoteVolume; }
        rng24 = (hi / lo - 1) * 100; qv24 = qv / 1e6;
        r1hL = liveRsi1(st1h[jh], cl1h[jh], px, 14);
        qv1h = b1h[jh].quoteVolume / 1e3;
      }
      let pivD = NaN;
      if (b1w.length >= 2) {
        let jw = -1; for (let k = b1w.length - 1; k >= 0; k--) if (b1w[k].closeTime < t) { jw = k; break; }
        if (jw >= 0) {
          const pw = b1w[jw], P = (pw.high + pw.low + pw.close) / 3, r = pw.high - pw.low;
          pivD = Math.min(...[P, P + .382 * r, P - .382 * r, P + .618 * r, P - .618 * r, P + r, P - r].map((v) => Math.abs(px - v) / px * 100));
        }
      }
      return { rng24, qv24, r1hL, qv1h, pivD };
    };

    const get5m = (t, px) => {
      const ot5 = Math.floor(t / 300e3) * 300e3;
      const j5 = (idx5.get(ot5) ?? -1) - 1;
      if (j5 < 20) return { r5: NaN, k5: NaN };
      const r5 = liveRsi1(st5[j5], cl5[j5], px, 14);
      const win = [...rsi5.slice(j5 - 12, j5 + 1), r5];
      const mn = Math.min(...win), mx = Math.max(...win);
      const rawL = mx === mn ? 0 : 100 * (r5 - mn) / (mx - mn);
      const k5 = (sr5.raw[j5 - 1] + sr5.raw[j5] + rawL) / 3;
      return { r5, k5 };
    };

    for (let i = 60; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;

      // 1) #R1
      const yR1 = refR1.has(`${sym}|${b.openTime}`);
      const drop = rsi[i - 1] - rsi[i];
      if (yR1 || (rsi[i] >= 71 && drop >= 5 && sma[i] >= 65)) {
        const { r5, k5 } = get5m(b.openTime, b.close);
        const { r1hL } = getH1(b.openTime, b.close);
        const dist20 = (b.close / ema20[i] - 1) * 100;
        const dist50 = (b.close / ema50[i] - 1) * 100;
        const chg15 = (b.close / b1[i - 15].close - 1) * 100;
        const bDn5 = Math.max(...b1.slice(i - 4, i + 1).map((x) => (x.high - x.open) / x.open * 100));
        let s2 = 0; for (let k = i - 19; k <= i; k++) s2 += (cl[k] - bbMid[i]) ** 2;
        const bbW = (4 * Math.sqrt(s2 / 20) / bbMid[i]) * 100;
        DATA[W.name].r1.push({ sym, t: b.openTime, y: yR1, rsi: rsi[i], drop, sma: sma[i], r5, k5, r1h: r1hL, dist20, dist50, chg15, bDn5, bbW, body: (b.close - b.open) / b.open * 100, prevBody: (b1[i - 1].close - b1[i - 1].open) / b1[i - 1].open * 100 });
      }

      // 2) #S1 (tum cross adaylari, toggle-siz)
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

          // Kapanista da cross korunuyor mu?
          const closeCross = D * (rsi[i] - sma[i]) >= 0;
          const extCloseR = D === 1 ? rsi[i] : 100 - rsi[i];
          const extPrevR = D === 1 ? prevR : 100 - prevR;
          let imp5 = 0, hi5 = -Infinity, lo5 = Infinity, hi15 = -Infinity, lo15 = Infinity, hi60 = -Infinity, lo60 = Infinity, qv5 = 0, qv60 = 0;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k];
            const v = D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
            if (v > imp5) imp5 = v;
            hi5 = Math.max(hi5, x.high); lo5 = Math.min(lo5, x.low); qv5 += x.quoteVolume;
          }
          for (let k = i - 14; k <= i; k++) { hi15 = Math.max(hi15, b1[k].high); lo15 = Math.min(lo15, b1[k].low); }
          for (let k = i - 59; k <= i; k++) { hi60 = Math.max(hi60, b1[k].high); lo60 = Math.min(lo60, b1[k].low); qv60 += b1[k].quoteVolume; }
          const { r5, k5 } = get5m(b.openTime, b.close);
          const { r1hL, rng24, qv24, pivD } = (yS1 || imp5 >= 0.4 || (hi5 / lo5 - 1) * 100 >= 0.9) ? getH1(b.openTime, b.close) : { r1hL: NaN, rng24: NaN, qv24: NaN, pivD: NaN };
          const dist20 = (b.close / ema20[i] - 1) * 100 * D;
          const dist50 = (b.close / ema50[i] - 1) * 100 * D;
          const atrP = atr[i] / b.close * 100;
          const chg15 = (b.close / b1[i - 15].close - 1) * 100 * D;
          const chg60 = (b.close / b1[i - 60].close - 1) * 100 * D;
          const haSame = (D === 1 ? haClose[i] > haOpen[i] : haClose[i] < haOpen[i]) ? 1 : 0;
          const barSame = (D === 1 ? b.close > b.open : b.close < b.open) ? 1 : 0;
          const rsiGap = D * (prevS - prevR);
          let belowRun = 0;
          for (let k = i - 1; k >= Math.max(0, i - 20) && D * (rsi[k] - sma[k]) < 0; k--) belowRun++;

          DATA[W.name].s1.push({
            sym, t: b.openTime, D, y: yS1, cross, closeCross, extCloseR, extPrevR, extPrevS, rsiGap, belowRun,
            imp5, rng5: (hi5 / lo5 - 1) * 100, rng15: (hi15 / lo15 - 1) * 100, rng60: (hi60 / lo60 - 1) * 100,
            dist20, dist50, atrP, chg15, chg60,
            r5: D === 1 ? r5 : 100 - r5, k5: D === 1 ? k5 : 100 - k5, r1h: D === 1 ? r1hL : 100 - r1hL,
            rng24, qv24, pivD, qv1k: b.quoteVolume / 1e3, qv5k: qv5 / 1e3, vSh5: qv60 > 0 ? qv5 / qv60 * 100 : 0,
            trades: b.trades, haSame, barSame,
            wt1: D * wt.wt1[i], wt2: D * wt.wt2[i],
          });
        }
      }

      // 3) #W1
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
            const { r5, k5 } = get5m(b.openTime, b.close);
            const { r1hL, rng24, qv24, qv1h, pivD } = getH1(b.openTime, b.close);
            const barSame = (D === 1 ? b.close >= b.open : b.close <= b.open) ? 1 : 0;
            DATA[W.name].w1.push({
              sym, t: b.openTime, D, y: yW1U || yW1D, wx, z1, z2, imp5, minExt5,
              r1: D === 1 ? rsi[i] : 100 - rsi[i],
              r5: D === 1 ? r5 : 100 - r5, k5: D === 1 ? k5 : 100 - k5, r1h: D === 1 ? r1hL : 100 - r1hL,
              rng24, qv24, qv1h, qv5k: qv5 / 1e3, vSh5: qv60 > 0 ? qv5 / qv60 * 100 : 0, pivD, barSame,
            });
          }
        }
      }
    }
  }
}

// ==================== 1) 1M #R1 KESIN TEST ====================
console.log('==================== 1) 1M #R1 KESIN TEST (TRAIN + HOLD) ====================');
for (const [nm, fn] of [
  ['rsi>=71 & drop>=5 & sma>=65', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65],
  ['+ r5>=70 & r1h>=70', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70],
  ['+ r5>=70 & r1h>=70 & dist20>=4.5', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70 && c.dist20 >= 4.5],
  ['+ r5>=70 & r1h>=70 & chg15>=9', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70 && c.chg15 >= 9],
  ['+ r5>=70 & r1h>=70 & chg15>=9 & dist20>=4.5', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70 && c.chg15 >= 9 && c.dist20 >= 4.5],
  ['+ r5>=70 & r1h>=70 & bbW>=15 & dist20>=4.5', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70 && c.bbW >= 15 && c.dist20 >= 4.5],
  ['+ r5>=70 & r1h>=70 & bDn5>=2 & dist20>=4.5 & chg15>=9', (c) => c.rsi >= 71 && c.drop >= 5 && c.sma >= 65 && c.r5 >= 70 && c.r1h >= 70 && c.bDn5 >= 2 && c.dist20 >= 4.5 && c.chg15 >= 9],
]) {
  const tr = DATA.TRAIN.r1, ho = DATA.HOLD.r1;
  const s = (arr) => { let tp = 0, fp = 0, tot = 0; for (const c of arr) { if (c.y) tot++; if (fn(c)) { if (c.y) tp++; else fp++; } } return `TP=${tp}/${tot} FP=${fp}`; };
  console.log(`  ${nm.padEnd(55)} | TRAIN: ${s(tr).padEnd(16)} | HOLD: ${s(ho)}`);
}

// ==================== 2) 1M #S1 TOGGLE-SIZ TARAMA ====================
console.log('\n==================== 2) 1M #S1 TOGGLE-SIZ KURAL TARAMASI ====================');
function evalPair(label, key, fn, withCoolH = 0) {
  const runOne = (Wname) => {
    const arr = DATA[Wname][key];
    const tot = arr.filter((c) => c.y).length;
    const stMap = new Map();
    if (withCoolH > 0) for (const [s, v] of SEEDS[Wname][key]) stMap.set(s, { ...v });
    let tp = 0, fp = 0;
    for (const c of [...arr].sort((a, b) => a.t - b.t)) {
      if (!fn(c)) continue;
      if (withCoolH > 0) {
        const prev = stMap.get(c.sym);
        if (prev && prev.D === c.D && c.t - prev.t < withCoolH * 3600e3) continue;
        stMap.set(c.sym, { D: c.D, t: c.t });
      }
      if (c.y) tp++; else fp++;
    }
    const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, tot);
    return `TP=${String(tp).padStart(3)}/${tot} FP=${String(fp).padStart(4)} P=${(p * 100).toFixed(1).padStart(5)}% R=${(r * 100).toFixed(1).padStart(5)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1).padStart(4)}%`;
  };
  console.log(`  ${label.padEnd(52)} | TR: ${runOne('TRAIN')} | HO: ${runOne('HOLD')}`);
}

const bS1 = (c) => c.cross && c.extPrevS < 30;
evalPair('base (cross & extPrevS<30)', 's1', bS1);
evalPair('base & closeCross', 's1', (c) => bS1(c) && c.closeCross);
evalPair('base & rng5>=1.0', 's1', (c) => bS1(c) && c.rng5 >= 1.0);
evalPair('base & dist20<=-1.0', 's1', (c) => bS1(c) && c.dist20 <= -1.0);
evalPair('base & rng5>=1.2 & dist20<=-1.0', 's1', (c) => bS1(c) && c.rng5 >= 1.2 && c.dist20 <= -1.0);
evalPair('base & rng5>=1.2 & dist20<=-1.0 & k5<=15', 's1', (c) => bS1(c) && c.rng5 >= 1.2 && c.dist20 <= -1.0 && c.k5 <= 15);
evalPair('base & rng5>=1.5 & dist20<=-1.2 & r5<=35 & k5<=10', 's1', (c) => bS1(c) && c.rng5 >= 1.5 && c.dist20 <= -1.2 && c.r5 <= 35 && c.k5 <= 10);
evalPair('base & dist20<=-1.2 & dist50<=-2.0 & r5<=35 & k5<=10', 's1', (c) => bS1(c) && c.dist20 <= -1.2 && c.dist50 <= -2.0 && c.r5 <= 35 && c.k5 <= 10);
evalPair('base & dist20<=-1.5 & atr>=0.45 & r5<=35 & k5<=10', 's1', (c) => bS1(c) && c.dist20 <= -1.5 && c.atrP >= 0.45 && c.r5 <= 35 && c.k5 <= 10);
evalPair('base & dist20<=-1.5 & rng15>=3 & r5<=35 & k5<=10 + 12h', 's1', (c) => bS1(c) && c.dist20 <= -1.5 && c.rng15 >= 3 && c.r5 <= 35 && c.k5 <= 10, 12);
evalPair('base & dist20<=-1.5 & rng15>=3 & r5<=35 & k5<=10 + 24h', 's1', (c) => bS1(c) && c.dist20 <= -1.5 && c.rng15 >= 3 && c.r5 <= 35 && c.k5 <= 10, 24);
evalPair('base & rng5>=1.5 & dist20<=-1.5 & chg15<=-2.5 + 24h', 's1', (c) => bS1(c) && c.rng5 >= 1.5 && c.dist20 <= -1.5 && c.chg15 <= -2.5, 24);
evalPair('base & imp5>=1.0 & dist20<=-1.5 & k5<=10 + 24h', 's1', (c) => bS1(c) && c.imp5 >= 1.0 && c.dist20 <= -1.5 && c.k5 <= 10, 24);
evalPair('base & imp5>=1.5 & dist20<=-1.5 & k5<=10 + 24h', 's1', (c) => bS1(c) && c.imp5 >= 1.5 && c.dist20 <= -1.5 && c.k5 <= 10, 24);

// S1'de TP vs FP (dist20<=-1 & rng5>=1 icinde) neden hala FP cok?
const s1Sub = [...DATA.TRAIN.s1, ...DATA.HOLD.s1].filter((c) => bS1(c) && c.dist20 <= -1.0 && c.rng5 >= 1.0);
const s1SubP = s1Sub.filter((c) => c.y), s1SubN = s1Sub.filter((c) => !c.y);
console.log(`\nS1 (dist20<=-1 & rng5>=1) alt havuz: POS=${s1SubP.length}, NEG=${s1SubN.length}`);
function q3(arr, fn) {
  const a = arr.map(fn).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return 'NaN';
  return `${a[Math.floor(0.1 * (a.length - 1))].toFixed(1)} / ${a[Math.floor(0.5 * (a.length - 1))].toFixed(1)} / ${a[Math.floor(0.9 * (a.length - 1))].toFixed(1)}`;
}
for (const k of ['extPrevR', 'extPrevS', 'rsiGap', 'belowRun', 'closeCross', 'barSame', 'haSame', 'imp5', 'rng5', 'rng15', 'rng60', 'dist20', 'dist50', 'atrP', 'chg15', 'chg60', 'r5', 'k5', 'r1h', 'wt1', 'wt2', 'rng24', 'qv24', 'pivD', 'qv1k', 'qv5k', 'vSh5', 'trades']) {
  console.log(`  ${k.padEnd(12)} | POS [${q3(s1SubP, (x) => x[k]).padEnd(20)}] | NEG [${q3(s1SubN, (x) => x[k])}]`);
}

// ==================== 3) 1M #W1 EK FILTRELER ====================
console.log('\n==================== 3) 1M #W1 EK FILTRE TARAMASI ====================');
const bW1 = (c) => c.wx === c.D && c.z1 >= 55 && c.z2 >= 55 && c.imp5 >= 1.0 && c.minExt5 <= 26.5;
evalPair('W1 base + 24h', 'w1', bW1, 24);
evalPair('W1 base + 48h', 'w1', bW1, 48);
evalPair('W1 base + 96h', 'w1', bW1, 96);
evalPair('W1 base & rng24<=23 & piv<=9 + 48h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9), 48);
evalPair('W1 base & rng24<=23 & piv<=9 + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9), 96);
evalPair('W1 base & rng24<=18 & piv<=9 + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 18) && !(c.pivD > 9), 96);
evalPair('W1 base & rng24<=23 & piv<=9 & r5<=40 + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9) && c.r5 <= 40, 96);
evalPair('W1 base & rng24<=23 & piv<=9 & k5<=20 + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9) && c.k5 <= 20, 96);
evalPair('W1 base & rng24<=23 & piv<=9 & qv1h>=50k + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9) && c.qv1h >= 50, 96);
evalPair('W1 base & rng24<=23 & piv<=9 & vSh5>=15 + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9) && c.vSh5 >= 15, 96);
evalPair('W1 base & rng24<=23 & piv<=9 & barSame + 96h', 'w1', (c) => bW1(c) && !(c.rng24 > 23) && !(c.pivD > 9) && c.barSame, 96);
