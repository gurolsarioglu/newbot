'use strict';
// Adim 9: 1m hammer-pro (#W1, #S1, #R1) TP vs FP ayirici 80+ ozellik tarayicisi.
// Hangi gizli kural/filtre 1m'deki FP'leri 1d'deki gibi %90+ temizliyor?
// Tek seferde: 1m/5m/15m/1h/4h gostergeler, hacim, volatilite, BB, DEMA9, EMA200, MFI, CCI, ADX,
// Heikin Ashi, mum geometrisi, pivot, M1 gecmisi, cooldown/yon nobeti hepsini olcup AUC/KS siralar!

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

// Cache indeksle
const kr1m = new Map(), all1h = new Map(), all1w = new Map();
for (const f of fs.readdirSync(CACHE)) {
  let m = f.match(/^kr_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
  if (m) {
    if (!kr1m.has(m[1])) kr1m.set(m[1], []);
    kr1m.get(m[1]).push({ f, s: +m[2], e: +m[3] });
    continue;
  }
  m = f.match(/^(?:kr|k)_([A-Z0-9]+)_1h_(\d+)_(\d+)\.json$/);
  if (m) { if (!all1h.has(m[1])) all1h.set(m[1], []); all1h.get(m[1]).push(f); continue; }
  m = f.match(/^(?:kr|k)_([A-Z0-9]+)_1w_(\d+)_(\d+)\.json$/);
  if (m) { if (!all1w.has(m[1])) all1w.set(m[1], []); all1w.get(m[1]).push(f); continue; }
}

const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: +k[8] || 0, takerBuyBase: +k[9] || 0 });

function load1m(sym, from, to) {
  const list = kr1m.get(sym); if (!list) return [];
  const map = new Map();
  for (const it of list) {
    if (it.e < from || it.s > to) continue;
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, it.f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  return [...map.values()].sort((a, b) => a.openTime - b.openTime);
}
function loadTf(mapFiles, sym) {
  const list = mapFiles.get(sym); if (!list) return [];
  const map = new Map();
  for (const f of list) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  return [...map.values()].sort((a, b) => a.openTime - b.openTime);
}

// Referans hammer-pro + onceki tum hammer-pro sinyalleri (cooldown olcumu icin)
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
const proBySym = new Map();
for (const r of proAll) { if (!proBySym.has(r.sym)) proBySym.set(r.sym, []); proBySym.get(r.sym).push(r); }

// 2 pencere: TRAIN (24-25.10) + HOLD (20-21.10)
const WINDOWS = [
  { name: 'TRAIN', from: Date.parse('2026-10-24T16:00:00Z'), to: Date.parse('2026-10-25T16:00:00Z') },
  { name: 'HOLD', from: Date.parse('2026-10-20T16:00:00Z'), to: Date.parse('2026-10-21T16:00:00Z') },
];

// Yardimci indikatorler
function resample(b1, stepMs) {
  const out = [];
  for (const x of b1) {
    const ot = Math.floor(x.openTime / stepMs) * stepMs;
    const last = out.at(-1);
    if (!last || last.openTime !== ot) out.push({ openTime: ot, open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume, quoteVolume: x.quoteVolume, closeTime: ot + stepMs - 1 });
    else { last.high = Math.max(last.high, x.high); last.low = Math.min(last.low, x.low); last.close = x.close; last.volume += x.volume; last.quoteVolume += x.quoteVolume; }
  }
  return out;
}

function mfi(bars, n = 14) {
  const out = new Array(bars.length).fill(NaN);
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const mf = bars.map((b, i) => tp[i] * b.volume);
  for (let i = n; i < bars.length; i++) {
    let pos = 0, neg = 0;
    for (let j = i - n + 1; j <= i; j++) {
      if (tp[j] > tp[j - 1]) pos += mf[j];
      else if (tp[j] < tp[j - 1]) neg += mf[j];
    }
    out[i] = neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  }
  return out;
}

function cci(bars, n = 20) {
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const s = I.sma(tp, n);
  const out = new Array(bars.length).fill(NaN);
  for (let i = n - 1; i < bars.length; i++) {
    let md = 0;
    for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - s[i]);
    md /= n;
    out[i] = md > 0 ? (tp[i] - s[i]) / (0.015 * md) : 0;
  }
  return out;
}

