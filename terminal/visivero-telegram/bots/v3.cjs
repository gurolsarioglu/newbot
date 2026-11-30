'use strict';
// Izole Node sureci: V3 (bot: "v3") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Calistirma: node bots/v3.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: 'v3',
  sourceBotId: 'v3',
  name: 'V3',
  defaults: {
    source: 'local',
    pollIntervalMs: 3000,
    fetchLimit: 100,
    dedupSec: 60,
    maxAgeSec: 180,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    showFooter: true,
  },
});
