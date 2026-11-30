'use strict';
// Bagimsiz Hammer Ailesi Sinyal Motoru (visivero-telegram)
// Kapsam:
//   - 1d-hammer-pro : #W1 (F1=%90.5), #R1 (F1=%94.7), #S1 (F1=%75.4)
//   - hammer-pro 1m : #W1 (F1=%68.0, HOLD=%68.4), #R1 (R=%100, 1sa ort +%2.79), #S1 (opsiyonel/yildizli)
//   - hammer-pro-plus & hammer (duz) turetimi (P=%99.8+ / %100)
// Not: botlar-v1 ile hicbir baglantisi yoktur; tamamen bagimsiz saf sinyal motorudur.

const I = require('./ind.cjs');

const ESIKLER = Object.freeze({
  d1: Object.freeze({
    w1WtMin: 55,
    w1SogumaMs: 5 * 864e5,
    r1RsiMin: 71,
    r1RsiDususMin: 5,
    r1SmaMin: 65,
    r1SogumaMs: 2 * 864e5,
    s1ExtMax: 29.5, // Daha siki keskinlik icin 29.0 secilebilir
    s1SogumaMs: 2 * 864e5,
  }),
  m1: Object.freeze({
    w1WtMin: 55,
    w1BoostMin: 1.0,
    w1MinExtRsiMax: 26.5,
    w1Rng24Max: 18.0,
    w1PivDistMax: 9.0,
    w1SogumaMs: 96 * 3600e3,

    r1RsiMin: 71,
    r1RsiDususMin: 5,
    r1SmaMin: 65,
    r1DistEma20Min: 4.5,
    r1Chg15Min: 9.0,
    r1Rsi5mMin: 70,
    r1Rsi1hMin: 70,
    // Gercek arsivde iki #R1 arasi en kisa mesafe 19.03 saat; 4 saat secilerek
    // ayni pump tekrarini engellerken erken adayin gercek #R1'i kilitlemesi onlenir.
    r1SogumaMs: 4 * 3600e3,

    s1PrevSmaExtMax: 30,
    s1Rng5Min: 1.5,
    s1DistEma20Max: -1.5,
    s1K5ExtMax: 15,
    s1SogumaMs: 30 * 60e3,

    plusBoostMin: 2.0,
  }),
});

function klineToBar(k) {
  if (!Array.isArray(k)) return k;
  return {
    openTime: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5]),
    closeTime: Number(k[6]),
    quoteVolume: Number(k[7] || 0),
    rawOpen: typeof k[1] === 'string' ? k[1] : undefined,
    rawHigh: typeof k[2] === 'string' ? k[2] : undefined,
    rawLow: typeof k[3] === 'string' ? k[3] : undefined,
    rawClose: typeof k[4] === 'string' ? k[4] : undefined,
  };
}

function isSixWayExtreme(dir, r1, r5, r1h, s1, s5, s1h) {
  if (![r1, r5, r1h, s1, s5, s1h].every(I.isNum)) return false;
  if (dir === 1) {
    return r1 <= 22 && r5 <= 23 && r1h <= 27 && s1 <= 10 && s5 <= 10 && s1h <= 10;
  }
  return r1 >= 78 && r5 >= 77 && r1h >= 73 && s1 >= 90 && s5 >= 90 && s1h >= 90;
}

function turetilenBotlar(strateji, dir, boost, r1, r5, r1h, s1, s5, s1h) {
  const botlar = ['hammer-pro'];
  const yildiz = I.isNum(boost) && boost >= ESIKLER.m1.plusBoostMin;
  const altili = isSixWayExtreme(dir, r1, r5, r1h, s1, s5, s1h);
  if (yildiz || altili) botlar.push('hammer-pro-plus');
  if (strateji === '#S1' || strateji === '#R1') botlar.push('hammer');
  return { botlar, yildiz, altili };
}

function resample5m(bars1m) {
  const b5 = [];
  for (const x of bars1m) {
    const ot = Math.floor(x.openTime / 300e3) * 300e3;
    const last = b5[b5.length - 1];
    if (!last || last.openTime !== ot) {
      b5.push({
        openTime: ot,
        open: x.open,
        high: x.high,
        low: x.low,
        close: x.close,
        closeTime: ot + 300e3 - 1,
      });
    } else {
      if (x.high > last.high) last.high = x.high;
      if (x.low < last.low) last.low = x.low;
      last.close = x.close;
    }
  }
  return b5;
}

