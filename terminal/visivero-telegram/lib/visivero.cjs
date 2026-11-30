'use strict';
// Visivero herkese acik bot-messages API istemcisi.
// Her bot sureci kendi istemci ornegini olusturur; ortak durum veya kilit paylasilmaz.

const DEFAULT_BASE_URL = 'https://terminal.visivero.com/api/bot-messages';

function createVisiveroClient(options = {}) {
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL;
  const fetchFn = options.fetch || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs || 15000);
  const exchange = options.exchange || 'binance';
  const marketType = options.marketType || 'FUTURES';

  let blockedUntil = 0;

  async function fetchMessages(botId, { limit = 50, before, symbol } = {}) {
    const now = Date.now();
    if (now < blockedUntil) {
      const waitSec = Math.ceil((blockedUntil - now) / 1000);
      const err = new Error(`Visivero hiz siniri nedeniyle ${waitSec} sn bekleniyor`);
      err.code = 'RATE_LIMITED';
      err.retryAfterSec = waitSec;
      throw err;
    }

    const params = new URLSearchParams({
      bot_id: botId,
      limit: String(limit),
      exchange,
      market_type: marketType,
    });
    if (before) params.set('before', before);
    if (symbol) params.set('symbol', symbol);

    const url = `${baseUrl}?${params.toString()}`;
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 429) {
      const ra = Number(res.headers?.get?.('retry-after'));
      const waitSec = Number.isFinite(ra) && ra > 0 ? ra : 30;
      blockedUntil = Date.now() + waitSec * 1000;
      const err = new Error(`Visivero HTTP 429 (retry-after: ${waitSec} sn)`);
      err.status = 429;
      err.retryAfterSec = waitSec;
      throw err;
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Visivero HTTP ${res.status}${text ? ': ' + text.slice(0, 160) : ''}`);
      err.status = res.status;
      throw err;
    }

    const json = await res.json();
    const rawList = Array.isArray(json?.messages) ? json.messages : [];

    // Kronolojik (eskiden yeniye) sirala; API siralama degisikligine karsi deterministik kalir.
    const messages = rawList
      .filter((m) => m && typeof m.id === 'string' && typeof m.message === 'string')
      .map((m) => ({
        id: m.id,
        botId: m.botId || botId,
        symbol: String(m.symbol || '').toUpperCase().trim(),
        exchange: m.exchange || exchange,
        marketType: m.marketType || marketType,
        message: m.message,
        createdAt: m.createdAt || null,
        createdMs: Date.parse(m.createdAt) || Date.now(),
      }))
      .sort((a, b) => a.createdMs - b.createdMs || a.id.localeCompare(b.id));

    return {
      messages,
      hasMore: Boolean(json?.hasMore),
    };
  }

  return { fetchMessages };
}

module.exports = { createVisiveroClient, DEFAULT_BASE_URL };
