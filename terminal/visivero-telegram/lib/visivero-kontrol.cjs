'use strict';
// Visivero API'deki 12 bot_id icin hafif (limit=1, aralikli) canli durum kontrolu.
// Kullanim: node lib/visivero-kontrol.cjs

const { createVisiveroClient } = require('./visivero.cjs');
const { formatTrTime } = require('./telegram.cjs');

const ALL_BOTS = [
  'm1',
  'm1-premium',
  '4s',
  '4sniper',
  '1dws',
  'div',
  'fr',
  'v3',
  'hammer',
  'hammer-pro',
  'hammer-pro-plus',
  '1d-hammer-pro',
];
const BOTS = process.argv.slice(2).length ? process.argv.slice(2) : ALL_BOTS;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const client = createVisiveroClient({ timeoutMs: 15000 });
  const now = Date.now();
  console.log(`\nVisivero canli bot kontrolu (${formatTrTime(now)} TR)\n`);

  for (const botId of BOTS) {
    try {
      const res = await client.fetchMessages(botId, { limit: 1 });
      const last = res.messages[res.messages.length - 1];
      if (!last) {
        console.log(`${botId.padEnd(16)} | BOS (0 mesaj)`);
      } else {
        const ageMin = Math.round((now - last.createdMs) / 60000);
        const ageTxt = ageMin < 60
          ? `${ageMin} dk once`
          : ageMin < 1440
            ? `${(ageMin / 60).toFixed(1)} sa once`
            : `${(ageMin / 1440).toFixed(1)} gun once`;
        console.log(
          `${botId.padEnd(16)} | OK | son: ${formatTrTime(last.createdMs)} (${ageTxt.padStart(13)}) | ${last.symbol || '-'}`,
        );
      }
    } catch (err) {
      console.log(`${botId.padEnd(16)} | HATA | ${err.message}`);
    }
    await sleep(500);
  }
  console.log('');
})();