/**
 * 1D-HAMMER-PRO tarayicisi (#W1, #R1, #S1).
 * @param {string} sym Ornek: 'BTCUSDT'
 * @param {Array} bars1d Kapali gunluk barlar (kronolojik)
 * @param {Array} bars1h Saatlik barlar (#S1 gun-ici tespiti icin; bos ise yalniz #W1/#R1 calisir)
 * @param {object} [opts] { fromTime, toTime, baslangicDurum, s1ExtMax, w1Etkin, r1Etkin, s1Etkin }
 */
function tara1d(sym, bars1d, bars1h = [], opts = {}) {
  const b1d = bars1d.map(klineToBar);
  if (b1d.length < 45) return { sinyaller: [], durum: opts.baslangicDurum || {} };
  const b1h = (bars1h || []).map(klineToBar);

  const cfg = {
    w1WtMin: opts.w1WtMin ?? ESIKLER.d1.w1WtMin,
    w1SogumaMs: opts.w1SogumaMs ?? ESIKLER.d1.w1SogumaMs,
    r1RsiMin: opts.r1RsiMin ?? ESIKLER.d1.r1RsiMin,
    r1RsiDususMin: opts.r1RsiDususMin ?? ESIKLER.d1.r1RsiDususMin,
    r1SmaMin: opts.r1SmaMin ?? ESIKLER.d1.r1SmaMin,
    r1SogumaMs: opts.r1SogumaMs ?? ESIKLER.d1.r1SogumaMs,
    s1ExtMax: opts.s1ExtMax ?? ESIKLER.d1.s1ExtMax,
    s1SogumaMs: opts.s1SogumaMs ?? ESIKLER.d1.s1SogumaMs,
    w1Etkin: opts.w1Etkin !== false,
    r1Etkin: opts.r1Etkin !== false,
    s1Etkin: opts.s1Etkin !== false,
    fromTime: opts.fromTime ?? -Infinity,
    toTime: opts.toTime ?? Infinity,
  };

  const cl = b1d.map((b) => b.close);
  const { st, rsi } = I.rsiState(cl, 14);
  const sma = I.sma(rsi, 14);
  const sr1d = I.stochRsi(cl, 14, 14, 3, 3);
  const wt = I.waveTrend(b1d, 10, 21, 4, 'first');

  const hByDay = new Map();
  for (const h of b1h) {
    const d = Math.floor(h.openTime / 864e5) * 864e5;
    if (!hByDay.has(d)) hByDay.set(d, []);
    hByDay.get(d).push(h);
  }

  const prevDurum = opts.baslangicDurum || {};
  const lastW1 = { 1: prevDurum.lastW1?.[1] ?? -1e15, '-1': prevDurum.lastW1?.['-1'] ?? -1e15 };
  const lastS1 = { 1: prevDurum.lastS1?.[1] ?? -1e15, '-1': prevDurum.lastS1?.['-1'] ?? -1e15 };
  let lastR1 = prevDurum.lastR1 ?? -1e15;

  const sinyaller = [];
  const startIdx = Math.max(40, opts.startIndex ?? 40);

  for (let i = startIdx; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < cfg.fromTime || b.openTime >= cfg.toTime) continue;

    // 1) #W1 — Gun kapanisi WaveTrend(10,21,4) kesisimi & |wt1|>=55 & |wt2|>=55
    if (cfg.w1Etkin) {
      const wx = I.crossAt(wt.wt1, wt.wt2, i);
      if (wx !== 0) {
        const z1 = wx === 1 ? -wt.wt1[i] : wt.wt1[i];
        const z2 = wx === 1 ? -wt.wt2[i] : wt.wt2[i];
        if (z1 >= cfg.w1WtMin && z2 >= cfg.w1WtMin && b.openTime - lastW1[wx] >= cfg.w1SogumaMs) {
          lastW1[wx] = b.openTime;
          const prevB = b1d[i - 1];
          const boost = wx === 1
            ? ((b.open - b.low) / b.low) * 100
            : ((b.high - b.open) / b.open) * 100;
          sinyaller.push({
            bot: '1d-hammer-pro',
            botlar: ['1d-hammer-pro'],
            symbol: sym,
            timeframe: '1d',
            strateji: '#W1',
            yon: wx,
            zaman: b.openTime + 864e5,
            barOpenTime: b.openTime,
            fiyat: b.close,
            fiyatMetni: I.fiyatMetni(b.close, b.rawClose),
            oncekiFiyat: prevB.close,
            oncekiFiyatMetni: I.fiyatMetni(prevB.close, prevB.rawClose),
            boost,
            yildiz: boost >= 2.0,
            metrikler: {
              rsi1d: rsi[i],
              smaRsi1d: sma[i],
              srsi1d: sr1d.k[i],
              wt1: wt.wt1[i],
              wt2: wt.wt2[i],
            },
          });
        }
      }
    }

    // 2) #R1 — Gun kapanisi asiri alim sert RSI dususu (yalniz SHORT)
    if (cfg.r1Etkin && I.isNum(rsi[i]) && I.isNum(rsi[i - 1]) && I.isNum(sma[i])) {
      const rsiDusus = rsi[i - 1] - rsi[i];
      if (
        rsi[i] >= cfg.r1RsiMin
        && rsiDusus >= cfg.r1RsiDususMin
        && sma[i] >= cfg.r1SmaMin
        && b.openTime - lastR1 >= cfg.r1SogumaMs
      ) {
        lastR1 = b.openTime;
        const prevB = b1d[i - 1];
        const boost = ((b.high - b.open) / b.open) * 100;
        sinyaller.push({
          bot: '1d-hammer-pro',
          botlar: ['1d-hammer-pro'],
          symbol: sym,
          timeframe: '1d',
          strateji: '#R1',
          yon: -1,
          zaman: b.openTime + 864e5,
          barOpenTime: b.openTime,
          fiyat: b.close,
          fiyatMetni: I.fiyatMetni(b.close, b.rawClose),
          oncekiFiyat: prevB.close,
          oncekiFiyatMetni: I.fiyatMetni(prevB.close, prevB.rawClose),
          boost,
          yildiz: boost >= 2.0,
          metrikler: {
            rsi1d: rsi[i],
            rsiDusus,
            smaRsi1d: sma[i],
            srsi1d: sr1d.k[i],
          },
        });
      }
    }

    // 3) #S1 — Gun-ici saatlik kapanislarda canli 1d RSI / SMA14 kesisimi
    if (cfg.s1Etkin) {
      const hours = hByDay.get(b.openTime);
      const prevR = rsi[i - 1];
      const prevS = sma[i - 1];
      if (hours && hours.length > 0 && I.isNum(prevR) && I.isNum(prevS) && st[i - 1]) {
        let sum13 = 0;
        let ok13 = true;
        for (let k = i - 13; k < i; k++) {
          if (!I.isNum(rsi[k])) { ok13 = false; break; }
          sum13 += rsi[k];
        }
        if (ok13) {
          for (const D of [1, -1]) {
            if (D * (prevR - prevS) >= 0) continue;
            if (b.openTime - lastS1[D] < cfg.s1SogumaMs) continue;
            for (const h of hours) {
              const liveR = I.liveRsi1(st[i - 1], cl[i - 1], h.close, 14);
              const liveS = (sum13 + liveR) / 14;
              const extR = D === 1 ? liveR : 100 - liveR;
              if (D * (liveR - liveS) >= 0 && extR <= cfg.s1ExtMax) {
                lastS1[D] = b.openTime;
                const boost = D === 1
                  ? ((h.open - h.low) / h.low) * 100
                  : ((h.high - h.open) / h.open) * 100;
                sinyaller.push({
                  bot: '1d-hammer-pro',
                  botlar: ['1d-hammer-pro'],
                  symbol: sym,
                  timeframe: '1d',
                  strateji: '#S1',
                  yon: D,
                  zaman: h.closeTime + 1,
                  barOpenTime: b.openTime,
                  fiyat: h.close,
                  fiyatMetni: I.fiyatMetni(h.close, h.rawClose),
                  oncekiFiyat: b1d[i - 1].close,
                  oncekiFiyatMetni: I.fiyatMetni(b1d[i - 1].close, b1d[i - 1].rawClose),
                  boost,
                  yildiz: boost >= 2.0,
                  metrikler: {
                    rsi1d: liveR,
                    smaRsi1d: liveS,
                  },
                });
                break;
              }
            }
          }
        }
      }
    }
  }

  return {
    sinyaller,
    durum: { lastW1, lastS1, lastR1 },
  };
}

