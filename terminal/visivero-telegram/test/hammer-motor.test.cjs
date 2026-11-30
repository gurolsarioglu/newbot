'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const I = require('../lib/ind.cjs');
const H = require('../lib/hammer-motor.cjs');

const PARITY = path.resolve(__dirname, '..', '..', 'parity');
const CACHE = path.join(PARITY, 'data', 'cache');
const REF = path.join(PARITY, 'data', 'ref');
const HAS_ARCHIVE = fs.existsSync(CACHE) && fs.existsSync(path.join(REF, '1d-hammer-pro.jsonl'));

test('fiyatMetni mikro kripto fiyatlarinda sifirlari kirpmaz ve bilimsel gosterimi acar', () => {
  assert.equal(I.fiyatMetni(0.00489, '0.004890'), '0.004890');
  assert.equal(I.fiyatMetni(0.0000185, '0.00001850'), '0.00001850');
  assert.equal(I.fiyatMetni(0.1789, '0.17890'), '0.17890');
  assert.equal(I.fiyatMetni(1e-7), '0.0000001');
  assert.equal(I.fiyatMetni(0.00000489), '0.00000489');

  const bar = H.klineToBar([1700000000000, '0.004890', '0.004950', '0.004810', '0.004890', '1000', 1700000059999, '4.89']);
  assert.equal(bar.rawClose, '0.004890');
  assert.equal(I.fiyatMetni(bar.close, bar.rawClose), '0.004890');
});

