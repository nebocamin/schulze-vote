import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, lanAddress } from './lib/app.js';
import { Store } from './lib/store.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'sessions.json');

const store = new Store(DATA_FILE);
await store.load();

const server = createApp({ store, publicUrl: process.env.PUBLIC_URL });
server.listen(PORT, HOST, () => {
  const ip = lanAddress();
  console.log('Schulze-Abstimmung läuft:');
  console.log(`  lokal:    http://localhost:${PORT}`);
  if (ip) console.log(`  im WLAN:  http://${ip}:${PORT}`);
  if (process.env.PUBLIC_URL) console.log(`  öffentlich: ${process.env.PUBLIC_URL}`);
});

async function shutdown() {
  await store.flush().catch((err) => console.error(err));
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
