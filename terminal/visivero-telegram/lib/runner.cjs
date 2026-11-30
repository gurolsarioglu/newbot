'use strict';
// Her bot icin tekil, tamamen izole Node.js calisma motoru.
// Varsayilan kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur, botlar-v1'e dokunmaz).
// Her bot kendi surecinde, kendi ayar/durum/kilit/log dosyalariyla calisir;
// bir bottaki hata, 429 veya yeniden baslatma diger botlari hic etkilemez.

const fs = require('node:fs');
const path = require('node:path');
const { createLocalFeedClient, DEFAULT_LOCAL_URL } = require('./local-feed.cjs');
const { createVisiveroClient } = require('./visivero.cjs');
const {
  createTelegramClient,
  formatSignalMessage,
  formatTrTime,
  extractDirection,
  extractBoostPct,
  isStarred,
  normalizeChatIds,
} = require('./telegram.cjs');

const ROOT = path.resolve(__dirname, '..');
const MAX_SEEN_IDS = 5000;
const MAX_LOG_BYTES = 10 * 1024 * 1024; // 10 MB

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function createLogger(botKey, logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  return function log(...args) {
    const stamp = formatTrTime(Date.now());
    const line = `[${stamp}] [${botKey}] ${args.join(' ')}`;
    console.log(line);
    try {
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_LOG_BYTES) {
        try { fs.renameSync(logFile, logFile + '.1'); } catch { }
      }
      fs.appendFileSync(logFile, line + '\n', 'utf8');
    } catch { }
  };
}

function normalizeStrList(val, upper = false) {
  if (!Array.isArray(val)) return [];
  return val
    .map((s) => String(s || '').trim())
    .map((s) => (upper ? s.toUpperCase() : s))
    .filter(Boolean);
}

