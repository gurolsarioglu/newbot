'use strict';
// Izole Node sureci: M1-A Premium (bot: "m1-premium") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Calistirma: node bots/m1-premium.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: 'm1-premium',
  sourceBotId: 'm1-premium',
  name: 'M1-A Premium',
  defaults: {
    source: 'local',
    pollIntervalMs: 3000,
    fetchLimit: 100,
    dedupSec: 15,
    maxAgeSec: 180,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    onlyStarred: false,
    minBoostPct: 0,
    showFooter: true,
  },
});
