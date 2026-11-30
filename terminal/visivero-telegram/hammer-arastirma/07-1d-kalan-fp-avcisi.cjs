'use strict';
// Adim 7: 1d-hammer-pro uzerinde #W1, #R1 ve #S1'deki kalan FP'lerin kesin kaynagini bulur:
// - Kesin esikler (wt1/wt2 53..60, rsi>=71, drop>=5, sma>=65)
// - Visivero'nun calismadigi / eksik arsivli gunler var mi?
// - Coin evreni farki (hisse/ETF/yeni coinler vs)
// - Durum/reset kurali (yon nobeti mi, wt 0 gecisi mi, N gun soguma mi?)
// - #S1 icin saatlik kapanis + 1h/4h/1d ek gostergeler (NW, BB, DEMA9, hacim, aralik, pivot, RSI)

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

const ref = loadRef('1d-hammer-pro');
const r1Map = new Map(), w1Map = new Map(), w1AnyMap = new Map(), s1Map = new Map();
const activeDays00 = new Set();
for (const r of ref) {
  const dayStart = Math.floor(r.t / 864e5) * 864e5;
  const h = r.createdAt.slice(11, 13);
  if (h === '00') activeDays00.add(new Date(dayStart - 864e5).toISOString().slice(0, 10));
  if (r.st === '#R1') r1Map.set(r.sym + '|' + (dayStart - 864e5), r);
  if (r.st === '#W1') {
    if (h === '00') w1Map.set(r.sym + '|' + (dayStart - 864e5), r);
    w1AnyMap.set(r.sym + '|' + (dayStart - 864e5), r);
  }
  if (r.st === '#S1') s1Map.set(r.sym + '|' + dayStart + '|' + r.dir, r);
}
console.log('1d-hammer-pro 00:00 aktif gun sayisi:', activeDays00.size, '/ 113 gun');

