'use strict';
// Yerel kaynak (http://127.0.0.1:3200) canli durum ve 8 botun (Hammer haric) akis kontrolu (SALT-OKUNUR).
// Kullanim: node lib/kaynak-kontrol.cjs

const { createLocalFeedClient } = require('./local-feed.cjs');
const { formatTrTime } = require('./telegram.cjs');

const TARGET_BOTS = ['m1', 'm1-premium', '4s', '4sniper', '1dws', 'div', 'fr', 'v3'];

(async () => {
  const client = createLocalFeedClient({ baseUrl: process.env.LOCAL_URL || 'http://127.0.0.1:3200' });
  const now = Date.now();
  try {
    const { status, bots } = await client.fetchStatus();
    const byId = new Map((bots || []).map((b) => [b.id, b]));
    console.log(`\nYerel kaynak kontrolu (${formatTrTime(now)} TR)`);
    console.log(`Sunucu: v${status.version} | Motor: ${status.engine?.ok ? 'AKTIF (' + status.engine.symbols + ' coin, hata=' + status.engine.errors + ')' : 'KAPALI'}\n`);

    for (const id of TARGET_BOTS) {
      const b = byId.get(id);
      if (!b) {
        console.log(`${id.padEnd(12)} | KAYNAKTA YOK`);
        continue;
      }
      const lastTxt = b.last ? formatTrTime(b.last) : 'henuz yok';
      console.log(
        `${id.padEnd(12)} | OK | son 1sa: ${String(b.n1).padStart(4)} | son 24sa: ${String(b.n24).padStart(5)} | son sinyal: ${lastTxt}`,
      );
    }
    console.log('');
  } catch (err) {
    console.error('Yerel kaynaga ulasilamadi:', err.message);
    process.exit(1);
  }
})();
