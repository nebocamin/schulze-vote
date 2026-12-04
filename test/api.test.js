import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../lib/app.js';
import { Store } from '../lib/store.js';

let server;
let base;

before(async () => {
  server = createApp({ store: new Store(null), publicUrl: 'https://vote.example' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

async function call(method, path, body, token) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('kompletter Ablauf: anlegen, beitreten, starten, abstimmen, beenden', async () => {
  const created = await call('POST', '/api/sessions', {
    title: 'Mittagessen',
    options: ['Pizza', 'Sushi', ' pizza ', 'Döner', ''],
    name: 'Anna',
  });
  assert.equal(created.status, 201);
  const { id, token: anna } = created.data;

  let state = (await call('GET', `/api/sessions/${id}`, null, anna)).data;
  assert.deepEqual(state.options, ['Pizza', 'Sushi', 'Döner']);
  assert.equal(state.joinUrl, `https://vote.example/s/${id}`);
  assert.equal(state.me.isCreator, true);

  const ben = (await call('POST', `/api/sessions/${id}/join`, { name: 'Ben' })).data.token;
  const cem = (await call('POST', `/api/sessions/${id}/join`, { name: 'Cem' })).data.token;

  assert.equal((await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[0], [1], [2]] }, ben)).status, 409);
  assert.equal((await call('POST', `/api/sessions/${id}/start`, {}, ben)).status, 403);
  assert.equal((await call('POST', `/api/sessions/${id}/start`, {}, anna)).status, 200);

  assert.equal((await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[0], [0], [2]] }, ben)).status, 400);
  assert.equal((await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[0], [1]] }, ben)).status, 400);
  assert.equal((await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[0], [1], [2]] }, 'falsch')).status, 401);

  await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[1], [0], [2]] }, anna);
  await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[2], [1], [0]] }, ben);
  await call('POST', `/api/sessions/${id}/ballot`, { ranking: [[1, 0], [2]] }, cem);

  state = (await call('GET', `/api/sessions/${id}`, null, cem)).data;
  assert.equal(state.ballotCount, 3);
  assert.equal(state.result, null);
  assert.deepEqual(state.me.ballot, [[0, 1], [2]]);

  assert.equal((await call('POST', `/api/sessions/${id}/close`, {}, anna)).status, 200);
  state = (await call('GET', `/api/sessions/${id}`)).data;
  assert.equal(state.status, 'closed');
  assert.equal(state.me, null);
  assert.deepEqual(state.result.winners, [1]);
  assert.equal(state.result.ballots.length, 3);
  assert.ok(!JSON.stringify(state).includes(anna), 'Tokens dürfen nicht veröffentlicht werden');

  assert.equal((await call('POST', `/api/sessions/${id}/join`, { name: 'Dora' })).status, 409);
});

test('QR-Code und Seitenauslieferung', async () => {
  const { id } = (await call('POST', '/api/sessions', { title: 'T', options: ['a', 'b'], name: 'X' })).data;
  const qr = await fetch(`${base}/api/sessions/${id}/qr.svg`);
  assert.equal(qr.status, 200);
  assert.match(await qr.text(), /<svg/);

  const page = await fetch(`${base}/s/${id}`);
  assert.match(await page.text(), /<main id="app">/);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
  assert.equal((await call('GET', '/api/sessions/NOPE99')).status, 404);
});

test('läuft unter einem Unterpfad aus PUBLIC_URL', async () => {
  const sub = createApp({ store: new Store(null), publicUrl: 'https://vote.example/team/abstimmung/' });
  await new Promise((resolve) => sub.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${sub.address().port}/team/abstimmung`;
  try {
    const res = await fetch(`${root}/api/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'T', options: ['a', 'b'], name: 'X' }),
    });
    const { id, token } = await res.json();
    const state = await (await fetch(`${root}/api/sessions/${id}`, { headers: { authorization: `Bearer ${token}` } })).json();
    assert.equal(state.joinUrl, `https://vote.example/team/abstimmung/s/${id}`);
    assert.equal(state.me.isCreator, true);

    for (const page of [`${root}`, `${root}/`, `${root}/s/${id}`]) {
      assert.match(await (await fetch(page)).text(), /<base href="\/team\/abstimmung\/">/);
    }
    assert.equal((await fetch(`${root}/app.js`)).status, 200);
    assert.equal((await fetch(`${root}/api/sessions/${id}/qr.svg`)).status, 200);
  } finally {
    sub.closeAllConnections();
    sub.close();
  }
});

test('Token im eigenen Header übersteht einen von SSO überschriebenen Authorization-Header', async () => {
  const { id, token } = (await call('POST', '/api/sessions', { title: 'SSO', options: ['a', 'b'], name: 'Lea' })).data;
  const headers = {
    'x-vote-token': token,
    // So setzt YunoHosts SSOwat den Header für angemeldete Benutzer
    authorization: `Basic ${Buffer.from('admin:-').toString('base64')}`,
  };
  const state = await (await fetch(`${base}/api/sessions/${id}`, { headers })).json();
  assert.equal(state.me?.isCreator, true);
  const start = await fetch(`${base}/api/sessions/${id}/start`, { method: 'POST', headers });
  assert.equal(start.status, 200);
});
