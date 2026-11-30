'use strict';
// Adim 2: parity/data/cache icindeki yerel Binance mumlarini kullanarak
// gercek #R1, #S1 ve #W1 (ozellikle boost<1 ve boost>=1) sinyallerinin tam mum anatomisini inceler.
// Hic ag istegi yapmaz, botlar-v1'e dokunmaz.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

// Cache'teki kr_<sym>_<tf>_<start>_<end>.json dosyalarini indeksle
const files = fs.readdirSync(CACHE);
const byTf = {};
const krIndex = new Map(); // sym|tf -> [{file, s, e}]
for (const f of files) {
  const m = f.match(/^(kr|k)_([A-Z0-9]+)_(1m|5m|15m|1h|4h|1d|1w)_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  const [, kind, sym, tf, a, b] = m;
  byTf[kind + '_' + tf] = (byTf[kind + '_' + tf] || 0) + 1;
  if (kind === 'kr') {
    const k = sym + '|' + tf;
    if (!krIndex.has(k)) krIndex.set(k, []);
    krIndex.get(k).push({ file: f, s: Number(a), e: Number(b) });
  }
}
console.log('Cache ozeti:', byTf);

const toBar = (k) => ({
  openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4],
  volume: +k[5], closeTime: k[6], quoteVolume: +k[7], trades: k[8], takerBuyBase: +k[9],
});

const barCache = new Map();
function loadBars(sym, tf, tTarget) {
  const k = sym + '|' + tf;
  if (barCache.has(k)) return barCache.get(k);
  const list = krIndex.get(k);
  if (!list || !list.length) return null;
  // Tum kr dosyalarini birlestir (duplicate openTime'lari ayikla)
  const map = new Map();
  for (const item of list) {
    if (tTarget && (item.e < tTarget - 7 * 864e5 || item.s > tTarget + 864e5)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(CACHE, item.file), 'utf8'));
      for (const r of raw) map.set(r[0], toBar(r));
    } catch { }
  }
  const bars = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  barCache.set(k, bars);
  return bars;
}

// hammer-pro mesajlarini oku (20.10 - 30.10 arasi)
const pro = [];
const seen = new Set();
for (const line of fs.readFileSync(path.join(REF, 'hammer-pro.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  const raw = JSON.parse(line);
  if (seen.has(raw.id)) continue;
  seen.add(raw.id);
  const t = Date.parse(raw.createdAt);
  const txt = raw.message.replace(/<[^>]*>/g, '');
  const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1];
  const boost = Number((txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/) || [])[1]);
  const price = Number((txt.match(/Current Price:\s*([\d.eE+-]+)/) || [])[1]);
  const prevPrice = Number((txt.match(/Previous Price:\s*([\d.eE+-]+)/) || [])[1]);
  const dir = txt.startsWith('🟢') ? 1 : -1;
  const rsi = {}, srsi = {};
  const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = Number(v);
  const sl = txt.match(/^SRSI:(.*)$/m); if (sl) for (const [, tf, v] of sl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) srsi[tf] = Number(v);
  pro.push({ id: raw.id, sym: raw.symbol, t, createdAt: raw.createdAt, st, dir, boost, price, prevPrice, rsi, srsi, txt });
}

