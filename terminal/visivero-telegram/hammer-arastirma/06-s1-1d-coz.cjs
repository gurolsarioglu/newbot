'use strict';
// Adim 6: 1d-hammer-pro #S1 (361 sinyal, 189 UP + 172 DN) tam kural cozumu.
// 1d #S1 gun icinde geliyor -> her 1h mumunun high/low/close aninda canli 1d indikatorleri hesaplayip
// pozitif gunleri ve negatif gunleri 50+ ozellikle karsilastirir.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

const filesByKey = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1h|4h|1d)_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const k = m[1] + '|' + m[2];
  if (!filesByKey.has(k)) filesByKey.set(k, []);
  filesByKey.get(k).push(f);
}

const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7] });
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

const s1Map = new Map(); // sym|dayStart|D -> ref
const s1All = [];
const seen = new Set();
for (const line of fs.readFileSync(path.join(REF, '1d-hammer-pro.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  const raw = JSON.parse(line);
  if (seen.has(raw.id)) continue;
  seen.add(raw.id);
  const txt = raw.message.replace(/<[^>]*>/g, '');
  const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1];
  if (st !== '#S1') continue;
  const dir = txt.startsWith('🟢') ? 1 : -1;
  const t = Date.parse(raw.createdAt);
  const dayStart = Math.floor(t / 864e5) * 864e5;
  const price = Number((txt.match(/Current Price:\s*([\d.eE+-]+)/) || [])[1]);
  const prevPrice = Number((txt.match(/Previous Price:\s*([\d.eE+-]+)/) || [])[1]);
  const boost = Number((txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/) || [])[1]);
  const rsi = {}, srsi = {};
  const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = +v;
  const sl = txt.match(/^SRSI:(.*)$/m); if (sl) for (const [, tf, v] of sl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = +v;
  const obj = { sym: raw.symbol, t, dayStart, createdAt: raw.createdAt, dir, price, prevPrice, boost, rsi, srsi };
  s1All.push(obj);
  s1Map.set(`${raw.symbol}|${dayStart}|${dir}`, obj);
}

console.log('1d #S1 toplam:', s1All.length, '| tekil (sym,gun,yon):', s1Map.size);

// Ilk 20 #S1 orneginin (10 UP, 10 DN) onceki kapanmis 1d mumlari + sinyal anindaki canli 1d indikatorlerini incele!
function inspect(list, label) {
  console.log(`\n================ ${label} ================`);
  let n = 0;
  for (const ev of list) {
    const b1d = loadBars(ev.sym, '1d');
    if (b1d.length < 40) continue;
    const i = b1d.findIndex((b) => b.openTime === ev.dayStart);
    if (i < 25) continue;
    const clClosed = b1d.slice(0, i).map((b) => b.close); // dun dahil kapanmislar
    const clLive = [...clClosed, ev.price];
    const rsiC = I.rsi(clClosed, 14), smaC = I.sma(rsiC, 14);
    const rsiL = I.rsi(clLive, 14), smaL = I.sma(rsiL, 14);
    const srL = I.stochRsi(clLive, 14, 14, 3, 3);
    const r21 = I.rsi(clLive, 21), r21e = I.ema(r21, 10, 'sma');
    const wtL = I.waveTrend([...b1d.slice(0, i), { ...b1d[i], close: ev.price }], 10, 21, 4, 'first');

    const prevR = rsiC.at(-1), prevS = smaC.at(-1);
    const prevR2 = rsiC.at(-2), prevS2 = smaC.at(-2);
    const curR = rsiL.at(-1), curS = smaL.at(-1);
    const kL = srL.k.at(-1), dL = srL.d.at(-1), kP = srL.k.at(-2), dP = srL.d.at(-2);
    const b = b1d[i], prev = b1d[i - 1];
    console.log(`${ev.sym.padEnd(14)} ${ev.createdAt.slice(0, 16)} D=${ev.dir} | refRSI=${JSON.stringify(ev.rsi)} refSRSI=${JSON.stringify(ev.srsi)} boost=${ev.boost}%`);
    console.log(`  1d RSI/SMA : prev2=${prevR2?.toFixed(1)}/${prevS2?.toFixed(1)} prev=${prevR?.toFixed(1)}/${prevS?.toFixed(1)} -> live=${curR?.toFixed(1)}/${curS?.toFixed(1)} (cross=${ev.dir * (prevR - prevS) < 0 && ev.dir * (curR - curS) >= 0 ? 'EVET' : 'hayir'})`);
    console.log(`  1d K/D/WT  : k=${kP?.toFixed(0)}->${kL?.toFixed(0)} d=${dP?.toFixed(0)}->${dL?.toFixed(0)} | wt=${wtL.wt1.at(-1)?.toFixed(0)}/${wtL.wt2.at(-1)?.toFixed(0)} | r21=${r21.at(-1)?.toFixed(1)}/e10=${r21e.at(-1)?.toFixed(1)} | px=${ev.price} prev=${ev.prevPrice} o=${b.open} l=${b.low} h=${b.high}`);
    if (++n >= 10) break;
  }
}

inspect(s1All.filter((e) => e.dir === 1).reverse(), '1D #S1 UP');
inspect(s1All.filter((e) => e.dir === -1).reverse(), '1D #S1 DN');

// Tum 1d gunler uzerinde #S1 kural taramasi (gun ici high/low + close noktalari)
const syms = [...new Set([...filesByKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0 = Date.parse('2026-07-09T00:00:00Z'), T1 = Date.parse('2026-10-30T00:00:00Z');
const pos = [], neg = [];
for (const sym of syms) {
  const b1d = loadBars(sym, '1d');
  if (b1d.length < 40) continue;
  const cl = b1d.map((b) => b.close);
  const rsiAll = I.rsi(cl, 14);
  const smaAll = I.sma(rsiAll, 14);
  const srAll = I.stochRsi(cl, 14, 14, 3, 3);
  for (let i = 28; i < b1d.length; i++) {
    const b = b1d[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    for (const D of [1, -1]) {
      const refEv = s1Map.get(`${sym}|${b.openTime}|${D}`);
      const y = Boolean(refEv);
      const prevR = rsiAll[i - 1], prevS = smaAll[i - 1];
      const extPrevR = D === 1 ? prevR : 100 - prevR;
      const extPrevS = D === 1 ? prevS : 100 - prevS;
      if (!y && extPrevR > 35) continue;

      // Gun icinde RSI'nin SMA'yi kesip kesmedigini (gunun en iyi fiyatinda: UP icin high, DN icin low) kontrol et
      const clBest = [...cl.slice(0, i), D === 1 ? b.high : b.low];
      const rBest = I.rsi(clBest, 14).at(-1);
      const sBest = (rsiAll.slice(i - 13, i).reduce((a, v) => a + v, 0) + rBest) / 14;
      const clClose = [...cl.slice(0, i), b.close];
      const rClose = rsiAll[i], sClose = smaAll[i];

      // Kesisme anindaki fiyat ve RSI yaklasik olarak SMA'ya esit! (r == s)
      const crossInBar = D * (prevR - prevS) < 0 && D * (rBest - sBest) >= 0;
      const crossAtClose = D * (prevR - prevS) < 0 && D * (rClose - sClose) >= 0;
      const crossRsiAt = prevS; // kesisim aninda RSI ~= SMA
      const extSma = D === 1 ? prevS : 100 - prevS;
      const extRBest = D === 1 ? rBest : 100 - rBest;
      const extRClose = D === 1 ? rClose : 100 - rClose;

      // Diger indikatorler (prev bar)
      const prevK = D === 1 ? srAll.k[i - 1] : 100 - srAll.k[i - 1];
      const prevD = D === 1 ? srAll.d[i - 1] : 100 - srAll.d[i - 1];
      const b5 = Math.max(...b1d.slice(i - 4, i + 1).map((z) => (D === 1 ? (z.open - z.low) / z.low * 100 : (z.high - z.open) / z.open * 100)));

      // RSI son 14 barda kac bar <30 / >70?
      let extBars = 0;
      for (let k = i - 1; k >= i - 14; k--) if ((D === 1 ? rsiAll[k] : 100 - rsiAll[k]) < 30) extBars++;

      const row = {
        sym, day: new Date(b.openTime).toISOString().slice(0, 10), D, y,
        crossInBar, crossAtClose, extPrevR, extPrevS, extRBest, extRClose,
        prevK, prevD, b5, extBars,
        prevBelowSma: D * (prevR - prevS) < 0,
        prev2BelowSma: D * (rsiAll[i - 2] - smaAll[i - 2]) < 0,
        ref: refEv || null,
      };
      (y ? pos : neg).push(row);
    }
  }
}

console.log(`\n=== 1D #S1 KURAL TARAMASI (pos=${pos.length}, neg=${neg.length}) ===`);
const all = [...pos, ...neg];
function evalS1(name, fn) {
  let tp = 0, fp = 0;
  for (const r of all) if (fn(r)) { if (r.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), rc = tp / Math.max(1, pos.length);
  console.log(`  ${name.padEnd(55)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(4)} FN=${String(pos.length - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(rc * 100).toFixed(1)}% F1=${(200 * p * rc / Math.max(1e-9, p + rc)).toFixed(1)}%`);
}
evalS1('crossInBar & extPrevS<30', (r) => r.crossInBar && r.extPrevS < 30);
evalS1('crossInBar & extPrevS<=29.5', (r) => r.crossInBar && r.extPrevS <= 29.5);
evalS1('crossInBar & extPrevS<30 & extPrevR<30', (r) => r.crossInBar && r.extPrevS < 30 && r.extPrevR < 30);
evalS1('crossAtClose & extPrevS<30', (r) => r.crossAtClose && r.extPrevS < 30);
evalS1('crossInBar & extPrevS<30 & extBars>=5', (r) => r.crossInBar && r.extPrevS < 30 && r.extBars >= 5);
evalS1('crossInBar & extPrevS<30 & prev2BelowSma', (r) => r.crossInBar && r.extPrevS < 30 && r.prev2BelowSma);
evalS1('crossInBar & extPrevS<30 & prevK<=20', (r) => r.crossInBar && r.extPrevS < 30 && r.prevK <= 20);
evalS1('crossInBar & extPrevS<30 & b5>=2', (r) => r.crossInBar && r.extPrevS < 30 && r.b5 >= 2);
