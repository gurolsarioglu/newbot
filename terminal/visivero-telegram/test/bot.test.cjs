'use strict';
// Izole Telegram bot sistemi birim ve izolasyon testleri (agsiz, deterministik).
// Calistirma: node --test test/bot.test.cjs

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createBotInstance } = require('../lib/runner.cjs');
const { createLocalFeedClient } = require('../lib/local-feed.cjs');
const {
  sanitizeTelegramHtml,
  formatSignalMessage,
  extractDirection,
  extractBoostPct,
  isStarred,
} = require('../lib/telegram.cjs');
const { createVisiveroClient } = require('../lib/visivero.cjs');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vv-tg-test-'));
}

test('Hammer haric tam 8 izole bot dosyasi hazirdir', () => {
  const botsDir = path.join(__dirname, '..', 'bots');
  const keys = fs.readdirSync(botsDir).filter((f) => f.endsWith('.cjs')).map((f) => f.replace(/\.cjs$/, '')).sort();
  assert.deepEqual(keys, ['1dws', '4s', '4sniper', 'div', 'fr', 'm1', 'm1-premium', 'v3']);
  assert.ok(!keys.some((k) => k.includes('hammer')), 'hammer ailesi dahil edilmemeli');
});

test('HTML temizleme ve mikro fiyat hassasiyeti korunur', () => {
  const raw = '🟢 #PEPEUSDT ⭐️\nBoost Value: +2.45%\nCurrent Price: 0.004890\nRSI: <b>1m.82❗️</b>\n<script>alert(1)</script>';
  const clean = sanitizeTelegramHtml(raw);
  assert.ok(clean.includes('0.004890'), 'mikro basamak kirpilmamali');
  assert.ok(clean.includes('<b>1m.82❗️</b>'), '<b> etiketi korunmali');
  assert.ok(clean.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'bilinmeyen HTML kacirilmali');

  assert.equal(extractDirection(raw), 'up');
  assert.equal(extractBoostPct(raw), 2.45);
  assert.equal(isStarred(raw), true);

  const formatted = formatSignalMessage(
    { id: '1', symbol: 'PEPEUSDT', message: raw, createdMs: Date.now() - 2000 },
    { label: 'M1-A Premium', showFooter: true },
  );
  assert.ok(formatted.includes('BINANCE:PEPEUSDT.P'));
  assert.ok(formatted.includes('M1-A Premium'));
});

test('Yerel kaynak istemcisi web restart ve kart tekrarlarinda kararli kimlik uretir', async () => {
  let call = 0;
  const mockFetch = async () => {
    call++;
    if (call === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          epoch: 'epoch-1',
          state: 'fresh',
          items: [
            { bot: 'm1', id: 42, seq: 100, first: 1796064000000, t: 1796064000000, n: 1, symbol: 'BTCUSDT', dir: 'up', strategy: null, text: '🟢 #BTCUSDT', price: 91234.5 },
          ],
        }),
      };
    }
    // Web sunucusu yeniden basladi: epoch degisti, id 1 oldu, n=4 artti ama first ayni
    return {
      ok: true,
      status: 200,
      json: async () => ({
        epoch: 'epoch-2',
        state: 'fresh',
        items: [
          { bot: 'm1', id: 1, seq: 5, first: 1796064000000, t: 1796064025000, n: 4, symbol: 'BTCUSDT', dir: 'up', strategy: null, text: '🟢 #BTCUSDT', price: 91300.0 },
        ],
      }),
    };
  };

  const client = createLocalFeedClient({ fetch: mockFetch });
  const r1 = await client.fetchMessages('m1');
  const r2 = await client.fetchMessages('m1');
  assert.equal(r1.messages[0].id, r2.messages[0].id, 'kart kimligi web restart sonrasinda degismemeli');
  assert.equal(r1.messages[0].createdMs, 1796064000000);
});

