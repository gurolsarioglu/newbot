'use strict';
// Izole Node sureci: FR (bot: "fr") -> Telegram botu.
// Kaynak: yerel http://127.0.0.1:3200/api/messages (salt-okunur).
// Not: 10 dk'lik "FR scan" taramalarini susturmak isterseniz ayarlar/fr.json icine "ignoreStrategies": ["FR scan"] yazabilirsiniz.
// Calistirma: node bots/fr.cjs [--test] [--dry-run] [--gonder-son]

const { runCli } = require('../lib/runner.cjs');

runCli({
  key: 'fr',
  sourceBotId: 'fr',
  name: 'FR',
  defaults: {
    source: 'local',
    pollIntervalMs: 5000,
    fetchLimit: 100,
    dedupSec: 60,
    maxAgeSec: 300,
    minSendIntervalMs: 1100,
    maxQueueSize: 60,
    ignoreStrategies: [],
    showFooter: true,
  },
});