function createBotInstance(spec, overrides = {}) {
  const rootDir = overrides.rootDir || ROOT;
  const botKey = spec.key;
  const sourceBotId = spec.sourceBotId || spec.visiveroBotId || botKey;
  const displayName = spec.name || botKey;
  const defaults = {
    source: 'local',
    localBaseUrl: DEFAULT_LOCAL_URL,
    pollIntervalMs: 4000,
    fetchLimit: 100,
    dedupSec: 30,
    maxAgeSec: 180,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    onlyStarred: false,
    minBoostPct: 0,
    showFooter: true,
    onlySymbols: [],
    ignoreSymbols: [],
    onlyStrategies: [],
    ignoreStrategies: [],
    ...(spec.defaults || {}),
  };

  const cfgPath = overrides.configPath || path.join(rootDir, 'ayarlar', `${botKey}.json`);
  const examplePath = path.join(rootDir, 'ayarlar', `${botKey}.ornek.json`);
  const dataDir = overrides.dataDir || path.join(rootDir, 'data', botKey);
  const statePath = path.join(dataDir, 'state.json');
  const statusPath = path.join(dataDir, 'status.json');
  const lockPath = path.join(dataDir, 'bot.lock');
  const logPath = path.join(dataDir, 'bot.log');

  fs.mkdirSync(dataDir, { recursive: true });
  const log = overrides.log || createLogger(botKey, logPath);

  const nowFn = overrides.now || Date.now;
  const dryRun = Boolean(overrides.dryRun);
  const once = Boolean(overrides.once);
  const sendTestOnStart = Boolean(overrides.sendTestOnStart);
  const sendLatestOnColdStart = Boolean(overrides.sendLatestOnColdStart);

  const fileCfg = readJsonSafe(cfgPath, {});
  const cfg = { ...defaults, ...fileCfg };
  cfg.source = cfg.source === 'visivero' ? 'visivero' : 'local';
  cfg.onlySymbols = normalizeStrList(cfg.onlySymbols, true);
  cfg.ignoreSymbols = normalizeStrList(cfg.ignoreSymbols, true);
  cfg.onlyStrategies = normalizeStrList(cfg.onlyStrategies, false);
  cfg.ignoreStrategies = normalizeStrList(cfg.ignoreStrategies, false);

  const token = String(cfg.token || '').trim();
  const hasValidToken = Boolean(token) && !/BURAYA|TOKEN_YAZ/i.test(token);

  const feedClient = overrides.feedClient || overrides.visiveroClient || (
    cfg.source === 'visivero'
      ? createVisiveroClient({
        baseUrl: cfg.visiveroBaseUrl,
        exchange: cfg.exchange || 'binance',
        marketType: cfg.marketType || 'FUTURES',
        timeoutMs: cfg.timeoutMs || 15000,
        fetch: overrides.fetch,
      })
      : createLocalFeedClient({
        baseUrl: cfg.localBaseUrl || DEFAULT_LOCAL_URL,
        timeoutMs: cfg.timeoutMs || 10000,
        fetch: overrides.fetch,
      })
  );
  const sourceLabel = cfg.source === 'visivero' ? 'Visivero' : `Yerel (${cfg.localBaseUrl || DEFAULT_LOCAL_URL})`;

  let telegram = overrides.telegramClient || null;
  if (!telegram && !dryRun && hasValidToken) {
    telegram = createTelegramClient(token, {
      baseUrl: cfg.telegramBaseUrl,
      fetch: overrides.fetch,
    });
  }

  // Kalici durum (restart sonrasi tekrar gondermemek icin)
  const savedState = readJsonSafe(statePath, {});
  const state = {
    initialized: Boolean(savedState.initialized),
    seenIds: Array.isArray(savedState.seenIds) ? savedState.seenIds.slice(-MAX_SEEN_IDS) : [],
    lastByKey: savedState.lastByKey && typeof savedState.lastByKey === 'object' ? { ...savedState.lastByKey } : {},
    watermarkMs: Number(savedState.watermarkMs || 0),
    paused: Boolean(savedState.paused),
    totalSent: Number(savedState.totalSent || 0),
    totalFiltered: Number(savedState.totalFiltered || 0),
    totalDeduped: Number(savedState.totalDeduped || 0),
    totalErrors: Number(savedState.totalErrors || 0),
    lastSentAt: Number(savedState.lastSentAt || 0),
    lastSignalAt: Number(savedState.lastSignalAt || 0),
    lastPollAt: Number(savedState.lastPollAt || 0),
  };
  const seenSet = new Set(state.seenIds);

  const runtime = {
    startedAt: nowFn(),
    botUsername: null,
    queue: [],
    updateOffset: 0,
    consecutivePollErrors: 0,
    lastError: null,
    stopped: false,
    abortController: new AbortController(),
    lockHeld: false,
  };

  function acquireLock() {
    if (overrides.skipLock) return true;
    const existing = readJsonSafe(lockPath, null);
    if (existing && existing.pid && existing.pid !== process.pid && isPidAlive(existing.pid)) {
      log(`DURDURULDU: ${displayName} zaten calisiyor (PID ${existing.pid}). Cift kopya acilmadi.`);
      return false;
    }
    writeJsonAtomic(lockPath, {
      botKey,
      sourceBotId,
      pid: process.pid,
      startedAt: new Date(runtime.startedAt).toISOString(),
    });
    runtime.lockHeld = true;
    return true;
  }

  function releaseLock() {
    if (!runtime.lockHeld) return;
    try {
      const existing = readJsonSafe(lockPath, null);
      if (!existing || existing.pid === process.pid) fs.unlinkSync(lockPath);
    } catch { }
    runtime.lockHeld = false;
  }

  function rememberId(id) {
    if (seenSet.has(id)) return false;
    seenSet.add(id);
    state.seenIds.push(id);
    if (state.seenIds.length > MAX_SEEN_IDS) {
      const removed = state.seenIds.splice(0, state.seenIds.length - MAX_SEEN_IDS);
      for (const oldId of removed) seenSet.delete(oldId);
    }
    return true;
  }

  function pruneCooldowns(now) {
    const ttlMs = Math.max(3600e3, Number(cfg.dedupSec || 0) * 1000 * 4);
    for (const [k, ts] of Object.entries(state.lastByKey)) {
      if (now - ts > ttlMs) delete state.lastByKey[k];
    }
  }

  function persistState() {
    pruneCooldowns(nowFn());
    try {
      writeJsonAtomic(statePath, state);
    } catch (err) {
      log('state yazilamadi:', err.message);
    }
  }

  function persistStatus() {
    const chatIds = normalizeChatIds(cfg.chatId);
    try {
      writeJsonAtomic(statusPath, {
        botKey,
        sourceBotId,
        source: cfg.source,
        name: displayName,
        pid: process.pid,
        botUsername: runtime.botUsername,
        dryRun,
        paused: state.paused,
        initialized: state.initialized,
        chatCount: chatIds.length,
        queueLength: runtime.queue.length,
        startedAt: new Date(runtime.startedAt).toISOString(),
        updatedAt: new Date(nowFn()).toISOString(),
        lastPollAt: state.lastPollAt ? new Date(state.lastPollAt).toISOString() : null,
        lastSignalAt: state.lastSignalAt ? new Date(state.lastSignalAt).toISOString() : null,
        lastSentAt: state.lastSentAt ? new Date(state.lastSentAt).toISOString() : null,
        totalSent: state.totalSent,
        totalDeduped: state.totalDeduped,
        totalFiltered: state.totalFiltered,
        totalErrors: state.totalErrors,
        lastError: runtime.lastError,
        filters: {
          dedupSec: cfg.dedupSec,
          maxAgeSec: cfg.maxAgeSec,
          onlyStarred: cfg.onlyStarred,
          minBoostPct: cfg.minBoostPct,
          onlySymbols: cfg.onlySymbols,
          ignoreSymbols: cfg.ignoreSymbols,
          onlyStrategies: cfg.onlyStrategies,
          ignoreStrategies: cfg.ignoreStrategies,
        },
        memMB: Math.round(process.memoryUsage().rss / 1e6),
      });
    } catch (err) {
      log('status yazilamadi:', err.message);
    }
  }

  function evaluateMessage(sig, now) {
    if (seenSet.has(sig.id)) return { accept: false, reason: 'seen' };

    const ageSec = (now - sig.createdMs) / 1000;
    if (cfg.maxAgeSec > 0 && ageSec > cfg.maxAgeSec) {
      rememberId(sig.id);
      state.totalFiltered++;
      return { accept: false, reason: 'expired' };
    }

    if (cfg.onlySymbols.length && !cfg.onlySymbols.includes(sig.symbol)) {
      rememberId(sig.id);
      state.totalFiltered++;
      return { accept: false, reason: 'symbol_excluded' };
    }

    if (cfg.ignoreSymbols.length && cfg.ignoreSymbols.includes(sig.symbol)) {
      rememberId(sig.id);
      state.totalFiltered++;
      return { accept: false, reason: 'symbol_ignored' };
    }

    const strat = String(sig.strategy || '');
    if (cfg.onlyStrategies.length && !cfg.onlyStrategies.includes(strat)) {
      rememberId(sig.id);
      state.totalFiltered++;
      return { accept: false, reason: 'strategy_excluded' };
    }

    if (cfg.ignoreStrategies.length && strat && cfg.ignoreStrategies.includes(strat)) {
      rememberId(sig.id);
      state.totalFiltered++;
      return { accept: false, reason: 'strategy_ignored' };
    }

    // onlyStarred aciksa yildizsiz karti seenSet'e kilitleme; ayni kart 5 sn sonra yildiza yukselirse yakalanabilsin
    if (cfg.onlyStarred && !isStarred(sig.message)) {
      return { accept: false, reason: 'not_starred' };
    }

    if (cfg.minBoostPct > 0) {
      const boost = extractBoostPct(sig.message);
      if (boost == null || Math.abs(boost) < cfg.minBoostPct) {
        return { accept: false, reason: 'min_boost' };
      }
    }

    rememberId(sig.id);

    const dir = sig.direction || extractDirection(sig.message) || 'none';
    const dedupMs = Number(cfg.dedupSec || 0) * 1000;
    if (dedupMs > 0 && sig.symbol) {
      const key = `${sig.symbol}|${dir}|${strat}`;
      const prevTs = state.lastByKey[key] || 0;
      if (sig.createdMs - prevTs < dedupMs) {
        state.totalDeduped++;
        return { accept: false, reason: 'cooldown' };
      }
      state.lastByKey[key] = sig.createdMs;
    }

    return { accept: true, dir };
  }

  function enqueue(sig) {
    const cap = Number(cfg.maxQueueSize || 60);
    if (runtime.queue.length >= cap) {
      const dropped = runtime.queue.shift();
      state.totalFiltered++;
      log(`kuyruk dolu (${cap}), eski sinyal atlandi:`, dropped?.symbol || dropped?.id);
    }
    runtime.queue.push(sig);
  }

  async function pollOnce() {
    const now = nowFn();
    try {
      const res = await feedClient.fetchMessages(sourceBotId, { limit: cfg.fetchLimit });
      const messages = res.messages || [];
      state.lastPollAt = now;
      runtime.consecutivePollErrors = 0;

      if (!state.initialized) {
        // Yerel web sunucusu henuz isiniyorsa ve bos donduyse ilk acilisi bekle
        if (res.feedState === 'warming' && messages.length === 0) {
          log(`${sourceLabel} henuz isiniyor, sonraki tarama bekleniyor...`);
          persistStatus();
          return { fetched: 0, queued: 0, coldStart: true, warming: true };
        }

        for (const m of messages) {
          rememberId(m.id);
          if (m.createdMs > state.watermarkMs) state.watermarkMs = m.createdMs;
        }
        if (!state.watermarkMs) state.watermarkMs = now;
        state.initialized = true;

        if (sendLatestOnColdStart && messages.length > 0) {
          const latest = messages[messages.length - 1];
          log(`ilk acilis: ${messages.length} eski mesaj isaretlendi, --gonder-son ile son sinyal kuyruga alindi:`, latest.symbol);
          enqueue(latest);
        } else {
          log(`ilk acilis tamamlandi: ${messages.length} gecmis mesaj atlandi, yeni sinyaller bekleniyor...`);
        }
        persistState();
        persistStatus();
        return { fetched: messages.length, queued: runtime.queue.length, coldStart: true };
      }

      let queued = 0;
      for (const m of messages) {
        if (m.createdMs > state.lastSignalAt) state.lastSignalAt = m.createdMs;
        if (state.paused) {
          rememberId(m.id);
          continue;
        }
        const decision = evaluateMessage(m, now);
        if (decision.accept) {
          enqueue(m);
          queued++;
        }
      }

      if (messages.length > 0) {
        const newest = messages[messages.length - 1].createdMs;
        if (newest > state.watermarkMs) state.watermarkMs = newest;
      }

      persistState();
      persistStatus();
      return { fetched: messages.length, queued, coldStart: false };
    } catch (err) {
      runtime.consecutivePollErrors++;
      state.totalErrors++;
      runtime.lastError = err.message;
      log(`${sourceLabel} okuma hatasi (#${runtime.consecutivePollErrors}):`, err.message);
      persistStatus();
      return { fetched: 0, queued: 0, error: err };
    }
  }

  async function drainQueue() {
    const chatIds = normalizeChatIds(cfg.chatId);
    while (runtime.queue.length > 0 && !runtime.stopped) {
      const sig = runtime.queue.shift();
      const now = nowFn();

      if (cfg.maxAgeSec > 0 && (now - sig.createdMs) / 1000 > cfg.maxAgeSec && !sendLatestOnColdStart) {
        state.totalFiltered++;
        log('sinyal zamani gecti, atlandi:', sig.symbol || sig.id);
        continue;
      }

      const text = formatSignalMessage(sig, {
        label: displayName,
        showFooter: cfg.showFooter !== false,
        now,
      });

      if (dryRun) {
        state.totalSent++;
        state.lastSentAt = now;
        log(`[DRY-RUN] ${sig.symbol} (${sig.id}):\n${text}\n---`);
        continue;
      }

      if (!telegram || !chatIds.length) continue;

      let sentAny = false;
      for (const cid of chatIds) {
        let attempts = 0;
        while (attempts < 3 && !runtime.stopped) {
          attempts++;
          try {
            await telegram.sendMessage(cid, text);
            sentAny = true;
            break;
          } catch (err) {
            state.totalErrors++;
            runtime.lastError = err.message;
            if (err.errorCode === 429 && err.retryAfterSec > 0) {
              const waitMs = (err.retryAfterSec + 1) * 1000;
              log(`Telegram 429 (chat ${cid}): ${err.retryAfterSec + 1} sn bekleniyor...`);
              await sleep(waitMs);
              continue;
            }
            if (err.errorCode === 400 || err.errorCode === 403) {
              log(`Telegram kalici hata (chat ${cid}, HTTP ${err.errorCode}):`, err.message);
              break;
            }
            log(`Telegram gonderim hatasi (deneme ${attempts}/3, chat ${cid}):`, err.message);
            await sleep(1500 * attempts);
          }
        }
        if (chatIds.length > 1) await sleep(200);
      }

      if (sentAny) {
        state.totalSent++;
        state.lastSentAt = nowFn();
        log(`gonderildi: ${sig.symbol || '-'} (${sig.direction || 'yonsuz'}${sig.strategy ? ' · ' + sig.strategy : ''})`);
        persistState();
        persistStatus();
      }

      if (runtime.queue.length > 0 && cfg.minSendIntervalMs > 0) {
        await sleep(cfg.minSendIntervalMs);
      }
    }
  }

  function buildStatusText() {
    const uptimeMin = Math.floor((nowFn() - runtime.startedAt) / 60000);
    return [
      `📡 <b>${displayName}</b> (<code>${sourceBotId}</code>)`,
      `Kaynak: ${sourceLabel}`,
      `Durum: ${state.paused ? '⏸ Duraklatildi' : '🟢 Aktif'} · PID: <code>${process.pid}</code>`,
      `Calisma suresi: ${uptimeMin} dk · Kuyruk: ${runtime.queue.length}`,
      `Son kontrol: ${state.lastPollAt ? formatTrTime(state.lastPollAt) : '—'}`,
      `Son gonderim: ${state.lastSentAt ? formatTrTime(state.lastSentAt) : '—'}`,
      `Gonderilen: ${state.totalSent} · Tekrar elenen: ${state.totalDeduped} · Filtrelenen: ${state.totalFiltered} · Hata: ${state.totalErrors}`,
      `Ayar: tekrar engeli ${cfg.dedupSec} sn · yalniz yildizli: ${cfg.onlyStarred ? 'evet' : 'hayir'}${cfg.minBoostPct > 0 ? ` · min boost %${cfg.minBoostPct}` : ''}`,
      '',
      'Komutlar: /durum · /durdur · /baslat · /test · /yardim',
    ].join('\n');
  }

  async function pollCommands() {
    if (dryRun || !telegram) return;
    const allowedChats = new Set(normalizeChatIds(cfg.chatId));
    let updates;
    try {
      updates = await telegram.getUpdates({ offset: runtime.updateOffset, timeout: 0, limit: 20 });
    } catch {
      return;
    }

    for (const u of updates) {
      runtime.updateOffset = u.update_id + 1;
      const msg = u.message || u.channel_post;
      if (!msg || !msg.chat || !msg.text) continue;
      const cid = String(msg.chat.id);
      if (allowedChats.size > 0 && !allowedChats.has(cid)) continue;
      if (msg.date && msg.date * 1000 < runtime.startedAt - 60000) continue;

      const cmd = msg.text.trim().split(/\s+/)[0].toLowerCase().replace(/@.+$/, '');
      try {
        if (cmd === '/durum' || cmd === '/start' || cmd === 'durum') {
          await telegram.sendMessage(cid, buildStatusText());
        } else if (cmd === '/durdur') {
          state.paused = true;
          persistState();
          persistStatus();
          log('Telegram komutu ile duraklatildi.');
          await telegram.sendMessage(cid, `⏸ <b>${displayName}</b> sinyal iletimi duraklatildi. Devam etmek icin /baslat yazin.`);
        } else if (cmd === '/baslat') {
          state.paused = false;
          persistState();
          persistStatus();
          log('Telegram komutu ile devam ettirildi.');
          await telegram.sendMessage(cid, `▶️ <b>${displayName}</b> sinyal iletimi tekrar aktif.`);
        } else if (cmd === '/test') {
          await telegram.sendMessage(cid, `✅ <b>${displayName}</b> Telegram baglantisi aktif (${formatTrTime(nowFn())}).`);
        } else if (cmd === '/yardim' || cmd === '/help') {
          await telegram.sendMessage(
            cid,
            `<b>${displayName} Komutlari</b>\n/durum — Bot istatistikleri ve son kontrol\n/durdur — Sinyal gonderimini gecici duraklat\n/baslat — Sinyal gonderimini devam ettir\n/test — Baglanti testi`,
          );
        }
      } catch (err) {
        log('komut yaniti gonderilemedi:', err.message);
      }
    }
  }

  async function ensureTelegramReady() {
    if (dryRun) {
      log(`${displayName} DRY-RUN modunda basliyor (Telegram'a gonderim kapali).`);
      return true;
    }

    if (!hasValidToken) {
      console.error(`\n[${displayName}] Telegram token tanimli degil!`);
      console.error(`1) ${cfgPath} dosyasini acin (yoksa ${examplePath} dosyasini kopyalayin).`);
      console.error('2) "token" alanina BotFather\'dan aldiginiz token\'i yapistirin.');
      console.error('3) "chatId" alanini bos birakabilirsiniz; botu baslatip Telegram\'da /start yazinca otomatik kaydedilir.\n');
      return false;
    }

    const me = await telegram.getMe();
    runtime.botUsername = me.username || null;
    log(`Telegram baglandi: @${me.username || me.id} (${displayName})`);

    let chatIds = normalizeChatIds(cfg.chatId);
    if (!chatIds.length) {
      const found = await telegram.waitForChatId({ log, signal: runtime.abortController.signal });
      if (!found) return false;
      cfg.chatId = found.chatId;
      chatIds = [found.chatId];
      const currentRaw = readJsonSafe(cfgPath, {});
      currentRaw.token = token;
      currentRaw.chatId = found.chatId;
      writeJsonAtomic(cfgPath, currentRaw);
      log(`Sohbet kimligi bulundu ve kaydedildi: ${found.title || found.type} (${found.chatId})`);
      await telegram.sendMessage(found.chatId, `✅ <b>${displayName}</b> baglandi! Canli <code>${sourceBotId}</code> sinyalleri buraya gelecek.\n\n${buildStatusText()}`).catch(() => { });
    }

    if (sendTestOnStart) {
      for (const cid of chatIds) {
        await telegram.sendMessage(cid, `✅ <b>${displayName}</b> test mesaji (${formatTrTime(nowFn())}).`);
      }
      log('test mesaji gonderildi.');
    }

    return true;
  }

  function stop() {
    runtime.stopped = true;
    runtime.abortController.abort();
    persistState();
    persistStatus();
    releaseLock();
  }

  async function start() {
    if (!acquireLock()) {
      process.exitCode = 2;
      return;
    }

    const onSignal = (sigName) => {
      log(`kapatma sinyali alindi (${sigName}), durum kaydediliyor...`);
      stop();
      process.exit(0);
    };
    if (!overrides.skipSignals) {
      process.on('SIGINT', () => onSignal('SIGINT'));
      process.on('SIGTERM', () => onSignal('SIGTERM'));
      process.on('uncaughtException', (err) => {
        state.totalErrors++;
        runtime.lastError = err.message;
        log('BEKLENMEYEN HATA (uncaughtException):', err.stack || err.message);
        persistState();
        persistStatus();
      });
      process.on('unhandledRejection', (reason) => {
        state.totalErrors++;
        runtime.lastError = String(reason?.message || reason);
        log('BEKLENMEYEN HATA (unhandledRejection):', reason?.stack || reason);
        persistStatus();
      });
    }

    const ok = await ensureTelegramReady();
    if (!ok) {
      releaseLock();
      process.exitCode = 1;
      return;
    }

    log(`baslatildi | kaynak=${sourceLabel} | bot=${sourceBotId} | tarama=${cfg.pollIntervalMs} ms | tekrar_engeli=${cfg.dedupSec} sn`);
    persistStatus();

    let tick = 0;
    while (!runtime.stopped) {
      const res = await pollOnce();
      await drainQueue();
      if (++tick % 2 === 0) await pollCommands();

      if (once) break;

      let waitMs = Number(cfg.pollIntervalMs || 4000);
      if (res.error) {
        if (res.error.retryAfterSec) {
          waitMs = Math.max(waitMs, res.error.retryAfterSec * 1000);
        } else {
          waitMs = Math.min(60000, waitMs * Math.min(6, runtime.consecutivePollErrors));
        }
      }
      await sleep(waitMs);
    }

    stop();
  }

  return {
    start,
    stop,
    pollOnce,
    pollVisiveroOnce: pollOnce,
    drainQueue,
    pollCommands,
    evaluateMessage,
    state,
    runtime,
    cfg,
  };
}

function runCli(spec) {
  const args = new Set(process.argv.slice(2));
  const bot = createBotInstance(spec, {
    dryRun: args.has('--dry-run'),
    once: args.has('--once'),
    sendTestOnStart: args.has('--test'),
    sendLatestOnColdStart: args.has('--gonder-son'),
  });
  bot.start().catch((err) => {
    console.error(`[${spec.key}] Kritik baslatma hatasi:`, err.message);
    bot.stop();
    process.exit(1);
  });
}

module.exports = { createBotInstance, runCli, isPidAlive };