/**
 * 1M HAMMER-PRO (+ HAMMER-PRO-PLUS & HAMMER turetimi) tarayicisi.
 * @param {string} sym Ornek: 'BTCUSDT'
 * @param {Array} bars1m 1 dakikalik barlar
 * @param {Array} bars1h 1 saatlik barlar (24s aralik & 1h RSI icin)
 * @param {Array} bars1w Haftalik barlar (haftalik Fibonacci pivot mesafesi icin)
 * @param {object} [opts] { fromTime, toTime, baslangicDurum, w1Etkin, r1Etkin, s1Etkin, s1SadeceYildiz }
 */
function tara1m(sym, bars1m, bars1h = [], bars1w = [], opts = {}) {
  const b1 = bars1m.map(klineToBar);
  if (b1.length < 70) return { sinyaller: [], durum: opts.baslangicDurum || {} };
  const b1h = (bars1h || []).map(klineToBar);
  const b1w = (bars1w || []).map(klineToBar);

  const cfg = {
    w1Etkin: opts.w1Etkin !== false,
    r1Etkin: opts.r1Etkin !== false,
    s1Etkin: opts.s1Etkin !== false,
    s1SadeceYildiz: opts.s1SadeceYildiz ?? false,
    fromTime: opts.fromTime ?? -Infinity,
    toTime: opts.toTime ?? Infinity,
    w1WtMin: opts.w1WtMin ?? ESIKLER.m1.w1WtMin,
    w1BoostMin: opts.w1BoostMin ?? ESIKLER.m1.w1BoostMin,
    w1MinExtRsiMax: opts.w1MinExtRsiMax ?? ESIKLER.m1.w1MinExtRsiMax,
    w1Rng24Max: opts.w1Rng24Max ?? ESIKLER.m1.w1Rng24Max,
    w1PivDistMax: opts.w1PivDistMax ?? ESIKLER.m1.w1PivDistMax,
    w1SogumaMs: opts.w1SogumaMs ?? ESIKLER.m1.w1SogumaMs,
    r1SogumaMs: opts.r1SogumaMs ?? ESIKLER.m1.r1SogumaMs,
    s1SogumaMs: opts.s1SogumaMs ?? ESIKLER.m1.s1SogumaMs,
  };

  const cl = b1.map((b) => b.close);
  const { st, rsi } = I.rsiState(cl, 14);
  const sma = I.sma(rsi, 14);
  const sr1 = I.stochRsi(cl, 14, 14, 3, 3);
  const wt = I.waveTrend(b1, 10, 21, 4, 'first');
  const ema20 = I.ema(cl, 20, 'first');

  const b5 = resample5m(b1);
  const cl5 = b5.map((x) => x.close);
  const { st: st5, rsi: rsi5 } = I.rsiState(cl5, 14);
  const sr5 = I.stochRsi(cl5, 14, 14, 3, 3);
  const idx5 = new Map(b5.map((x, k) => [x.openTime, k]));

  const cl1h = b1h.map((x) => x.close);
  const { st: st1h, rsi: rsi1h } = b1h.length > 30 ? I.rsiState(cl1h, 14) : { st: [], rsi: [] };
  const sr1h = b1h.length > 30 ? I.stochRsi(cl1h, 14, 14, 3, 3) : { raw: [] };

  const prevDurum = opts.baslangicDurum || {};
  let curW1 = prevDurum.curW1 ? { ...prevDurum.curW1 } : null;
  let lastR1At = prevDurum.lastR1At ?? -1e15;
  const lastS1At = { 1: prevDurum.lastS1At?.[1] ?? -1e15, '-1': prevDurum.lastS1At?.['-1'] ?? -1e15 };

  const sinyaller = [];
  const startIdx = Math.max(60, opts.startIndex ?? 60);

  let jhPtr = -1;
  let jwPtr = -1;

  for (let i = startIdx; i < b1.length; i++) {
    const b = b1[i];
    if (b.openTime < cfg.fromTime || b.openTime >= cfg.toTime) continue;

    while (jhPtr + 1 < b1h.length && b1h[jhPtr + 1].closeTime < b.openTime) jhPtr++;
    while (jwPtr + 1 < b1w.length && b1w[jwPtr + 1].closeTime < b.openTime) jwPtr++;

    const getMultiTf = () => {
      let r5 = NaN;
      let k5 = NaN;
      const j5 = (idx5.get(Math.floor(b.openTime / 300e3) * 300e3) ?? -1) - 1;
      if (j5 >= 20 && st5[j5]) {
        r5 = I.liveRsi1(st5[j5], cl5[j5], b.close, 14);
        const winR = [...rsi5.slice(j5 - 12, j5 + 1), r5];
        const mn = Math.min(...winR);
        const mx = Math.max(...winR);
        const rawL = mx === mn ? 0 : (100 * (r5 - mn)) / (mx - mn);
        k5 = (sr5.raw[j5 - 1] + sr5.raw[j5] + rawL) / 3;
      }

      let rng24 = NaN;
      let r1h = NaN;
      let k1h = NaN;
      if (jhPtr >= 24 && st1h[jhPtr]) {
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = jhPtr - 23; k <= jhPtr; k++) {
          if (b1h[k].high > hi) hi = b1h[k].high;
          if (b1h[k].low < lo) lo = b1h[k].low;
        }
        rng24 = (hi / lo - 1) * 100;
        r1h = I.liveRsi1(st1h[jhPtr], cl1h[jhPtr], b.close, 14);
        const winH = [...rsi1h.slice(jhPtr - 12, jhPtr + 1), r1h];
        const mnH = Math.min(...winH);
        const mxH = Math.max(...winH);
        const rawH = mxH === mnH ? 0 : (100 * (r1h - mnH)) / (mxH - mnH);
        k1h = (sr1h.raw[jhPtr - 1] + sr1h.raw[jhPtr] + rawH) / 3;
      }

      const pivD = jwPtr >= 0 ? I.nearestFibPivotDistPct(b1w[jwPtr], b.close) : NaN;
      return { r5, k5, r1h, k1h, rng24, pivD };
    };

    // 1) #R1 — 1m bar kapanisi asiri alim sert RSI dususu + hiper-pump baglami (SHORT)
    if (
      cfg.r1Etkin
      && I.isNum(rsi[i])
      && I.isNum(rsi[i - 1])
      && I.isNum(sma[i])
      && rsi[i] >= ESIKLER.m1.r1RsiMin
      && (rsi[i - 1] - rsi[i]) >= ESIKLER.m1.r1RsiDususMin
      && sma[i] >= ESIKLER.m1.r1SmaMin
      && b.openTime - lastR1At >= cfg.r1SogumaMs
    ) {
      const dist20 = (b.close / ema20[i] - 1) * 100;
      const chg15 = (b.close / b1[i - 15].close - 1) * 100;
      if (dist20 >= ESIKLER.m1.r1DistEma20Min && chg15 >= ESIKLER.m1.r1Chg15Min) {
        const tf = getMultiTf();
        if (tf.r5 >= ESIKLER.m1.r1Rsi5mMin && tf.r1h >= ESIKLER.m1.r1Rsi1hMin) {
          lastR1At = b.openTime;
          let boost = 0;
          for (let k = i - 4; k <= i; k++) {
            const v = ((b1[k].high - b1[k].open) / b1[k].open) * 100;
            if (v > boost) boost = v;
          }
          const tur = turetilenBotlar('#R1', -1, boost, rsi[i], tf.r5, tf.r1h, sr1.k[i], tf.k5, tf.k1h);
          sinyaller.push({
            bot: 'hammer-pro',
            botlar: tur.botlar,
            symbol: sym,
            timeframe: '1m',
            strateji: '#R1',
            yon: -1,
            zaman: b.openTime + 60e3,
            barOpenTime: b.openTime,
            fiyat: b.close,
            fiyatMetni: I.fiyatMetni(b.close, b.rawClose),
            oncekiFiyat: b1[i - 1].close,
            oncekiFiyatMetni: I.fiyatMetni(b1[i - 1].close, b1[i - 1].rawClose),
            boost,
            yildiz: tur.yildiz,
            metrikler: {
              rsi1m: rsi[i],
              rsi5m: tf.r5,
              rsi1h: tf.r1h,
              srsi1m: sr1.k[i],
              srsi5m: tf.k5,
              srsi1h: tf.k1h,
              smaRsi1m: sma[i],
              rsiDusus: rsi[i - 1] - rsi[i],
              pivD: tf.pivD,
            },
          });
        }
      }
    }

    // 2) #W1 — 1m WaveTrend(10,21,4) kesisimi & |wt1|>=55 & |wt2|>=55
    if (cfg.w1Etkin) {
      const wx = I.crossAt(wt.wt1, wt.wt2, i);
      if (wx !== 0) {
        const z1 = wx === 1 ? -wt.wt1[i] : wt.wt1[i];
        const z2 = wx === 1 ? -wt.wt2[i] : wt.wt2[i];
        if (z1 >= cfg.w1WtMin && z2 >= cfg.w1WtMin) {
          let imp5 = 0;
          let minExt = 99;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k];
            const v = wx === 1
              ? ((x.open - x.low) / x.low) * 100
              : ((x.high - x.open) / x.open) * 100;
            if (v > imp5) imp5 = v;
            const rk = I.liveRsi1(st[k - 1], cl[k - 1], wx === 1 ? x.low : x.high, 14);
            if (I.isNum(rk)) {
              const ext = wx === 1 ? rk : 100 - rk;
              if (ext < minExt) minExt = ext;
            }
          }
          if (imp5 >= cfg.w1BoostMin && minExt <= cfg.w1MinExtRsiMax) {
            const tf = getMultiTf();
            const okRng = !(tf.rng24 > cfg.w1Rng24Max);
            const okPiv = !(tf.pivD > cfg.w1PivDistMax);
            const okCd = !(curW1 && curW1.D === wx && b.openTime - curW1.t < cfg.w1SogumaMs);
            if (okRng && okPiv && okCd) {
              curW1 = { D: wx, t: b.openTime };
              const tur = turetilenBotlar('#W1', wx, imp5, rsi[i], tf.r5, tf.r1h, sr1.k[i], tf.k5, tf.k1h);
              sinyaller.push({
                bot: 'hammer-pro',
                botlar: tur.botlar,
                symbol: sym,
                timeframe: '1m',
                strateji: '#W1',
                yon: wx,
                zaman: b.openTime + 60e3,
                barOpenTime: b.openTime,
                fiyat: b.close,
                fiyatMetni: I.fiyatMetni(b.close, b.rawClose),
                oncekiFiyat: b1[i - 1].close,
                oncekiFiyatMetni: I.fiyatMetni(b1[i - 1].close, b1[i - 1].rawClose),
                boost: imp5,
                yildiz: tur.yildiz,
                metrikler: {
                  rsi1m: rsi[i],
                  rsi5m: tf.r5,
                  rsi1h: tf.r1h,
                  srsi1m: sr1.k[i],
                  srsi5m: tf.k5,
                  srsi1h: tf.k1h,
                  wt1: wt.wt1[i],
                  wt2: wt.wt2[i],
                  pivD: tf.pivD,
                  rng24: tf.rng24,
                },
              });
            }
          }
        }
      }
    }

    // 3) #S1 — 1m bar-ici asiri RSI/SMA kesisimi (opsiyonel; s1SadeceYildiz ile Boost>=2% filtrelenebilir)
    if (cfg.s1Etkin && I.isNum(rsi[i - 1]) && I.isNum(sma[i - 1]) && st[i - 1]) {
      const prevR = rsi[i - 1];
      const prevS = sma[i - 1];
      let sum13 = 0;
      let ok13 = true;
      for (let k = i - 13; k < i; k++) {
        if (!I.isNum(rsi[k])) { ok13 = false; break; }
        sum13 += rsi[k];
      }
      if (ok13) {
        for (const D of [1, -1]) {
          const extPrevS = D === 1 ? prevS : 100 - prevS;
          if (extPrevS >= ESIKLER.m1.s1PrevSmaExtMax || D * (prevR - prevS) >= 0) continue;
          const rBest = I.liveRsi1(st[i - 1], cl[i - 1], D === 1 ? b.high : b.low, 14);
          const sBest = (sum13 + rBest) / 14;
          if (!(D * (rBest - sBest) >= 0)) continue;

          let imp5 = 0;
          let hi5 = -Infinity;
          let lo5 = Infinity;
          for (let k = i - 4; k <= i; k++) {
            const x = b1[k];
            const v = D === 1
              ? ((x.open - x.low) / x.low) * 100
              : ((x.high - x.open) / x.open) * 100;
            if (v > imp5) imp5 = v;
            if (x.high > hi5) hi5 = x.high;
            if (x.low < lo5) lo5 = x.low;
          }
          const rng5 = (hi5 / lo5 - 1) * 100;
          const dist20 = (b.close / ema20[i] - 1) * 100 * D;
          if (rng5 < ESIKLER.m1.s1Rng5Min || dist20 > ESIKLER.m1.s1DistEma20Max) continue;
          if (cfg.s1SadeceYildiz && imp5 < ESIKLER.m1.plusBoostMin) continue;

          const tf = getMultiTf();
          const extK5 = D === 1 ? tf.k5 : 100 - tf.k5;
          if (!(extK5 <= ESIKLER.m1.s1K5ExtMax)) continue;
          if (b.openTime - lastS1At[D] < cfg.s1SogumaMs) continue;

          lastS1At[D] = b.openTime;
          const tur = turetilenBotlar('#S1', D, imp5, rsi[i], tf.r5, tf.r1h, sr1.k[i], tf.k5, tf.k1h);
          sinyaller.push({
            bot: 'hammer-pro',
            botlar: tur.botlar,
            symbol: sym,
            timeframe: '1m',
            strateji: '#S1',
            yon: D,
            zaman: b.openTime,
            barOpenTime: b.openTime,
            fiyat: b.close,
            fiyatMetni: I.fiyatMetni(b.close, b.rawClose),
            oncekiFiyat: b1[i - 1].close,
            oncekiFiyatMetni: I.fiyatMetni(b1[i - 1].close, b1[i - 1].rawClose),
            boost: imp5,
            yildiz: tur.yildiz,
            metrikler: {
              rsi1m: rsi[i],
              rsi5m: tf.r5,
              rsi1h: tf.r1h,
              srsi1m: sr1.k[i],
              srsi5m: tf.k5,
              srsi1h: tf.k1h,
              pivD: tf.pivD,
              rng5,
            },
          });
        }
      }
    }
  }

  return {
    sinyaller,
    durum: { curW1, lastR1At, lastS1At },
  };
}

