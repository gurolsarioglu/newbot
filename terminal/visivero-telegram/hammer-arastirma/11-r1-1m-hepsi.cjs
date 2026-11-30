'use strict';
// Adim 11: hammer-pro.jsonl icindeki 114 #R1 mesajindan cache'te 1m mumu olanlarin TAMAMINI inceler.

const fs = require('node:fs');
const path = require('node:path');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const I = require(path.join(PARITY, 'lib', 'ind.cjs'));

const files1m = new Map();
for (const f of fs.readdirSync(CACHE)) {
  const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
  if (!m) continue;
  if (!files1m.has(m[1])) files1m.set(m[1], []);
  files1m.get(m[1]).push(f);
}
const toBar = (k) => ({ openTime: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5], closeTime: k[6], quoteVolume: +k[7] });
const memo = new Map();
function load1m(sym) {
  if (memo.has(sym)) return memo.get(sym);
  const map = new Map();
  for (const f of files1m.get(sym) || []) {
    try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], toBar(r)); } catch { }
  }
  const out = [...map.values()].sort((a, b) => a.openTime - b.openTime);
  memo.set(sym, out);
  return out;
}

const r1s = [];
const seen = new Set();
for (const line of fs.readFileSync(path.join(REF, 'hammer-pro.jsonl'), 'utf8').split('\n')) {
  if (!line) continue;
  const raw = JSON.parse(line);
  if (seen.has(raw.id)) continue;
  seen.add(raw.id);
  const txt = raw.message.replace(/<[^>]*>/g, '');
  if (!txt.includes('Strategy: #R1')) continue;
  const boost = Number((txt.match(/Boost Value:\s*\+?(-?[\d.]+)%/) || [])[1]);
  const rsi = {}; const rl = txt.match(/^RSI:(.*)$/m); if (rl) for (const [, tf, v] of rl[1].matchAll(/(\d+[mhd])\.(\d+)/g)) rsi[tf] = +v;
  r1s.push({ sym: raw.symbol, t: Date.parse(raw.createdAt), createdAt: raw.createdAt, boost, rsi });
}

let found = 0;
console.log(`Toplam 1m #R1: ${r1s.length}\n`);
for (const ev of r1s) {
  const b1 = load1m(ev.sym);
  if (b1.length < 60) continue;
  let i = -1;
  for (let k = b1.length - 1; k >= 0; k--) if (b1[k].closeTime < ev.t) { i = k; break; }
  if (i < 30 || ev.t - b1[i].closeTime > 120e3) continue;
  found++;
  const cl = b1.slice(0, i + 1).map((b) => b.close);
  const rsi = I.rsi(cl, 14);
  const sma = I.sma(rsi, 14);
  const ema20 = I.ema(cl, 20, 'first');
  const ema50 = I.ema(cl, 50, 'first');
  const drop = rsi[i - 1] - rsi[i];
  const chg15 = i >= 15 ? (b1[i].close / b1[i - 15].close - 1) * 100 : NaN;
  const chg60 = i >= 60 ? (b1[i].close / b1[i - 60].close - 1) * 100 : NaN;
  const dist20 = (b1[i].close / ema20[i] - 1) * 100;
  const dist50 = (b1[i].close / ema50[i] - 1) * 100;
  const bDn5 = Math.max(...b1.slice(i - 4, i + 1).map((x) => (x.high - x.open) / x.open * 100));
  const body = (b1[i].close - b1[i].open) / b1[i].open * 100;
  const prevBody = (b1[i - 1].close - b1[i - 1].open) / b1[i - 1].open * 100;
  console.log(`${ev.sym.padEnd(14)} ${ev.createdAt.slice(5, 19)} | rsi=${rsi[i - 1]?.toFixed(1)}->${rsi[i]?.toFixed(1)} (drop=${drop?.toFixed(1)}) sma=${sma[i]?.toFixed(1)} | refRSI=${JSON.stringify(ev.rsi)} | boost=${ev.boost}% bDn5=${bDn5.toFixed(1)}% | body=${body.toFixed(2)}% prevB=${prevBody.toFixed(2)}% | d20=+${dist20.toFixed(1)}% d50=+${dist50.toFixed(1)}% c15=+${chg15.toFixed(1)}%`);
}
console.log(`\n1m cache'te bulunan #R1 sayisi: ${found}/${r1s.length}`);