function inspectEvent(ev, label) {
  const b1 = loadBars(ev.sym, '1m', ev.t);
  if (!b1 || b1.length < 100) return false;
  // Sinyal anindaki son kapanmis 1m mumu bul (closeTime < ev.t)
  let i = -1;
  for (let k = b1.length - 1; k >= 0; k--) {
    if (b1[k].closeTime < ev.t) { i = k; break; }
  }
  if (i < 60 || i + 1 >= b1.length) return false;
  // Sureklilik kontrolu
  if (ev.t - b1[i].closeTime > 120e3) return false;

  const closesClosed = b1.slice(0, i + 1).map((b) => b.close);
  const closesLive = [...closesClosed, ev.price];
  const rsiC = I.rsi(closesClosed);
  const smaC = I.sma(rsiC, 14);
  const rsiL = I.rsi(closesLive);
  const smaL = I.sma(rsiL, 14);
  const srC = I.stochRsi(closesClosed);
  const srL = I.stochRsi(closesLive);
  const wtC = I.waveTrend(b1.slice(0, i + 1), 10, 21, 4, 'first');
  const wt9 = I.waveTrend(b1.slice(0, i + 1), 9, 12, 4, 'first');

  const last5 = b1.slice(i - 4, i + 1);
  const bUp5 = Math.max(...last5.map((x) => (x.open - x.low) / x.low * 100));
  const bDn5 = Math.max(...last5.map((x) => (x.high - x.open) / x.open * 100));
  const cur = b1[i];
  const prev = b1[i - 1];
  const live = b1[i + 1];

  // Mum geometrisi (son kapanan mum + bir onceki)
  const bodyPct = (b) => ((b.close - b.open) / b.open * 100).toFixed(2);
  const rngPct = (b) => ((b.high - b.low) / b.low * 100).toFixed(2);
  const uWick = (b) => b.high > b.low ? ((b.high - Math.max(b.open, b.close)) / (b.high - b.low) * 100).toFixed(0) : '0';
  const lWick = (b) => b.high > b.low ? ((Math.min(b.open, b.close) - b.low) / (b.high - b.low) * 100).toFixed(0) : '0';

  // RSI son 5 kapanan mum
  const r5hist = [i - 4, i - 3, i - 2, i - 1, i].map((k) => Math.round(rsiC[k])).join(',');
  const s5hist = [i - 4, i - 3, i - 2, i - 1, i].map((k) => Math.round(smaC[k])).join(',');
  const wtX = I.crossAt(wtC.wt1, wtC.wt2, i);
  const wt9X = I.crossAt(wt9.wt1, wt9.wt2, i);

  // 5m mumlar
  const b5 = loadBars(ev.sym, '5m', ev.t);
  let m5txt = 'yok';
  if (b5 && b5.length > 60) {
    let j = -1;
    for (let k = b5.length - 1; k >= 0; k--) if (b5[k].closeTime < ev.t) { j = k; break; }
    if (j >= 30) {
      const c5 = [...b5.slice(0, j + 1).map((b) => b.close), ev.price];
      const sr5 = I.stochRsi(c5);
      const sma5 = I.sma(sr5.rsi, 14);
      const wt5 = I.waveTrend(b5.slice(0, j + 1), 10, 21, 4, 'first');
      const r5now = sr5.rsi.at(-1), r5prev = sr5.rsi.at(-2), s5now = sma5.at(-1);
      m5txt = `r5=${r5prev?.toFixed(1)}->${r5now?.toFixed(1)} sma5=${s5now?.toFixed(1)} k5=${sr5.k.at(-2)?.toFixed(0)}->${sr5.k.at(-1)?.toFixed(0)} d5=${sr5.d.at(-1)?.toFixed(0)} wt5=${wt5.wt1[j]?.toFixed(0)}/${wt5.wt2[j]?.toFixed(0)}`;
    }
  }

  console.log(`\n[${label}] ${ev.sym} ${ev.st} ${ev.dir === 1 ? 'UP' : 'DN'} @ ${ev.createdAt} (sec:${((ev.t % 60000) / 1000).toFixed(1)})`);
  console.log(`  Printed: boost=${ev.boost}% px=${ev.price} prev=${ev.prevPrice} | RSI=${JSON.stringify(ev.rsi)} SRSI=${JSON.stringify(ev.srsi)}`);
  console.log(`  1m bars: prev[body=${bodyPct(prev)}% rng=${rngPct(prev)}% uw=${uWick(prev)}% lw=${lWick(prev)}%] | closed[o=${cur.open} h=${cur.high} l=${cur.low} c=${cur.close} body=${bodyPct(cur)}% uw=${uWick(cur)}% lw=${lWick(cur)}%] | live[o=${live.open} h=${live.high} l=${live.low} c=${live.close}]`);
  console.log(`  1m ind : rsi5bars=[${r5hist}] sma5bars=[${s5hist}] -> liveRsi=${rsiL.at(-1)?.toFixed(1)} liveSma=${smaL.at(-1)?.toFixed(1)} | k/d closed=${srC.k.at(-1)?.toFixed(0)}/${srC.d.at(-1)?.toFixed(0)} live=${srL.k.at(-1)?.toFixed(0)}/${srL.d.at(-1)?.toFixed(0)}`);
  console.log(`  WT/Bst : wt10(x=${wtX})=${wtC.wt1[i]?.toFixed(1)}/${wtC.wt2[i]?.toFixed(1)} (prev ${wtC.wt1[i - 1]?.toFixed(1)}/${wtC.wt2[i - 1]?.toFixed(1)}) | wt9(x=${wt9X})=${wt9.wt1[i]?.toFixed(1)}/${wt9.wt2[i]?.toFixed(1)} | bUp5=${bUp5.toFixed(2)}% bDn5=${bDn5.toFixed(2)}%`);
  console.log(`  5m ind : ${m5txt}`);
  return true;
}

// 1) #R1 ornekleri
console.log('\n================ #R1 ORNEKLERI ================');
let n = 0;
for (const ev of pro.filter((e) => e.st === '#R1').reverse()) {
  if (inspectEvent(ev, 'R1')) if (++n >= 8) break;
}

// 2) #W1 Boost < 0.8% ornekleri!!
console.log('\n================ #W1 BOOST < 0.8% ORNEKLERI ================');
n = 0;
for (const ev of pro.filter((e) => e.st === '#W1' && e.boost < 0.8 && e.t >= Date.parse('2026-10-20')).reverse()) {
  if (inspectEvent(ev, 'W1-LOW-BOOST')) if (++n >= 8) break;
}

// 3) #S1 UP ve DN ornekleri
console.log('\n================ #S1 UP ORNEKLERI ================');
n = 0;
for (const ev of pro.filter((e) => e.st === '#S1' && e.dir === 1 && e.t >= Date.parse('2026-10-20')).reverse()) {
  if (inspectEvent(ev, 'S1-UP')) if (++n >= 8) break;
}
console.log('\n================ #S1 DN ORNEKLERI ================');
n = 0;
for (const ev of pro.filter((e) => e.st === '#S1' && e.dir === -1 && e.t >= Date.parse('2026-10-20')).reverse()) {
  if (inspectEvent(ev, 'S1-DN')) if (++n >= 8) break;
}
