'use strict';
// Izole Node sureci: M1-A (bot: "m1") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Calistirma: node bots/m1.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: 'm1',
  sourceBotId: 'm1',
  name: 'M1-A',
  defaults: {
    source: 'local',
    pollIntervalMs: 3000,
    fetchLimit: 100,
    dedupSec: 30,
    maxAgeSec: 180,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    onlyStarred: false,
    minBoostPct: 0,
    showFooter: true,
  },
});