test('Visivero istemcisi mesajlari eskiden yeniye siralar ve 429 isler', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          hasMore: true,
          messages: [
            { id: 'b', botId: 'm1', symbol: 'ETHUSDT', message: '🟢 #ETHUSDT', createdAt: '2026-11-30T10:00:05.000Z' },
            { id: 'a', botId: 'm1', symbol: 'BTCUSDT', message: '🔴 #BTCUSDT', createdAt: '2026-11-30T10:00:01.000Z' },
          ],
        }),
      };
    }
    return {
      ok: false,
      status: 429,
      headers: { get: (k) => (k === 'retry-after' ? '12' : null) },
      text: async () => 'Too Many Requests',
    };
  };

  const client = createVisiveroClient({ fetch: mockFetch });
  const r = await client.fetchMessages('m1', { limit: 10 });
  assert.deepEqual(r.messages.map((m) => m.id), ['a', 'b']);

  await assert.rejects(() => client.fetchMessages('m1'), /HTTP 429/);
  await assert.rejects(() => client.fetchMessages('m1'), /hiz siniri/);
});

test('onlyStarred acikken sonradan yildiz kazanan ayni kart yakalanir ve ignoreStrategies calisir', async () => {
  const tmp = makeTempDir();
  try {
    const t0 = Date.parse('2026-11-30T18:00:00.000Z');
    let now = t0;
    fs.mkdirSync(path.join(tmp, 'ayarlar'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'ayarlar', 'm1-premium.json'), JSON.stringify({
      token: '1:PREM', chatId: '202', onlyStarred: true, minSendIntervalMs: 0,
    }));
    fs.writeFileSync(path.join(tmp, 'ayarlar', 'fr.json'), JSON.stringify({
      token: '2:FR', chatId: '303', ignoreStrategies: ['FR scan'], minSendIntervalMs: 0,
    }));

    const sentPrem = [];
    let premMsgs = [];
    const prem = createBotInstance(
      { key: 'm1-premium', sourceBotId: 'm1-premium', name: 'M1-A Premium' },
      {
        rootDir: tmp, now: () => now, log: () => { }, skipLock: true, skipSignals: true,
        feedClient: { fetchMessages: async () => ({ messages: premMsgs, feedState: 'fresh' }) },
        telegramClient: { getMe: async () => ({ username: 'm1p' }), sendMessage: async (cid, text) => sentPrem.push({ cid, text }), getUpdates: async () => [] },
      },
    );

    await prem.pollOnce(); // cold start

    // Ilk tikte yildiz yok
    now = t0 + 5000;
    premMsgs = [{ id: 'm1-premium|QUSDT|down||1', botId: 'm1-premium', symbol: 'QUSDT', direction: 'down', message: '🔴 #QUSDT\nBoost Value: -1.10%', createdMs: t0 + 4000 }];
    await prem.pollOnce();
    await prem.drainQueue();
    assert.equal(sentPrem.length, 0);

    // 5 sn sonra ayni kart yildiza yukseldi -> yakalanmali
    now = t0 + 10000;
    premMsgs = [{ id: 'm1-premium|QUSDT|down||1', botId: 'm1-premium', symbol: 'QUSDT', direction: 'down', message: '🔴 #QUSDT ⭐️\nBoost Value: -1.85%', createdMs: t0 + 4000 }];
    await prem.pollOnce();
    await prem.drainQueue();
    assert.equal(sentPrem.length, 1);
    assert.ok(sentPrem[0].text.includes('#QUSDT'));

    // FR ignoreStrategies testi
    const sentFr = [];
    let frMsgs = [];
    const fr = createBotInstance(
      { key: 'fr', sourceBotId: 'fr', name: 'FR' },
      {
        rootDir: tmp, now: () => now, log: () => { }, skipLock: true, skipSignals: true,
        feedClient: { fetchMessages: async () => ({ messages: frMsgs, feedState: 'fresh' }) },
        telegramClient: { getMe: async () => ({ username: 'frb' }), sendMessage: async (cid, text) => sentFr.push({ cid, text }), getUpdates: async () => [] },
      },
    );
    await fr.pollOnce(); // cold start
    now = t0 + 15000;
    frMsgs = [
      { id: 'fr|AAA||FR scan|1', botId: 'fr', symbol: 'AAAUSDT', direction: null, strategy: 'FR scan', message: 'FR scan', createdMs: t0 + 14000 },
      { id: 'fr|BBB|up|FR Kurulum|2', botId: 'fr', symbol: 'BBBUSDT', direction: 'up', strategy: 'FR Kurulum', message: '⭐ FR Kurulum #BBBUSDT', createdMs: t0 + 14500 },
    ];
    await fr.pollOnce();
    await fr.drainQueue();
    assert.equal(sentFr.length, 1);
    assert.ok(sentFr[0].text.includes('#BBBUSDT'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Iki bot tamamen izoledir: biri hata alirken digeri calismaya devam eder', async () => {
  const tmp = makeTempDir();
  try {
    const t0 = Date.parse('2026-11-30T18:00:00.000Z');
    let now = t0;
    fs.mkdirSync(path.join(tmp, 'ayarlar'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'ayarlar', 'm1.json'), JSON.stringify({ token: '1:A', chatId: '101', minSendIntervalMs: 0 }));
    fs.writeFileSync(path.join(tmp, 'ayarlar', '4s.json'), JSON.stringify({ token: '2:B', chatId: '202', minSendIntervalMs: 0 }));

    const sent4s = [];
    let fourSMsgs = [];

    const m1 = createBotInstance(
      { key: 'm1', sourceBotId: 'm1', name: 'M1-A' },
      {
        rootDir: tmp, now: () => now, log: () => { }, skipLock: true, skipSignals: true,
        feedClient: { fetchMessages: async () => { throw new Error('HTTP 503'); } },
        telegramClient: { getMe: async () => ({ username: 'm1' }), sendMessage: async () => { }, getUpdates: async () => [] },
      },
    );

    const fourS = createBotInstance(
      { key: '4s', sourceBotId: '4s', name: '4S' },
      {
        rootDir: tmp, now: () => now, log: () => { }, skipLock: true, skipSignals: true,
        feedClient: { fetchMessages: async () => ({ messages: fourSMsgs, feedState: 'fresh' }) },
        telegramClient: { getMe: async () => ({ username: 'b4s' }), sendMessage: async (cid, text) => sent4s.push({ cid, text }), getUpdates: async () => [] },
      },
    );

    const m1Res = await m1.pollOnce();
    assert.ok(m1Res.error);
    assert.equal(m1.state.totalErrors, 1);

    await fourS.pollOnce(); // cold start
    now = t0 + 5000;
    fourSMsgs = [{ id: '4s|ETHUSDT|up||1', botId: '4s', symbol: 'ETHUSDT', direction: 'up', message: '🟢 #ETHUSDT\nCurrent Price: 3250.10', createdMs: t0 + 4000 }];
    await fourS.pollOnce();
    await fourS.drainQueue();

    assert.equal(fourS.state.totalErrors, 0);
    assert.equal(sent4s.length, 1);
    assert.equal(sent4s[0].cid, '202');
    assert.ok(fs.existsSync(path.join(tmp, 'data', 'm1', 'status.json')));
    assert.ok(fs.existsSync(path.join(tmp, 'data', '4s', 'status.json')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Telegram /durdur ve /baslat komutlari yalniz ilgili botu etkiler', async () => {
  const tmp = makeTempDir();
  try {
    const t0 = Date.parse('2026-11-30T18:00:00.000Z');
    fs.mkdirSync(path.join(tmp, 'ayarlar'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'ayarlar', 'm1.json'), JSON.stringify({ token: '1:A', chatId: '555', minSendIntervalMs: 0 }));

    let pendingUpdates = [
      { update_id: 10, message: { chat: { id: 555 }, date: Math.floor(t0 / 1000), text: '/durdur' } },
    ];
    const replies = [];

    const bot = createBotInstance(
      { key: 'm1', sourceBotId: 'm1', name: 'M1-A' },
      {
        rootDir: tmp, now: () => t0, log: () => { }, skipLock: true, skipSignals: true,
        feedClient: { fetchMessages: async () => ({ messages: [], feedState: 'fresh' }) },
        telegramClient: {
          getMe: async () => ({ username: 'm1' }),
          sendMessage: async (_cid, text) => { replies.push(text); },
          getUpdates: async () => { const u = pendingUpdates; pendingUpdates = []; return u; },
        },
      },
    );

    await bot.pollCommands();
    assert.equal(bot.state.paused, true);
    assert.ok(replies[0].includes('duraklatildi'));

    pendingUpdates = [
      { update_id: 11, message: { chat: { id: 555 }, date: Math.floor(t0 / 1000), text: '/baslat' } },
    ];
    await bot.pollCommands();
    assert.equal(bot.state.paused, false);
    assert.ok(replies[1].includes('tekrar aktif'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