const syms = [...new Set([...filesByKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
const T0 = Date.parse('2026-07-09T00:00:00Z'), T1 = Date.parse('2026-10-30T00:00:00Z');

// ========== 1) #W1 KESIN ESIK + RESET + AKTIF GUN ANALIZI ==========
console.log('\n==================== 1D #W1 KESIN ESIK VE RESET ====================');
const w1Evs = [];
for (const sym of syms) {
  const bars = loadBars(sym, '1d');
  if (bars.length < 60) continue;
  const wt = I.waveTrend(bars, 10, 21, 4, 'first');
  const wtSma = I.waveTrend(bars, 10, 21, 4, 'sma');
  const cl = bars.map((b) => b.close);
  const rsi = I.rsi(cl, 14);
  for (let i = 40; i < bars.length; i++) {
    const b = bars[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const x = I.crossAt(wt.wt1, wt.wt2, i);
    const ref00 = w1Map.get(sym + '|' + b.openTime);
    if (!ref00 && x === 0) continue;
    const D = ref00 ? ref00.dir : x;
    const z1 = D === 1 ? -wt.wt1[i] : wt.wt1[i];
    const z2 = D === 1 ? -wt.wt2[i] : wt.wt2[i];
    const z1p = D === 1 ? -wt.wt1[i - 1] : wt.wt1[i - 1];
    const z2p = D === 1 ? -wt.wt2[i - 1] : wt.wt2[i - 1];
    if (!ref00 && z2 < 52) continue;

    // Onceki barlardan beri WT1 hic 0'i gecti mi veya son ayni yonlu cross'tan kac gun gecti?
    let crossedZeroSincePrevSame = true;
    let prevSameCrossDays = 999;
    let prevOppCrossDays = 999;
    for (let k = i - 1; k >= Math.max(40, i - 60); k--) {
      const xk = I.crossAt(wt.wt1, wt.wt2, k);
      if (xk !== 0) {
        const zk1 = xk === 1 ? -wt.wt1[k] : wt.wt1[k];
        const zk2 = xk === 1 ? -wt.wt2[k] : wt.wt2[k];
        if (zk1 >= 55 && zk2 >= 55) {
          if (xk === D && prevSameCrossDays === 999) {
            prevSameCrossDays = i - k;
            crossedZeroSincePrevSame = false;
            for (let m = k + 1; m < i; m++) if ((D === 1 && wt.wt1[m] > 0) || (D === -1 && wt.wt1[m] < 0)) { crossedZeroSincePrevSame = true; break; }
          } else if (xk === -D && prevOppCrossDays === 999) {
            prevOppCrossDays = i - k;
          }
        }
      }
    }
    // Onceki mumda WT1 ve WT2 >= 55 miydi, yoksa cross mumunda mi?
    const day = new Date(b.openTime).toISOString().slice(0, 10);
    w1Evs.push({
      sym, day, openTime: b.openTime, y: Boolean(ref00), D, x,
      xSma: I.crossAt(wtSma.wt1, wtSma.wt2, i),
      z1, z2, z1p, z2p, minZ: Math.min(z1, z2),
      rsi: D === 1 ? rsi[i] : 100 - rsi[i],
      activeDay: activeDays00.has(day),
      prevSameCrossDays, prevOppCrossDays, crossedZeroSincePrevSame,
      hadRecentSameBeforeOpp: prevSameCrossDays < prevOppCrossDays,
      qv: b.quoteVolume,
    });
  }
}

const w1PosN = w1Evs.filter((e) => e.y).length;
function scoreW1(name, fn) {
  let tp = 0, fp = 0;
  for (const e of w1Evs) if (fn(e)) { if (e.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, w1PosN);
  console.log(`  ${name.padEnd(56)} | TP=${String(tp).padStart(4)} FP=${String(fp).padStart(3)} FN=${String(w1PosN - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
}
for (const thr of [53, 54, 55, 55.5, 56, 57, 58, 60]) {
  scoreW1(`x==D & z1>=${thr} & z2>=${thr}`, (e) => e.x === e.D && e.z1 >= thr && e.z2 >= thr);
}
scoreW1('x==D & z1>=55 & z2>=55 & activeDay', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.activeDay);
scoreW1('x==D & z1>=55 & z2>=55 & crossedZeroSincePrevSame', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.crossedZeroSincePrevSame);
scoreW1('x==D & z1>=55 & z2>=55 & prevSameCrossDays>=5', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.prevSameCrossDays >= 5);
scoreW1('x==D & z1>=55 & z2>=55 & prevSameCrossDays>=10', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.prevSameCrossDays >= 10);
scoreW1('x==D & z1>=55 & z2>=55 & !hadRecentSameBeforeOpp', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && !e.hadRecentSameBeforeOpp);
scoreW1('x==D & z1>=55 & z2>=55 & z1p>=55 & z2p>=55', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.z1p >= 55 && e.z2p >= 55);
scoreW1('x==D & z1>=55 & z2>=55 & z1p>=56 & z2p>=56', (e) => e.x === e.D && e.z1 >= 55 && e.z2 >= 55 && e.z1p >= 56 && e.z2p >= 56);

// z1>=55 & z2>=55 & activeDay altindaki FP'lerin gun dagilimi!
const w1RemFp = w1Evs.filter((e) => !e.y && e.x === e.D && e.z1 >= 55 && e.z2 >= 55);
const fpDayCnt = {};
for (const e of w1RemFp) fpDayCnt[e.day] = (fpDayCnt[e.day] || 0) + 1;
console.log('  W1 FP en yogun 12 gun:', Object.entries(fpDayCnt).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([d, c]) => `${d}:${c}(act=${activeDays00.has(d) ? 1 : 0})`).join(' '));
console.log('  W1 FP (activeDay=true) sayisi:', w1RemFp.filter((e) => e.activeDay).length, '| activeDay=false:', w1RemFp.filter((e) => !e.activeDay).length);
console.log('  W1 FP (z1>=55 & z2>=55 & activeDay) 15 ornek:');
for (const e of w1RemFp.filter((x) => x.activeDay).slice(0, 15)) {
  console.log(`    ${e.sym.padEnd(14)} ${e.day} D=${e.D} | z1=${e.z1.toFixed(1)} z2=${e.z2.toFixed(1)} prevSame=${e.prevSameCrossDays}d zeroX=${e.crossedZeroSincePrevSame} rsi=${e.rsi.toFixed(1)} qv=${(e.qv / 1e6).toFixed(1)}M`);
}

// ========== 2) #R1 KESIN ESIK (RSI>=71 + activeDay + 1m TEST) ==========
console.log('\n==================== 1D #R1 KESIN ESIK ====================');
const r1Evs = [];
for (const sym of syms) {
  const bars = loadBars(sym, '1d');
  if (bars.length < 30) continue;
  const cl = bars.map((b) => b.close);
  const rsi = I.rsi(cl, 14);
  const sma14 = I.sma(rsi, 14);
  for (let i = 20; i < bars.length; i++) {
    const b = bars[i];
    if (b.openTime < T0 || b.openTime >= T1) continue;
    const y = r1Map.has(sym + '|' + b.openTime);
    const drop = rsi[i - 1] - rsi[i];
    if (!y && !(rsi[i] >= 70 && drop >= 4.5)) continue;
    const day = new Date(b.openTime).toISOString().slice(0, 10);
    r1Evs.push({ sym, day, y, rsi: rsi[i], rsiP: rsi[i - 1], drop, sma: sma14[i], smaP: sma14[i - 1], activeDay: activeDays00.has(day) });
  }
}
const r1PosN = r1Evs.filter((e) => e.y).length;
function scoreR1(name, fn) {
  let tp = 0, fp = 0;
  for (const e of r1Evs) if (fn(e)) { if (e.y) tp++; else fp++; }
  const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, r1PosN);
  console.log(`  ${name.padEnd(56)} | TP=${String(tp).padStart(3)} FP=${String(fp).padStart(3)} FN=${String(r1PosN - tp).padStart(3)} | P=${(p * 100).toFixed(1)}% R=${(r * 100).toFixed(1)}% F1=${(200 * p * r / Math.max(1e-9, p + r)).toFixed(1)}%`);
}
for (const rThr of [70.5, 71.0, 71.2, 71.5]) {
  for (const sThr of [60, 62, 65, 66]) {
    scoreR1(`rsi>=${rThr} & drop>=5 & sma>=${sThr}`, (e) => e.rsi >= rThr && e.drop >= 5 && e.sma >= sThr);
  }
}
scoreR1('rsi>=71 & drop>=5 & sma>=65 & activeDay', (e) => e.rsi >= 71 && e.drop >= 5 && e.sma >= 65 && e.activeDay);
console.log('  R1 kalan FP (rsi>=71 & drop>=5 & sma>=65 & activeDay):');
for (const e of r1Evs.filter((x) => !x.y && x.rsi >= 71 && x.drop >= 5 && x.sma >= 65 && x.activeDay)) {
  console.log(`    FP ${e.sym.padEnd(14)} ${e.day} | rsi=${e.rsiP.toFixed(2)}->${e.rsi.toFixed(2)} (drop=${e.drop.toFixed(2)}) sma=${e.sma.toFixed(2)}`);
}

// ========== 3) 1D #S1 SAATLIK KAPANISLARDA KESIN TEST ==========
console.log('\n==================== 1D #S1 SAATLIK KAPANISLARDA TEST ====================');
let s1TP = 0, s1FP = 0, s1FN = 0;
const s1FpSamples = [], s1TpSamples = [];
for (const sym of syms) {
  const b1d = loadBars(sym, '1d');
  const b1h = loadBars(sym, '1h');
  if (b1d.length < 40 || b1h.length < 100) continue;
  const cl1d = b1d.map((b) => b.close);
  const rsi1d = I.rsi(cl1d, 14);
  const sma1d = I.sma(rsi1d, 14);
  const hByDay = new Map();
  for (const h of b1h) {
    const d = Math.floor(h.openTime / 864e5) * 864e5;
    if (!hByDay.has(d)) hByDay.set(d, []);
    hByDay.get(d).push(h);
  }
  for (let i = 28; i < b1d.length; i++) {
    const dayMs = b1d[i].openTime;
    if (dayMs < T0 || dayMs >= T1) continue;
    const hours = hByDay.get(dayMs);
    if (!hours || hours.length < 20) continue;
    for (const D of [1, -1]) {
      const refEv = s1Map.get(`${sym}|${dayMs}|${D}`);
      const prevR = rsi1d[i - 1], prevS = sma1d[i - 1];
      if (!Number.isFinite(prevR) || !Number.isFinite(prevS)) continue;
      // Saatlik kapanislarda RSI(1d) ilk kez SMA(1d)'yi kesiyor ve keserken RSI <30 / >70 mi?
      let hit = null;
      if (D * (prevR - prevS) < 0) {
        const base13 = rsi1d.slice(i - 13, i);
        const sum13 = base13.reduce((a, v) => a + v, 0);
        for (const h of hours) {
          const clLive = [...cl1d.slice(0, i), h.close];
          const r = I.rsi(clLive, 14).at(-1);
          const s = (sum13 + r) / 14;
          const extR = D === 1 ? r : 100 - r;
          if (D * (r - s) >= 0 && extR <= 29.5) {
            hit = { h, r, s, extR, extS: D === 1 ? s : 100 - s, extPrevR: D === 1 ? prevR : 100 - prevR };
            break;
          }
        }
      }
      if (hit && refEv) { s1TP++; s1TpSamples.push({ sym, day: new Date(dayMs).toISOString().slice(0, 10), D, ...hit, refT: refEv.createdAt }); }
      else if (hit && !refEv) { s1FP++; s1FpSamples.push({ sym, day: new Date(dayMs).toISOString().slice(0, 10), D, ...hit, activeDay: activeDays00.has(new Date(dayMs).toISOString().slice(0, 10)) }); }
      else if (!hit && refEv) s1FN++;
    }
  }
}
const pS = s1TP / Math.max(1, s1TP + s1FP), rS = s1TP / Math.max(1, s1TP + s1FN);
console.log(`1D #S1 saatlik kapanis (RSI cross SMA & extR<=29.5): TP=${s1TP} FP=${s1FP} FN=${s1FN} | P=${(pS * 100).toFixed(1)}% R=${(rS * 100).toFixed(1)}% F1=${(200 * pS * rS / Math.max(1e-9, pS + rS)).toFixed(1)}%`);
console.log('  FP ornekleri (ilk 15):');
for (const x of s1FpSamples.slice(0, 15)) {
  console.log(`    FP ${x.sym.padEnd(14)} ${x.day} D=${x.D} | extPrevR=${x.extPrevR.toFixed(1)} -> r=${x.r.toFixed(1)} s=${x.s.toFixed(1)} (extR=${x.extR.toFixed(1)}) actDay=${x.activeDay}`);
}