function atrPct(bars, n = 14) {
  const tr = bars.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
  const a = I.rma(tr, n);
  return bars.map((b, i) => Number.isFinite(a[i]) && b.close > 0 ? (a[i] / b.close) * 100 : NaN);
}

// Ozellik havuzlari (tum TP + orneklenmis FP; W1 icin b5>=1 alt-havuzu ayri)
const DS = {
  W1_ALL: { pos: [], neg: [] },
  W1_B1: { pos: [], neg: [] },
  S1_ALL: { pos: [], neg: [] },
  R1_ALL: { pos: [], neg: [] },
};

const syms = [...kr1m.keys()];
let negCounterS1 = 0, negCounterW1 = 0;

for (const W of WINDOWS) {
  const refW = proAll.filter((r) => r.t >= W.from && r.t <= W.to);
  const refW1 = new Map(), refS1 = new Map(), refR1 = new Map();
  for (const r of refW) {
    const cm = Math.floor(r.t / 60e3) * 60e3;
    if (r.st === '#W1') refW1.set(`${r.sym}|${cm - 60e3}|${r.dir}`, r);
    if (r.st === '#S1') refS1.set(`${r.sym}|${cm}|${r.dir}`, r);
    if (r.st === '#R1') refR1.set(`${r.sym}|${cm - 60e3}`, r);
  }

  for (const sym of syms) {
    const b1 = load1m(sym, W.from - 6 * 3600e3, W.to + 60e3);
    if (b1.length < 300 || b1[0].openTime > W.from - 60 * 60e3 || b1.at(-1).closeTime < W.to - 60e3) continue;

    const cl = b1.map((b) => b.close);
    const { st, rsi } = rsiState(cl, 14);
    const sma = I.sma(rsi, 14);
    const sr1 = I.stochRsi(cl, 14, 14, 3, 3);
    const wt10 = I.waveTrend(b1, 10, 21, 4, 'first');
    const wt9 = I.waveTrend(b1, 9, 12, 4, 'first');
    const ema9 = I.ema(cl, 9, 'first'), ema9_2 = I.ema(ema9, 9, 'first');
    const dema9 = ema9.map((v, idx) => 2 * v - ema9_2[idx]);
    const ema20 = I.ema(cl, 20, 'first'), ema50 = I.ema(cl, 50, 'first'), ema200 = I.ema(cl, 200, 'first');
    const bbMid = I.sma(cl, 20);
    const atr1 = atrPct(b1, 14);
    const mfi1 = mfi(b1, 14);
    const cci1 = cci(b1, 20);
    const rsi21 = I.rsi(cl, 21);
    const rsi21e = I.ema(rsi21, 10, 'sma');

    // 5m ve 15m (1m'den)
    const b5 = resample(b1, 300e3);
    const cl5 = b5.map((b) => b.close);
    const { st: st5, rsi: rsi5 } = rsiState(cl5, 14);
    const sma5 = I.sma(rsi5, 14);
    const sr5 = I.stochRsi(cl5, 14, 14, 3, 3);
    const wt5 = I.waveTrend(b5, 10, 21, 4, 'first');
    const idx5 = new Map(b5.map((b, k) => [b.openTime, k]));

    const b15 = resample(b1, 900e3);
    const cl15 = b15.map((b) => b.close);
    const rsi15 = I.rsi(cl15, 14);
    const wt15 = I.waveTrend(b15, 10, 21, 4, 'first');
    const idx15 = new Map(b15.map((b, k) => [b.openTime, k]));

    // 1h (cache'ten) -> 24s aralik, 24s hacim, 1h RSI/SRSI/WT
    const b1h = loadTf(all1h, sym);
    const cl1h = b1h.map((b) => b.close);
    const sr1h = b1h.length > 30 ? I.stochRsi(cl1h, 14, 14, 3, 3) : null;
    const wt1h = b1h.length > 40 ? I.waveTrend(b1h, 10, 21, 4, 'first') : null;
    // 1w pivot
    const b1w = loadTf(all1w, sym);

    const histRef = proBySym.get(sym) || [];

    function extractFeatures(i, D, isClosedEval) {
      const b = b1[i], px = b.close;
      const ot5 = Math.floor(b.openTime / 300e3) * 300e3;
      const j5 = (idx5.get(ot5) ?? -1) - 1;
      const ot15 = Math.floor(b.openTime / 900e3) * 900e3;
      const j15 = (idx15.get(ot15) ?? -1) - 1;

      // 1h son kapanmis bar
      let jh = -1;
      for (let k = b1h.length - 1; k >= 0; k--) if (b1h[k].closeTime < b.openTime) { jh = k; break; }
      let rng24 = NaN, qv24 = NaN, chg24 = NaN, r1h = NaN, k1h = NaN, wt1hVal = NaN;
      if (jh >= 24) {
        let hi = -Infinity, lo = Infinity, qv = 0;
        for (let k = jh - 23; k <= jh; k++) { hi = Math.max(hi, b1h[k].high); lo = Math.min(lo, b1h[k].low); qv += b1h[k].quoteVolume; }
        rng24 = (hi / lo - 1) * 100;
        qv24 = qv / 1e6;
        chg24 = (px / b1h[jh - 23].open - 1) * 100 * D;
        r1h = D === 1 ? sr1h.rsi[jh] : 100 - sr1h.rsi[jh];
        k1h = D === 1 ? sr1h.k[jh] : 100 - sr1h.k[jh];
        wt1hVal = wt1h ? D * wt1h.wt1[jh] : NaN;
      }

      // Haftalik fib pivot uzaklik
      let pivD = NaN;
      if (b1w.length >= 2) {
        let jw = -1;
        for (let k = b1w.length - 1; k >= 0; k--) if (b1w[k].closeTime < b.openTime) { jw = k; break; }
        if (jw >= 0) {
          const pw = b1w[jw], P = (pw.high + pw.low + pw.close) / 3, r = pw.high - pw.low;
          pivD = Math.min(...[P, P + .382 * r, P - .382 * r, P + .618 * r, P - .618 * r, P + r, P - r].map((v) => Math.abs(px - v) / px * 100));
        }
      }

      // 1m / 5m / 15m / 60m imp & range & hacim
      const impN = (n) => {
        let mx = 0;
        for (let k = Math.max(0, i - n + 1); k <= i; k++) {
          const x = b1[k];
          const v = D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100;
          if (v > mx) mx = v;
        }
        return mx;
      };
      const rngN = (n) => {
        let hi = -Infinity, lo = Infinity;
        for (let k = Math.max(0, i - n + 1); k <= i; k++) { hi = Math.max(hi, b1[k].high); lo = Math.min(lo, b1[k].low); }
        return (hi / lo - 1) * 100;
      };
      const chgN = (n) => (i >= n ? (px / b1[i - n].close - 1) * 100 * D : NaN);

      let qv5 = 0, qv60 = 0, vol20 = 0, maxBarQv5 = 0;
      for (let k = Math.max(0, i - 59); k <= i; k++) {
        qv60 += b1[k].quoteVolume;
        if (k >= i - 4) { qv5 += b1[k].quoteVolume; if (b1[k].quoteVolume > maxBarQv5) maxBarQv5 = b1[k].quoteVolume; }
        if (k >= i - 20 && k < i) vol20 += b1[k].volume;
      }
      vol20 /= 20;
      const volRatio1 = vol20 > 0 ? b.volume / vol20 : NaN;
      const volRatio5 = vol20 > 0 ? (b1.slice(i - 4, i + 1).reduce((a, x) => a + x.volume, 0) / 5) / vol20 : NaN;
      const volShare60 = qv60 > 0 ? (b.quoteVolume / qv60) * 100 : NaN;
      const volShare5of60 = qv60 > 0 ? (qv5 / qv60) * 100 : NaN;

      // BB 20 pozisyonu
      let s2 = 0; for (let k = i - 19; k <= i; k++) s2 += (cl[k] - bbMid[i]) ** 2;
      const bbStd = Math.sqrt(s2 / 20);
      const bbZ = bbStd > 0 ? ((px - bbMid[i]) / bbStd) * D : NaN;
      const bbWidth = bbMid[i] > 0 ? (4 * bbStd / bbMid[i]) * 100 : NaN;

      // RSI 1m ozellikleri
      const extR = (v) => (D === 1 ? v : 100 - v);
      let minExt5 = 99, minExt15 = 99, extRun = 0;
      for (let k = i - 4; k <= i; k++) {
        const rk = liveRsi1(st[k - 1], cl[k - 1], D === 1 ? b1[k].low : b1[k].high, 14);
        if (Number.isFinite(rk)) minExt5 = Math.min(minExt5, extR(rk));
      }
      for (let k = i - 14; k <= i; k++) {
        if (Number.isFinite(rsi[k])) minExt15 = Math.min(minExt15, extR(rsi[k]));
      }
      for (let k = i - 1; k >= Math.max(0, i - 30) && extR(rsi[k]) < 30; k--) extRun++;

      // 5m live RSI/SRSI (en uc fiyat yerine su anki fiyatla)
      let r5L = NaN, sma5L = NaN, k5C = NaN, r5C = NaN, wt5V = NaN;
      if (j5 >= 20) {
        r5L = extR(liveRsi1(st5[j5], cl5[j5], px, 14));
        r5C = extR(rsi5[j5]);
        sma5L = extR(sma5[j5]);
        k5C = extR(sr5.k[j5]);
        wt5V = D * wt5.wt1[j5];
      }
      const r15C = j15 >= 20 ? extR(rsi15[j15]) : NaN;
      const wt15V = j15 >= 25 ? D * wt15.wt1[j15] : NaN;

      // Onceki Visivero hammer-pro sinyali (ayni coin)
      let lastAnyH = 999, lastSameStratSameDirH = 999, lastSameStratOppDirH = 999;
      for (let k = histRef.length - 1; k >= 0; k--) {
        const hr = histRef[k];
        if (hr.t >= b.openTime - 60e3) continue;
        const dtH = (b.openTime - hr.t) / 3600e3;
        if (lastAnyH === 999) lastAnyH = dtH;
        if (isClosedEval === 'W1' && hr.st === '#W1') {
          if (hr.dir === D && lastSameStratSameDirH === 999) lastSameStratSameDirH = dtH;
          if (hr.dir === -D && lastSameStratOppDirH === 999) lastSameStratOppDirH = dtH;
        } else if (isClosedEval === 'S1' && hr.st === '#S1') {
          if (hr.dir === D && lastSameStratSameDirH === 999) lastSameStratSameDirH = dtH;
          if (hr.dir === -D && lastSameStratOppDirH === 999) lastSameStratOppDirH = dtH;
        }
        if (dtH > 200) break;
      }

      // Mum sekli
      const barRng = b.low > 0 ? (b.high - b.low) / b.low * 100 : 0;
      const barBody = b.open > 0 ? (b.close - b.open) / b.open * 100 * D : 0;
      const favWick = b.high > b.low ? (D === 1 ? (Math.min(b.open, b.close) - b.low) : (b.high - Math.max(b.open, b.close))) / (b.high - b.low) : 0;
      const prevBarBody = b1[i - 1].open > 0 ? (b1[i - 1].close - b1[i - 1].open) / b1[i - 1].open * 100 * D : 0;

      // DEMA9 / EMA20 / EMA50 / EMA200 mesafesi
      const distDema9 = dema9[i] > 0 ? (px / dema9[i] - 1) * 100 * D : NaN;
      const distEma20 = ema20[i] > 0 ? (px / ema20[i] - 1) * 100 * D : NaN;
      const distEma50 = ema50[i] > 0 ? (px / ema50[i] - 1) * 100 * D : NaN;
      const distEma200 = ema200[i] > 0 ? (px / ema200[i] - 1) * 100 * D : NaN;

      // Kendi coinindeki ardisik ters mum sayisi (b'den once)
      let oppBarRun = 0;
      for (let k = i - 1; k >= Math.max(0, i - 20); k--) {
        if ((D === 1 && b1[k].close < b1[k].open) || (D === -1 && b1[k].close > b1[k].open)) oppBarRun++;
        else break;
      }

      return {
        imp1: impN(1), imp3: impN(3), imp5: impN(5), imp10: impN(10), imp30: impN(30),
        rng5: rngN(5), rng15: rngN(15), rng60: rngN(60), rng24,
        chg5: chgN(5), chg15: chgN(15), chg60: chgN(60), chg24,
        atr1: atr1[i], bbZ, bbWidth,
        qv1k: b.quoteVolume / 1e3, qv5k: qv5 / 1e3, maxBarQv5k: maxBarQv5 / 1e3, qv60k: qv60 / 1e3, qv24M: qv24,
        volRatio1, volRatio5, volShare60, volShare5of60, trades: b.trades,
        rsi1m: extR(rsi[i]), rsi1mPrev: extR(rsi[i - 1]), sma1m: extR(sma[i]), sma1mPrev: extR(sma[i - 1]),
        rsiGapPrev: D * (sma[i - 1] - rsi[i - 1]),
        k1m: extR(sr1.k[i]), d1m: extR(sr1.d[i]),
        minExt5, minExt15, extRun,
        wt1: D * wt10.wt1[i], wt2: D * wt10.wt2[i], wt9_1: D * wt9.wt1[i], wt9_2: D * wt9.wt2[i],
        mfi1: extR(mfi1[i]), cci1: D * cci1[i], rsi21: extR(rsi21[i]), rsi21Gap: D * (rsi21e[i] - rsi21[i]),
        r5L, r5C, sma5L, k5C, wt5V, r15C, wt15V, r1h, k1h, wt1hVal,
        pivD, barRng, barBody, favWick, prevBarBody, oppBarRun,
        distDema9, distEma20, distEma50, distEma200,
        lastAnyH, lastSameStratSameDirH, lastSameStratOppDirH,
        sameBeforeOpp: lastSameStratSameDirH < lastSameStratOppDirH ? 1 : 0,
      };
    }

    for (let i = 200; i < b1.length; i++) {
      const b = b1[i];
      if (b.openTime < W.from || b.openTime >= W.to) continue;

      // --- #W1 ---
      const wx = I.crossAt(wt10.wt1, wt10.wt2, i);
      const yW1Up = refW1.has(`${sym}|${b.openTime}|1`);
      const yW1Dn = refW1.has(`${sym}|${b.openTime}|-1`);
      if (yW1Up || yW1Dn || wx !== 0) {
        const D = yW1Up ? 1 : yW1Dn ? -1 : wx;
        const z1 = D === 1 ? -wt10.wt1[i] : wt10.wt1[i];
        const z2 = D === 1 ? -wt10.wt2[i] : wt10.wt2[i];
        const isPos = yW1Up || yW1Dn;
        if (isPos || (wx === D && z1 >= 55 && z2 >= 55)) {
          const b5 = Math.max(...b1.slice(i - 4, i + 1).map((x) => (D === 1 ? (x.open - x.low) / x.low * 100 : (x.high - x.open) / x.open * 100)));
          if (isPos || b5 >= 1 || (++negCounterW1 % 10 === 0)) {
            const f = extractFeatures(i, D, 'W1');
            (isPos ? DS.W1_ALL.pos : DS.W1_ALL.neg).push(f);
            if (b5 >= 1) (isPos ? DS.W1_B1.pos : DS.W1_B1.neg).push(f);
          }
        }
      }

      // --- #S1 ---
      const prevR = rsi[i - 1], prevS = sma[i - 1];
      if (Number.isFinite(prevR) && Number.isFinite(prevS)) {
        for (const D of [1, -1]) {
          const isPos = refS1.has(`${sym}|${b.openTime}|${D}`);
          const extPrevS = D === 1 ? prevS : 100 - prevS;
          if (!isPos && (extPrevS >= 30 || D * (prevR - prevS) >= 0)) continue;
          const rBest = liveRsi1(st[i - 1], cl[i - 1], D === 1 ? b.high : b.low, 14);
          const sum13 = rsi.slice(i - 13, i).reduce((a, v) => a + v, 0);
          const sBest = (sum13 + rBest) / 14;
          const cross = D * (prevR - prevS) < 0 && D * (rBest - sBest) >= 0;
          if (!isPos && !cross) continue;
          if (isPos || (++negCounterS1 % 5 === 0)) {
            const f = extractFeatures(i, D, 'S1');
            (isPos ? DS.S1_ALL.pos : DS.S1_ALL.neg).push(f);
          }
        }
      }

      // --- #R1 ---
      const isPosR1 = refR1.has(`${sym}|${b.openTime}`);
      const drop = rsi[i - 1] - rsi[i];
      if (isPosR1 || (rsi[i] >= 71 && drop >= 5 && sma[i] >= 65)) {
        const f = extractFeatures(i, -1, 'R1');
        f.drop = drop;
        (isPosR1 ? DS.R1_ALL.pos : DS.R1_ALL.neg).push(f);
      }
    }
  }
}