test('turetilenBotlar ve formatHammerMesaji hammer / hammer-pro-plus kurallarini birebir uygular', () => {
  // Boost >= 2.0% + #W1 -> hammer-pro + hammer-pro-plus (hammer degil)
  const tW1 = H.turetilenBotlar('#W1', -1, 2.42, 85, 89, 58, 80, 100, 38);
  assert.deepEqual(tW1.botlar, ['hammer-pro', 'hammer-pro-plus']);
  assert.equal(tW1.yildiz, true);

  // Boost < 2.0% ama 6-yonlu asiri + #S1 -> hammer-pro + hammer-pro-plus + hammer
  const t6 = H.turetilenBotlar('#S1', 1, 1.35, 21, 22, 26, 8, 9, 10);
  assert.deepEqual(t6.botlar, ['hammer-pro', 'hammer-pro-plus', 'hammer']);
  assert.equal(t6.yildiz, false);
  assert.equal(t6.altili, true);

  // Boost < 2.0% + #R1 -> hammer-pro + hammer
  const tR1 = H.turetilenBotlar('#R1', -1, 1.15, 78, 80, 65, 40, 88, 50);
  assert.deepEqual(tR1.botlar, ['hammer-pro', 'hammer']);

  // Formatlama: mikro fiyat korunur, duz hammer'da Strategy/WT/Pivot yoktur
  const msgPro = H.formatHammerMesaji({
    bot: 'hammer-pro',
    symbol: '1000PEPEUSDT',
    timeframe: '1m',
    strateji: '#W1',
    yon: 1,
    fiyatMetni: '0.004890',
    oncekiFiyatMetni: '0.004950',
    boost: 2.15,
    yildiz: true,
    metrikler: { rsi1m: 22, rsi5m: 28, rsi1h: 45, srsi1m: 5, srsi5m: 9, srsi1h: 35, pivD: 0.72 },
  }, 'hammer-pro');
  assert.match(msgPro, /🟢 #1000PEPEUSDT ⭐️/);
  assert.match(msgPro, /Strategy: #W1/);
  assert.match(msgPro, /Current Price: 0\.004890/);
  assert.match(msgPro, /Previous Price: 0\.004950/);
  assert.match(msgPro, /WT: 1m🟢/);
  assert.match(msgPro, /Pivot: %0\.72 ⚠️/);

  const msgPlain = H.formatHammerMesaji({
    bot: 'hammer-pro',
    symbol: 'DOGEUSDT',
    timeframe: '1m',
    strateji: '#R1',
    yon: -1,
    fiyatMetni: '0.17890',
    oncekiFiyatMetni: '0.18120',
    boost: 1.5,
    yildiz: false,
    metrikler: { rsi1m: 78, rsi5m: 82, rsi1h: 74, srsi1m: 42, srsi5m: 92, srsi1h: 55, pivD: 0.45 },
  }, 'hammer');
  assert.ok(!msgPlain.includes('Strategy:'));
  assert.ok(!msgPlain.includes('Pivot:'));
  assert.match(msgPlain, /Current Price: 0\.17890/);
});

test('1d-hammer-pro motoru 4 aylik gercek arsivde hedef F1 esiklerini gecer', { skip: !HAS_ARCHIVE }, () => {
  const byKey = new Map();
  for (const f of fs.readdirSync(CACHE)) {
    const m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1h|1d)_(\d+)_(\d+)\.json$/);
    if (!m) continue;
    const k = `${m[1]}|${m[2]}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(f);
  }
  const loadTf = (sym, tf) => {
    const map = new Map();
    for (const f of byKey.get(`${sym}|${tf}`) || []) {
      try {
        for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], r);
      } catch { /* bozuk dosya yoksay */ }
    }
    return [...map.values()].sort((a, b) => a[0] - b[0]);
  };

  const w1Map = new Map();
  const r1Map = new Map();
  const s1Map = new Map();
  const seen = new Set();
  for (const line of fs.readFileSync(path.join(REF, '1d-hammer-pro.jsonl'), 'utf8').split('\n')) {
    if (!line) continue;
    const raw = JSON.parse(line);
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const txt = raw.message.replace(/<[^>]*>/g, '');
    const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1];
    const dir = txt.startsWith('🟢') ? 1 : -1;
    const t = Date.parse(raw.createdAt);
    const dayStart = Math.floor(t / 864e5) * 864e5;
    if (st === '#W1' && raw.createdAt.slice(11, 13) === '00') w1Map.set(`${raw.symbol}|${dayStart - 864e5}|${dir}`, true);
    if (st === '#R1') r1Map.set(`${raw.symbol}|${dayStart - 864e5}`, true);
    if (st === '#S1') s1Map.set(`${raw.symbol}|${dayStart}|${dir}`, true);
  }

  const syms = [...new Set([...byKey.keys()].filter((k) => k.endsWith('|1d')).map((k) => k.split('|')[0]))];
  const T0 = Date.parse('2026-07-09T00:00:00Z');
  const T1 = Date.parse('2026-10-30T00:00:00Z');

  const stat = { '#W1': { tp: 0, fp: 0, tot: 0 }, '#R1': { tp: 0, fp: 0, tot: 0 }, '#S1': { tp: 0, fp: 0, tot: 0 } };

  for (const sym of syms) {
    const b1d = loadTf(sym, '1d');
    if (b1d.length < 60) continue;
    const b1h = loadTf(sym, '1h');
    const hDays = new Set();
    const hCnt = new Map();
    for (const h of b1h) {
      const d = Math.floor(h[0] / 864e5) * 864e5;
      hCnt.set(d, (hCnt.get(d) || 0) + 1);
    }
    for (const [d, c] of hCnt) if (c >= 20) hDays.add(d);

    for (let i = 40; i < b1d.length; i++) {
      const d = b1d[i][0];
      if (d < T0 || d >= T1) continue;
      if (w1Map.has(`${sym}|${d}|1`)) stat['#W1'].tot++;
      if (w1Map.has(`${sym}|${d}|-1`)) stat['#W1'].tot++;
      if (r1Map.has(`${sym}|${d}`)) stat['#R1'].tot++;
      if (hDays.has(d)) {
        if (s1Map.has(`${sym}|${d}|1`)) stat['#S1'].tot++;
        if (s1Map.has(`${sym}|${d}|-1`)) stat['#S1'].tot++;
      }
    }

    const { sinyaller } = H.tara1d(sym, b1d, b1h, { fromTime: T0, toTime: T1 });
    for (const s of sinyaller) {
      if (s.strateji === '#W1') {
        if (w1Map.has(`${sym}|${s.barOpenTime}|${s.yon}`)) stat['#W1'].tp++; else stat['#W1'].fp++;
      } else if (s.strateji === '#R1') {
        if (r1Map.has(`${sym}|${s.barOpenTime}`)) stat['#R1'].tp++; else stat['#R1'].fp++;
      } else if (s.strateji === '#S1' && hDays.has(s.barOpenTime)) {
        if (s1Map.has(`${sym}|${s.barOpenTime}|${s.yon}`)) stat['#S1'].tp++; else stat['#S1'].fp++;
      }
    }
  }

  const f1 = (x) => {
    const p = x.tp / Math.max(1, x.tp + x.fp);
    const r = x.tp / Math.max(1, x.tot);
    return { p, r, f1: (2 * p * r) / Math.max(1e-9, p + r) };
  };
  const mW1 = f1(stat['#W1']);
  const mR1 = f1(stat['#R1']);
  const mS1 = f1(stat['#S1']);

  assert.ok(mW1.f1 >= 0.89, `1d #W1 F1 beklenenden dusuk: ${(mW1.f1 * 100).toFixed(1)}%`);
  assert.ok(mR1.f1 >= 0.92, `1d #R1 F1 beklenenden dusuk: ${(mR1.f1 * 100).toFixed(1)}%`);
  assert.ok(mS1.f1 >= 0.74, `1d #S1 F1 beklenenden dusuk: ${(mS1.f1 * 100).toFixed(1)}%`);
});

test('1m hammer-pro motoru HOLD penceresinde (20-21.10) #W1 ve 4s sogumali #R1 hedeflerini saglar', { skip: !HAS_ARCHIVE }, () => {
  const kr1m = new Map();
  const byKey = new Map();
  for (const f of fs.readdirSync(CACHE)) {
    let m = f.match(/^kr_([A-Z0-9]+)_1m_(\d+)_(\d+)\.json$/);
    if (m) {
      if (!kr1m.has(m[1])) kr1m.set(m[1], []);
      kr1m.get(m[1]).push({ f, s: +m[2], e: +m[3] });
      continue;
    }
    m = f.match(/^(?:kr|k)_([A-Z0-9]+)_(1h|1w)_(\d+)_(\d+)\.json$/);
    if (m) {
      const k = `${m[1]}|${m[2]}`;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(f);
    }
  }
  const loadTf = (sym, tf) => {
    const map = new Map();
    for (const f of byKey.get(`${sym}|${tf}`) || []) {
      try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8'))) map.set(r[0], r); } catch { /* */ }
    }
    return [...map.values()].sort((a, b) => a[0] - b[0]);
  };
  const load1m = (sym, from, to) => {
    const map = new Map();
    for (const it of kr1m.get(sym) || []) {
      if (it.e < from || it.s > to) continue;
      try { for (const r of JSON.parse(fs.readFileSync(path.join(CACHE, it.f), 'utf8'))) map.set(r[0], r); } catch { /* */ }
    }
    return [...map.values()].sort((a, b) => a[0] - b[0]);
  };

  const from = Date.parse('2026-10-20T16:00:00Z');
  const to = Date.parse('2026-10-21T16:00:00Z');
  const seedW1 = new Map();
  const seedR1 = new Map();
  const refW1 = [];
  const refR1 = [];
  const seen = new Set();
  for (const line of fs.readFileSync(path.join(REF, 'hammer-pro.jsonl'), 'utf8').split('\n')) {
    if (!line) continue;
    const raw = JSON.parse(line);
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    const txt = raw.message.replace(/<[^>]*>/g, '');
    const st = (txt.match(/Strategy:\s*(\S+)/) || [])[1];
    const dir = txt.startsWith('🟢') ? 1 : -1;
    const t = Date.parse(raw.createdAt);
    if (t < from) {
      if (st === '#W1') {
        const prev = seedW1.get(raw.symbol);
        if (!prev || t > prev.t) seedW1.set(raw.symbol, { D: dir, t });
      }
      if (st === '#R1') {
        const prev = seedR1.get(raw.symbol);
        if (!prev || t > prev) seedR1.set(raw.symbol, t);
      }
    } else if (t <= to) {
      if (st === '#W1') refW1.push({ id: raw.id, sym: raw.symbol, t, dir });
      if (st === '#R1') refR1.push({ id: raw.id, sym: raw.symbol, t, dir });
    }
  }

  const usedW1 = new Set();
  const usedR1 = new Set();
  const activeSyms = new Set();
  let w1Tp = 0, w1Fp = 0, r1Tp = 0, r1Fp = 0;

  for (const sym of kr1m.keys()) {
    const b1 = load1m(sym, from - 6 * 3600e3, to + 2 * 3600e3);
    if (b1.length < 300 || b1[0][0] > from - 60 * 60e3 || b1[b1.length - 1][6] < to - 60e3) continue;
    activeSyms.add(sym);
    const { sinyaller } = H.tara1m(sym, b1, loadTf(sym, '1h'), loadTf(sym, '1w'), {
      fromTime: from,
      toTime: to,
      s1Etkin: false,
      baslangicDurum: {
        curW1: seedW1.get(sym) || null,
        lastR1At: seedR1.get(sym) ?? -1e15,
      },
    });
    for (const s of sinyaller) {
      if (s.strateji === '#W1') {
        const m = refW1.find((r) => !usedW1.has(r.id) && r.sym === sym && r.dir === s.yon && Math.abs(r.t - s.zaman) <= 180e3);
        if (m) { usedW1.add(m.id); w1Tp++; } else w1Fp++;
      } else if (s.strateji === '#R1') {
        const m = refR1.find((r) => !usedR1.has(r.id) && r.sym === sym && Math.abs(r.t - s.zaman) <= 300e3);
        if (m) { usedR1.add(m.id); r1Tp++; } else r1Fp++;
      }
    }
  }

  const w1Tot = refW1.filter((r) => activeSyms.has(r.sym)).length;
  const r1Tot = refR1.filter((r) => activeSyms.has(r.sym)).length;
  const w1P = w1Tp / Math.max(1, w1Tp + w1Fp);
  const w1R = w1Tp / Math.max(1, w1Tot);
  const w1F1 = (2 * w1P * w1R) / Math.max(1e-9, w1P + w1R);
  const r1P = r1Tp / Math.max(1, r1Tp + r1Fp);

  assert.ok(w1P >= 0.62, `HOLD 1m #W1 P dusuk: ${(w1P * 100).toFixed(1)}%`);
  assert.ok(w1R >= 0.72, `HOLD 1m #W1 R dusuk: ${(w1R * 100).toFixed(1)}%`);
  assert.ok(w1F1 >= 0.67, `HOLD 1m #W1 F1 dusuk: ${(w1F1 * 100).toFixed(1)}%`);
  assert.equal(r1Tp, r1Tot, `HOLD 1m #R1 tum gercek olaylari yakalamali (${r1Tp}/${r1Tot})`);
  assert.ok(r1P >= 0.35, `4s soguma ile HOLD 1m #R1 P >= %35 olmali (olculen: ${(r1P * 100).toFixed(1)}%, TP=${r1Tp} FP=${r1Fp})`);
});
