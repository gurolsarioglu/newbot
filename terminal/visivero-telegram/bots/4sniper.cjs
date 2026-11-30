'use strict';
// Izole Node sureci: 4S Sniper (bot: "4sniper") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Calistirma: node bots/4sniper.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: '4sniper',
  sourceBotId: '4sniper',
  name: '4S Sniper',
  defaults: {
    source: 'local',
    pollIntervalMs: 5000,
    fetchLimit: 100,
    dedupSec: 60,
    maxAgeSec: 600,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    showFooter: true,
  },
});
