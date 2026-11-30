'use strict';
// Izole Node sureci: 1DWS (bot: "1dws") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Calistirma: node bots/1dws.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: '1dws',
  sourceBotId: '1dws',
  name: '1DWS',
  defaults: {
    source: 'local',
    pollIntervalMs: 10000,
    fetchLimit: 100,
    dedupSec: 60,
    maxAgeSec: 900,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    showFooter: true,
  },
});
