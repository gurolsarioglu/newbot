'use strict';
// Bagimsiz saf indikator ve deterministik fiyat formatlama kutuphanesi (visivero-telegram).
// TradingView / Pine semantigi ile uyumlu: Wilder RMA tabanli RSI, 'first' tohumlu EMA WaveTrend.

const isNum = Number.isFinite;

function sma(src, n) {
  const out = new Array(src.length).fill(NaN);
  let sum = 0;
  let cnt = 0;
  const q = [];
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    q.push(v);
    if (isNum(v)) { sum += v; cnt++; }
    if (q.length > n) {
      const o = q.shift();
      if (isNum(o)) { sum -= o; cnt--; }
    }
    if (q.length === n && cnt === n) out[i] = sum / n;
  }
  return out;
}

function ema(src, n, seed = 'first') {
  const out = new Array(src.length).fill(NaN);
  const a = 2 / (n + 1);
  let prev = NaN;
  const buf = [];
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (!isNum(v)) {
      if (isNum(prev)) out[i] = prev;
      continue;
    }
    if (!isNum(prev)) {
      if (seed === 'first') {
        prev = v;
        out[i] = prev;
        continue;
      }
      buf.push(v);
      if (buf.length === n) {
        prev = buf.reduce((s, x) => s + x, 0) / n;
        out[i] = prev;
      }
      continue;
    }
    prev = a * v + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

function rsiState(closes, n = 14) {
  const st = new Array(closes.length).fill(null);
  const rsi = new Array(closes.length).fill(NaN);
  let g = 0;
  let l = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const up = Math.max(d, 0);
    const dn = Math.max(-d, 0);
    if (i < n) {
      g += up;
      l += dn;
      continue;
    }
    if (i === n) {
      g = (g + up) / n;
      l = (l + dn) / n;
    } else {
      g = (g * (n - 1) + up) / n;
      l = (l * (n - 1) + dn) / n;
    }
    st[i] = { g, l };
    rsi[i] = l === 0 ? (g === 0 ? 50 : 100) : g === 0 ? 0 : 100 - 100 / (1 + g / l);
  }
  return { st, rsi };
}

function liveRsi1(prevState, prevClose, price, n = 14) {
  if (!prevState || !isNum(prevClose) || !isNum(price)) return NaN;
  const d = price - prevClose;
  const g = (prevState.g * (n - 1) + Math.max(d, 0)) / n;
  const l = (prevState.l * (n - 1) + Math.max(-d, 0)) / n;
  return l === 0 ? (g === 0 ? 50 : 100) : g === 0 ? 0 : 100 - 100 / (1 + g / l);
}

function rollMin(src, n) {
  return src.map((_, i) => {
    if (i < n - 1) return NaN;
    let m = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isNum(src[j])) return NaN;
      if (src[j] < m) m = src[j];
    }
    return m;
  });
}

function rollMax(src, n) {
  return src.map((_, i) => {
    if (i < n - 1) return NaN;
    let m = -Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      if (!isNum(src[j])) return NaN;
      if (src[j] > m) m = src[j];
    }
    return m;
  });
}

function stochRsi(closes, lenRsi = 14, lenStoch = 14, smoothK = 3, smoothD = 3) {
  const { rsi } = rsiState(closes, lenRsi);
  const lo = rollMin(rsi, lenStoch);
  const hi = rollMax(rsi, lenStoch);
  const raw = rsi.map((v, i) => (
    isNum(lo[i]) && isNum(hi[i])
      ? (hi[i] - lo[i] === 0 ? 0 : (100 * (v - lo[i])) / (hi[i] - lo[i]))
      : NaN
  ));
  const k = sma(raw, smoothK);
  const d = sma(k, smoothD);
  return { rsi, k, d, raw };
}

function waveTrend(bars, n1 = 10, n2 = 21, sig = 4, emaSeed = 'first') {
  const ap = bars.map((b) => (b.high + b.low + b.close) / 3);
  const esa = ema(ap, n1, emaSeed);
  const d = ema(ap.map((v, i) => Math.abs(v - esa[i])), n1, emaSeed);
  const ci = ap.map((v, i) => (isNum(d[i]) && d[i] !== 0 ? (v - esa[i]) / (0.015 * d[i]) : NaN));
  const wt1 = ema(ci, n2, emaSeed);
  const wt2 = sma(wt1, sig);
  return { wt1, wt2 };
}

function crossAt(a, b, i) {
  if (i < 1 || !isNum(a[i]) || !isNum(b[i]) || !isNum(a[i - 1]) || !isNum(b[i - 1])) return 0;
  if (a[i - 1] <= b[i - 1] && a[i] > b[i]) return 1;
  if (a[i - 1] >= b[i - 1] && a[i] < b[i]) return -1;
  return 0;
}

function fibPivots(prevBar) {
  const { high: H, low: L, close: C } = prevBar;
  const P = (H + L + C) / 3;
  const r = H - L;
  return {
    P,
    R1: P + 0.382 * r,
    S1: P - 0.382 * r,
    R2: P + 0.618 * r,
    S2: P - 0.618 * r,
    R3: P + r,
    S3: P - r,
  };
}

function nearestFibPivotDistPct(prevWeekBar, price) {
  if (!prevWeekBar || !isNum(price) || price <= 0) return NaN;
  const piv = fibPivots(prevWeekBar);
  let best = Infinity;
  for (const v of Object.values(piv)) {
    const dist = (Math.abs(price - v) / price) * 100;
    if (dist < best) best = dist;
  }
  return best;
}

// Mikro kripto fiyatlarinda basamak kirpmadan / yapay yuvarlamadan metin koruma.
// Ham borsa stringi (or. "0.004890") verilirse birebir korunur; sayi verilirse bilimsel gosterim acilir.
function fiyatMetni(deger, hamMetin) {
  if (typeof hamMetin === 'string' && hamMetin.trim() !== '') {
    return hamMetin.trim();
  }
  if (typeof deger === 'string' && deger.trim() !== '') {
    return deger.trim();
  }
  if (!isNum(deger)) return '-';
  const s = String(deger);
  if (!/[eE]/.test(s)) return s;
  const sign = deger < 0 ? '-' : '';
  const [mantissa, expStr] = Math.abs(deger).toExponential().split('e');
  const exp = Number(expStr);
  const digits = mantissa.replace('.', '');
  if (exp < 0) {
    return `${sign}0.${'0'.repeat(Math.abs(exp) - 1)}${digits}`;
  }
  const fracLen = (mantissa.split('.')[1] || '').length;
  return `${sign}${digits}${'0'.repeat(Math.max(0, exp - fracLen))}`;
}

module.exports = {
  isNum,
  sma,
  ema,
  rsiState,
  liveRsi1,
  rollMin,
  rollMax,
  stochRsi,
  waveTrend,
  crossAt,
  fibPivots,
  nearestFibPivotDistPct,
  fiyatMetni,
};
