'use strict';
// Telegram Bot API istemcisi + guvenli HTML bicimlendirici.
// Her bot kendi token'i ve kendi HTTP oturumuyla calisir; baska botla hicbir veri paylasmaz.

const DEFAULT_TG_BASE = 'https://api.telegram.org';
const MAX_TG_LEN = 4096;

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Visivero mesajlarindaki <b>, <i>, <u>, <s>, <code> etiketlerini guvenle korur,
// diger olasi bozuk/bilinmeyen etiketleri duz metin birakir (Telegram 400 hatasi onlenir).
function sanitizeTelegramHtml(rawText) {
  const escaped = escapeHtml(rawText);
  return escaped.replace(/&lt;(\/?)(b|strong|i|em|u|s|code)&gt;/gi, (_, slash, tag) => {
    const t = tag.toLowerCase();
    const norm = t === 'strong' ? 'b' : t === 'em' ? 'i' : t;
    return `<${slash}${norm}>`;
  });
}

function formatTrTime(ms) {
  return new Date(ms).toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function extractDirection(message) {
  const firstLine = String(message || '').split('\n')[0] || '';
  if (firstLine.includes('🟢')) return 'up';
  if (firstLine.includes('🔴')) return 'down';
  if (/Boost Value:\s*\+/i.test(message)) return 'up';
  if (/(?:Boost|Drop) Value:\s*-/i.test(message)) return 'down';
  return null;
}

function extractBoostPct(message) {
  const m = String(message || '').match(/(?:Boost|Drop)\s+Value:\s*([+-]?\d+(?:\.\d+)?)%/i);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

function isStarred(message) {
  const firstLine = String(message || '').split('\n')[0] || '';
  return firstLine.includes('⭐');
}

function formatSignalMessage(sig, { label, showFooter = true, now = Date.now() } = {}) {
  const body = sanitizeTelegramHtml(sig.message).trim();
  if (!showFooter) {
    return body.length > MAX_TG_LEN ? body.slice(0, MAX_TG_LEN - 3) + '...' : body;
  }

  const when = formatTrTime(sig.createdMs || now);
  const lagSec = Math.max(0, Math.round((now - (sig.createdMs || now)) / 1000));
  const links = [];

  if (sig.symbol) {
    const sym = encodeURIComponent(sig.symbol);
    links.push(`<a href="https://www.tradingview.com/chart/?symbol=BINANCE:${sym}.P">TradingView</a>`);
    links.push(`<a href="https://www.binance.com/en/futures/${sym}">Binance</a>`);
  }

  const tag = label ? ` · <b>${escapeHtml(label)}</b>` : '';
  const footer = `\n\n🕒 ${when} (+${lagSec} sn)\n${links.join(' · ')}${tag}`;
  const full = body + footer;

  if (full.length <= MAX_TG_LEN) return full;
  const budget = Math.max(100, MAX_TG_LEN - footer.length - 4);
  return body.slice(0, budget) + '...' + footer;
}

function normalizeChatIds(chatId) {
  if (Array.isArray(chatId)) {
    return chatId.map((x) => String(x || '').trim()).filter(Boolean);
  }
  const single = String(chatId || '').trim();
  return single ? [single] : [];
}

function createTelegramClient(token, options = {}) {
  const baseUrl = (options.baseUrl || DEFAULT_TG_BASE).replace(/\/+$/, '');
  const fetchFn = options.fetch || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs || 20000);
  const apiBase = `${baseUrl}/bot${token}`;

  async function call(method, body = {}, callTimeoutMs = timeoutMs) {
    const res = await fetchFn(`${apiBase}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(callTimeoutMs),
    });

    const json = await res.json().catch(() => ({}));
    if (!json.ok) {
      const err = new Error(json.description || `Telegram HTTP ${res.status}`);
      err.status = res.status;
      err.errorCode = json.error_code || res.status;
      err.retryAfterSec = Number(json.parameters?.retry_after) || 0;
      throw err;
    }
    return json.result;
  }

  function getMe() {
    return call('getMe');
  }

  function getUpdates({ offset = 0, timeout = 0, limit = 20 } = {}) {
    const reqTimeout = Math.max(timeoutMs, (timeout + 10) * 1000);
    return call('getUpdates', { offset, timeout, limit }, reqTimeout);
  }

  function sendMessage(chatId, text, extra = {}) {
    return call('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra,
    });
  }

  // chatId bos birakildiysa kullanici bota /start yazinca (veya gruba ekleyip mesaj atinca) otomatik yakalar
  async function waitForChatId({ log, signal } = {}) {
    if (log) log('chatId bos — Telegram\'da bota /start yazin (veya gruba ekleyip /start gonderin)...');
    let offset = 0;
    while (!signal?.aborted) {
      try {
        const updates = await getUpdates({ offset, timeout: 20 });
        for (const u of updates) {
          offset = u.update_id + 1;
          const msg = u.message || u.channel_post || u.my_chat_member;
          const chat = msg?.chat;
          if (chat && chat.id != null) {
            return {
              chatId: String(chat.id),
              type: chat.type || 'unknown',
              title: chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '',
            };
          }
        }
      } catch (err) {
        if (log) log('getUpdates hata:', err.message);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    return null;
  }

  return { call, getMe, getUpdates, sendMessage, waitForChatId };
}

module.exports = {
  createTelegramClient,
  escapeHtml,
  sanitizeTelegramHtml,
  formatSignalMessage,
  formatTrTime,
  extractDirection,
  extractBoostPct,
  isStarred,
  normalizeChatIds,
};
