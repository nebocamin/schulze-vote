import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { HttpError } from './store.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MAX_BODY = 32 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
};

/** Bevorzugte LAN-IPv4-Adresse, damit QR-Codes nicht auf "localhost" zeigen. */
export function lanAddress() {
  const candidates = Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  return candidates.find((a) => a.startsWith('192.168.')) ?? candidates.find((a) => a.startsWith('10.')) ?? candidates[0];
}

export function createApp({ store, publicUrl } = {}) {
  // Liegt die App unter einem Unterpfad (z. B. https://example.org/abstimmung), kommt er aus PUBLIC_URL.
  const basePath = publicUrl ? new URL(publicUrl).pathname.replace(/\/+$/, '') : '';
  const subscribers = new Map();

  function notify(id) {
    for (const res of subscribers.get(id) ?? []) res.write('event: update\ndata: {}\n\n');
  }

  function baseUrl(req) {
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim();
    let host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost');
    const local = host.match(/^(?:localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i);
    if (local) {
      const ip = lanAddress();
      if (ip) host = ip + (local[1] ?? '');
    }
    return `${proto}://${host}`;
  }

  const joinUrl = (req, id) => `${baseUrl(req)}/s/${id}`;

  // Eigener Header statt "Authorization": Single-Sign-On-Proxys wie YunoHosts SSOwat
  // überschreiben "Authorization" bei angemeldeten Benutzern mit ihren eigenen Daten.
  function token(req) {
    const own = req.headers['x-vote-token'];
    if (typeof own === 'string' && own.trim()) return own.trim();
    const match = String(req.headers.authorization ?? '').match(/^Bearer\s+(\S+)$/i);
    return match?.[1];
  }

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw new HttpError(413, 'Anfrage zu groß.');
      chunks.push(chunk);
    }
    if (chunks.length === 0) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'Ungültige Anfrage.');
    }
  }

  function send(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  }

  function sendJson(res, status, data) {
    send(res, status, JSON.stringify(data), {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
  }

  const SID = '([A-Za-z0-9]{4,12})';
  const routes = [
    ['POST', '^/api/sessions$', async (req, res) => {
      const { session, participant } = store.create(await readJson(req));
      sendJson(res, 201, { id: session.id, token: participant.token });
    }],
    ['GET', `^/api/sessions/${SID}$`, async (req, res, id) => {
      const session = store.get(id);
      sendJson(res, 200, store.view(session, store.participant(session, token(req)), joinUrl(req, session.id)));
    }],
    ['POST', `^/api/sessions/${SID}/join$`, async (req, res, id) => {
      const session = store.get(id);
      const participant = store.join(session, await readJson(req));
      notify(session.id);
      sendJson(res, 201, { token: participant.token });
    }],
    ['POST', `^/api/sessions/${SID}/start$`, async (req, res, id) => {
      const session = store.get(id);
      store.start(session, store.participant(session, token(req)));
      notify(session.id);
      sendJson(res, 200, { ok: true });
    }],
    ['POST', `^/api/sessions/${SID}/ballot$`, async (req, res, id) => {
      const session = store.get(id);
      const body = await readJson(req);
      store.vote(session, store.participant(session, token(req)), body.ranking);
      notify(session.id);
      sendJson(res, 200, { ok: true });
    }],
    ['POST', `^/api/sessions/${SID}/close$`, async (req, res, id) => {
      const session = store.get(id);
      store.close(session, store.participant(session, token(req)));
      notify(session.id);
      sendJson(res, 200, { ok: true });
    }],
    ['GET', `^/api/sessions/${SID}/qr\\.svg$`, async (req, res, id) => {
      const session = store.get(id);
      const svg = await QRCode.toString(joinUrl(req, session.id), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      send(res, 200, svg, { 'content-type': 'image/svg+xml', 'cache-control': 'no-cache' });
    }],
    ['GET', `^/api/sessions/${SID}/events$`, async (req, res, id) => {
      const session = store.get(id);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      let set = subscribers.get(session.id);
      if (!set) subscribers.set(session.id, (set = new Set()));
      set.add(res);
      const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(heartbeat);
        set.delete(res);
        if (set.size === 0) subscribers.delete(session.id);
      });
    }],
  ].map(([method, pattern, handler]) => [method, new RegExp(pattern), handler]);

  async function serveStatic(res, pathname) {
    const file = pathname === '/' || /^\/s\/[A-Za-z0-9]+\/?$/.test(pathname) ? 'index.html' : pathname.slice(1);
    const full = path.normalize(path.join(PUBLIC_DIR, file));
    if (!full.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Nicht gefunden');
    try {
      let data = await readFile(full);
      if (file === 'index.html') data = data.toString('utf8').replace('<base href="/">', `<base href="${basePath}/">`);
      send(res, 200, data, {
        'content-type': MIME[path.extname(full)] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
      });
    } catch {
      send(res, 404, 'Nicht gefunden', { 'content-type': 'text/plain; charset=utf-8' });
    }
  }

  return http.createServer(async (req, res) => {
    try {
      let { pathname } = new URL(req.url, 'http://localhost');
      if (basePath && (pathname === basePath || pathname.startsWith(`${basePath}/`))) {
        pathname = pathname.slice(basePath.length) || '/';
      }
      if (pathname.startsWith('/api/')) {
        const pathMatches = routes.filter(([, re]) => re.test(pathname));
        const route = pathMatches.find(([method]) => method === req.method);
        if (!route) throw new HttpError(pathMatches.length ? 405 : 404, 'Nicht gefunden.');
        const [, re, handler] = route;
        await handler(req, res, ...pathname.match(re).slice(1));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Methode nicht erlaubt.');
      await serveStatic(res, pathname);
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      if (res.headersSent) return res.end();
      sendJson(res, err.status ?? 500, { error: err instanceof HttpError ? err.message : 'Interner Fehler.' });
    }
  });
}