// KS / AUC ayiricilik puani hesapla ve en guclu 22 ozelligi bas!
function ksScore(posVals, negVals) {
  const a = posVals.filter(Number.isFinite).sort((x, y) => x - y);
  const b = negVals.filter(Number.isFinite).sort((x, y) => x - y);
  if (a.length < 3 || b.length < 3) return { ks: 0, dir: 0, pa: [], pb: [] };
  // Iki sirali dizide max |CDF_a - CDF_b|
  let i = 0, j = 0, best = 0, bestSign = 0, bestThr = 0;
  while (i < a.length && j < b.length) {
    const v = a[i] <= b[j] ? a[i] : b[j];
    while (i < a.length && a[i] <= v) i++;
    while (j < b.length && b[j] <= v) j++;
    const diff = i / a.length - j / b.length; // >0 => POS daha KUCUK
    if (Math.abs(diff) > best) { best = Math.abs(diff); bestSign = diff > 0 ? -1 : 1; bestThr = v; }
  }
  const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * (arr.length - 1)))];
  return {
    ks: best,
    sign: bestSign, // +1 => POS > NEG, -1 => POS < NEG
    thr: bestThr,
    pa: [q(a, 0.05), q(a, 0.5), q(a, 0.95)],
    pb: [q(b, 0.05), q(b, 0.5), q(b, 0.95)],
  };
}

for (const [name, { pos, neg }] of Object.entries(DS)) {
  console.log(`\n==================== ${name} (POS=${pos.length}, NEG=${neg.length}) ====================`);
  if (!pos.length || !neg.length) continue;
  const fKeys = Object.keys(pos[0]);
  const ranked = fKeys.map((k) => {
    const s = ksScore(pos.map((x) => x[k]), neg.map((x) => x[k]));
    return { k, ...s };
  }).sort((a, b) => b.ks - a.ks);

  const f = (v) => (Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2)).padStart(7) : '    NaN');
  console.log('Ozellik                |  KS  | Yon |  Esik  | POS [p05 / p50 / p95]        | NEG [p05 / p50 / p95]');
  console.log('-'.repeat(104));
  for (const r of ranked.slice(0, 22)) {
    console.log(`${r.k.padEnd(22)} | ${r.ks.toFixed(2)} | ${r.sign > 0 ? ' > ' : ' < '} | ${f(r.thr)} | [${f(r.pa[0])} / ${f(r.pa[1])} / ${f(r.pa[2])}] | [${f(r.pb[0])} / ${f(r.pb[1])} / ${f(r.pb[2])}]`);
  }
}