function fmtRsi(v) {
  if (!I.isNum(v)) return '-';
  const r = Math.round(v);
  return `${r}${r <= 30 || r >= 70 ? '❗️' : ''}`;
}
function fmtSrsi(v) {
  if (!I.isNum(v)) return '-';
  const r = Math.round(v);
  return `${r}${r <= 10 || r >= 90 ? '❗️' : ''}`;
}

/**
 * Visivero bicimine uyumlu, fiyat hassasiyetini koruyan Telegram mesaj metni.
 */
function formatHammerMesaji(sinyal, hedefBot = sinyal.bot) {
  const ikon = sinyal.yon === 1 ? '🟢' : '🔴';
  const yildiz = sinyal.yildiz ? ' ⭐️' : '';
  const sign = sinyal.yon === 1 ? '-' : '+';
  const boostStr = I.isNum(sinyal.boost) ? `${sign}${Math.abs(sinyal.boost).toFixed(2)}%` : '-';
  const lines = [`${ikon} #${sinyal.symbol}${yildiz}`];

  if (hedefBot !== 'hammer') {
    lines.push(`Strategy: ${sinyal.strateji}`);
  }
  lines.push(`Boost Value: ${boostStr}`);
  lines.push(`Current Price: ${sinyal.fiyatMetni}`);
  lines.push(`Previous Price: ${sinyal.oncekiFiyatMetni}`);

  const m = sinyal.metrikler || {};
  if (sinyal.timeframe === '1d') {
    lines.push(`RSI: 1d.${fmtRsi(m.rsi1d)}`);
    if (I.isNum(m.srsi1d)) lines.push(`SRSI: 1d.${fmtSrsi(m.srsi1d)}`);
    if (sinyal.strateji === '#W1') lines.push(`WT: 1d${ikon}`);
  } else {
    lines.push(`RSI: 1m.${fmtRsi(m.rsi1m)} | 5m.${fmtRsi(m.rsi5m)} | 1h.${fmtRsi(m.rsi1h)}`);
    lines.push(`SRSI: 1m.${fmtSrsi(m.srsi1m)} | 5m.${fmtSrsi(m.srsi5m)} | 1h.${fmtSrsi(m.srsi1h)}`);
    if (hedefBot !== 'hammer' && sinyal.strateji === '#W1') {
      lines.push(`WT: 1m${ikon}`);
    }
    if (hedefBot !== 'hammer' && I.isNum(m.pivD) && m.pivD <= 1.0) {
      lines.push(`Pivot: %${m.pivD.toFixed(2)} ⚠️`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  ESIKLER,
  klineToBar,
  isSixWayExtreme,
  turetilenBotlar,
  tara1d,
  tara1m,
  formatHammerMesaji,
};
