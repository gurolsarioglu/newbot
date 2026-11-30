'use strict';
// Yerel Botlar V1 web sunucusundan (http://127.0.0.1:3200/api/messages) SALT-OKUNUR sinyal istemcisi.
// botlar-v1 dosyalarina, veritabanina veya Binance limitine HIC dokunmaz; tarayici gibi yalniz GET okur.
// Her bot sureci kendi istemci ornegini olusturur; surecler arasi hicbir veri paylasilmaz.

const DEFAULT_LOCAL_URL = 'http://127.0.0.1:3200';

function createLocalFeedClient(options = {}) {
  const baseUrl = String(options.baseUrl || DEFAULT_LOCAL_URL).replace(/\/+$/, '');
  const fetchFn = options.fetch || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs || 10000);

  async function fetchMessages(botId, { limit = 100, symbol } = {}) {
    const params = new URLSearchParams({
      bot: botId,
      limit: String(limit),
    });
    if (symbol) params.set('sym', symbol);

    const url = `${baseUrl}/api/messages?${params.toString()}`;
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Yerel kaynak HTTP ${res.status}${text ? ': ' + text.slice(0, 140) : ''}`);
      err.status = res.status;
      throw err;
    }

    const json = await res.json();
    const rawItems = Array.isArray(json?.items) ? json.items : [];

    // Kararli benzersiz kimlik: bot + sembol + yon + strateji + kartin ilk gorulme zamani (first).
    // Web sunucusu yeniden baslasa ve bellek ici id=1'e donse bile ayni sinyal tekrar gonderilmez.
    const messages = rawItems
      .filter((m) => m && typeof m.text === 'string')
      .map((m) => {
        const sym = String(m.symbol || '').toUpperCase().trim();
        const dir = m.dir || null;
        const strategy = m.strategy || null;
        const firstMs = Number(m.first || m.t || Date.now());
        const updatedMs = Number(m.t || firstMs);
        const stableId = `${m.bot || botId}|${sym}|${dir || ''}|${strategy || ''}|${firstMs}`;
        return {
          id: stableId,
          botId: m.bot || botId,
          symbol: sym,
          direction: dir,
          strategy,
          price: m.price ?? null,
          reps: Number(m.n || 1),
          message: m.text,
          createdAt: new Date(firstMs).toISOString(),
          createdMs: firstMs,
          updatedMs,
        };
      })
      .sort((a, b) => a.createdMs - b.createdMs || a.id.localeCompare(b.id));

    return {
      messages,
      feedState: json?.state || 'fresh',
      epoch: json?.epoch || null,
      maxSeq: Number(json?.maxSeq || 0),
    };
  }

  async function fetchStatus() {
    const [statusRes, botsRes] = await Promise.all([
      fetchFn(`${baseUrl}/api/status`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }),
      fetchFn(`${baseUrl}/api/bots`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }),
    ]);
    if (!statusRes.ok) throw new Error(`Yerel /api/status HTTP ${statusRes.status}`);
    if (!botsRes.ok) throw new Error(`Yerel /api/bots HTTP ${botsRes.status}`);
    return {
      status: await statusRes.json(),
      bots: await botsRes.json(),
    };
  }

  return { fetchMessages, fetchStatus };
}

module.exports = { createLocalFeedClient, DEFAULT_LOCAL_URL };
