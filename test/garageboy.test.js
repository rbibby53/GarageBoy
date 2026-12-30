'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const due = require('../lib/due');
const { createApp, configFromEnv } = require('../server');
const { mockIdp } = require('../dev/mock-idp');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

// Small fetch wrapper with a cookie jar, so one client behaves like one browser.
function client(base) {
  const jar = new Map();
  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(url.startsWith('http') ? url : base + url, {
      method,
      redirect: 'manual',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (/Max-Age=0/.test(c)) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const type = res.headers.get('content-type') || '';
    return { status: res.status, location: res.headers.get('location'), body: type.includes('json') ? await res.json() : await res.text() };
  };
  return { call, jar };
}

test('addMonths clamps to month end', () => {
  assert.equal(due.addMonths('2025-01-31', 1), '2025-02-28');
  assert.equal(due.addMonths('2024-11-15', 3), '2025-02-15');
});

test('itemStatus', () => {
  const oil = { interval_miles: 10000, interval_months: 12 };
  const last = { date: '2026-01-01', odometer: 40000 };
  assert.equal(due.itemStatus(oil, null, 45000, '2026-06-01').status, 'unknown');
  assert.equal(due.itemStatus(oil, last, 45000, '2026-06-01').status, 'ok');
  const soon = due.itemStatus(oil, last, 49200, '2026-06-01');
  assert.equal(soon.status, 'soon');
  assert.equal(soon.miles_left, 800);
  assert.equal(due.itemStatus(oil, last, 50000, '2026-06-01').status, 'overdue');
  assert.equal(due.itemStatus(oil, last, 41000, '2026-12-15').status, 'soon'); // by date
  assert.equal(due.itemStatus(oil, last, 41000, '2027-01-02').status, 'overdue'); // by date
  assert.equal(due.itemStatus({ interval_miles: null, interval_months: 12 }, last, 99999, '2026-06-01').status, 'ok');
});

test('itemStatus in engine hours', () => {
  const oil = { interval_miles: 100, interval_months: null };
  const last = { date: '2026-01-01', odometer: 212.4 };
  const ok = due.itemStatus(oil, last, 250.1, '2026-06-01', 'hr');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.miles_left, 62.3);
  assert.equal(due.itemStatus(oil, last, 305, '2026-06-01', 'hr').status, 'soon'); // 7.4 h left, inside the 10 h window
  assert.equal(due.itemStatus(oil, last, 312.4, '2026-06-01', 'hr').status, 'overdue');
});

test('estimateOdometer uses driving rate', () => {
  const est = due.estimateOdometer([{ date: '2026-01-01', miles: 10000 }, { date: '2026-04-11', miles: 13000 }], '2026-04-21');
  assert.equal(est.miles, 13300);
  assert.equal(due.estimateOdometer([{ date: '2026-01-01', miles: 10000 }], '2026-04-21'), null);
});

test('levels', () => {
  assert.equal(due.levelFor(0), 1);
  assert.equal(due.levelFor(50), 2);
  assert.equal(due.levelFor(199), 2);
  assert.equal(due.xpForLevel(3), 200);
});

test('configFromEnv', () => {
  assert.equal(configFromEnv({}).oidc, undefined);
  assert.throws(() => configFromEnv({ OIDC_ISSUER: 'https://a/' }), /OIDC_CLIENT_ID/);
  const c = configFromEnv({ OIDC_ISSUER: 'https://a/', OIDC_CLIENT_ID: 'x', OIDC_CLIENT_SECRET: 'y', BASE_URL: 'https://g.example/' });
  assert.equal(c.baseUrl, 'https://g.example');
  assert.equal(c.oidc.clientId, 'x');
});

test('API round trip (no sign-in)', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/..%2fserver.js')).status, 404);
  assert.equal((await call('GET', '/auth/login')).status, 404);
  assert.equal((await call('POST', '/api/vehicles', { name: '' })).status, 400);

  const { body: made } = await call('POST', '/api/vehicles', { name: 'RAV4', year: 2019, make: 'Toyota', model: 'RAV4', odometer: 50000 });
  let state = (await call('GET', '/api/state')).body;
  let v = state.vehicles[0];
  assert.equal(state.auth.mode, 'none');
  assert.equal(v.id, made.id);
  assert.equal(v.role, 'owner');
  assert.equal(v.unit, 'mi');
  assert.equal(v.odometer, 50000);
  assert.ok(v.schedule.length >= 8);
  assert.ok(v.schedule.every((s) => s.status === 'unknown'));
  assert.equal((await call('POST', `/api/vehicles/${v.id}/odometer`, { miles: 50000.5 })).status, 400); // miles are whole numbers
  assert.equal((await call('POST', `/api/vehicles/${v.id}/share`, { email: 'a@b.c' })).status, 400); // needs SSO

  const oil = v.schedule.find((s) => s.name.startsWith('OIL'));
  const rot = v.schedule.find((s) => s.name.startsWith('TIRE'));
  const log = await call('POST', `/api/vehicles/${v.id}/logs`, { odometer: 50100, cost: '89.50', item_ids: [oil.id, rot.id], shop: 'DIY' });
  assert.equal(log.status, 200);
  assert.equal((await call('POST', `/api/schedule/${v.schedule[2].id}/baseline`, {})).status, 200);

  state = (await call('GET', '/api/state')).body;
  v = state.vehicles[0];
  assert.equal(v.odometer, 50100);
  assert.equal(v.logs[0].title, 'OIL + FILTER + TIRE ROTATION');
  assert.equal(v.logs[0].cost_cents, 8950);
  assert.equal(v.schedule.find((s) => s.id === oil.id).status, 'ok');
  assert.equal(v.schedule.find((s) => s.id === oil.id).miles_left, 10000);
  assert.equal(v.schedule[2].status, 'ok');
  assert.equal(v.schedule[2].last.source, 'baseline');
  assert.equal(state.xp, 40 + 30 + 5);

  // odometer update pushes the rotation into "soon"
  await call('POST', `/api/vehicles/${v.id}/odometer`, { miles: 54700 });
  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.schedule.find((s) => s.id === rot.id).status, 'soon');

  // edit the record, CSV
  assert.equal((await call('PUT', `/api/logs/${log.body.id}`, { odometer: 50200, title: '=SUM(A1)', item_ids: [oil.id] })).status, 200);
  const csv = await call('GET', `/api/vehicles/${v.id}/logs.csv`);
  assert.match(csv.body, /50200,'=SUM\(A1\)/);

  // backup and restore: restore adds a copy and leaves the original alone
  const backup = (await call('GET', '/api/export')).body;
  assert.equal(backup.vehicles.length, 1);
  assert.equal((await call('POST', '/api/import', { nope: 1 })).status, 400);
  assert.equal((await call('POST', '/api/import', backup)).status, 200);
  state = (await call('GET', '/api/state')).body;
  assert.equal(state.vehicles.length, 2);
  const copy = state.vehicles[1];
  assert.equal(copy.logs.length, 1);
  assert.equal(copy.logs[0].item_ids.length, 1);
  assert.equal(copy.odometer, 54700);
  assert.equal(copy.schedule.find((s) => s.name.startsWith('OIL')).last.odometer, 50200);
  assert.equal(copy.schedule[2].last.source, 'baseline');
  await call('DELETE', `/api/vehicles/${copy.id}`);

  // demo vehicle has a bit of everything
  await call('POST', '/api/demo', {});
  const demo = (await call('GET', '/api/state')).body.vehicles[1];
  const statuses = new Set(demo.schedule.map((s) => s.status));
  for (const s of ['overdue', 'soon', 'ok', 'unknown']) assert.ok(statuses.has(s), `demo has ${s}`);
  assert.ok(demo.estimate.miles > demo.odometer);
  assert.ok(demo.logs.every((l) => l.title));
});

test('DLC packs: boats and off-road track engine hours', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  assert.equal((await call('POST', '/api/vehicles', { name: 'SKIFF', type: 'boat' })).status, 400); // pack is off
  let s = (await call('PUT', '/api/me/settings', { dlc: { boats: true } })).body;
  assert.deepEqual(s.dlc, { boats: true, offroad: false });
  assert.equal((await call('POST', '/api/vehicles', { name: 'QUAD', type: 'offroad' })).status, 400);
  s = (await call('PUT', '/api/me/settings', { dlc: { offroad: true } })).body;
  assert.deepEqual(s.dlc, { boats: true, offroad: true });

  await call('POST', '/api/vehicles', { name: 'SKIFF', type: 'boat', odometer: '212.4' });
  await call('POST', '/api/vehicles', { name: 'QUAD', type: 'offroad', unit: 'mi', odometer: 1200 });
  const [boat, quad] = (await call('GET', '/api/state')).body.vehicles;
  assert.equal(boat.unit, 'hr');
  assert.equal(boat.odometer, 212.4);
  const oil = boat.schedule.find((x) => x.name === 'ENGINE OIL + FILTER');
  assert.equal(oil.interval_miles, 100);
  assert.ok(boat.schedule.some((x) => x.name === 'WATER PUMP IMPELLER'));
  assert.equal(quad.unit, 'mi');
  assert.equal(quad.schedule.find((x) => x.name === 'ENGINE OIL + FILTER').interval_miles, 500); // hours x 10

  await call('POST', `/api/vehicles/${boat.id}/logs`, { odometer: 215.5, item_ids: [oil.id] });
  await call('POST', `/api/vehicles/${boat.id}/odometer`, { miles: 250.1 });
  const after = (await call('GET', '/api/state')).body.vehicles[0];
  const st = after.schedule.find((x) => x.id === oil.id);
  assert.equal(st.due_miles, 315.5);
  assert.equal(st.miles_left, 65.4);
  assert.equal(st.status, 'ok');
});

// ---- sign-in with a stand-in identity provider ------------------------------

test('SSO sign-in, multiple users, shared vehicles', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  // reserve the app's port first: BASE_URL has to be known up front
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', {
    baseUrl: appBase,
    oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb-client', clientSecret: 'shh' },
  });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });

  async function signIn(person) {
    const c = client(appBase);
    idp.person = person;
    const a = await c.call('GET', '/auth/login');
    assert.equal(a.status, 302);
    const b = await c.call('GET', a.location); // the provider sends the browser back with a code
    const done = await c.call('GET', b.location);
    return { ...c, done };
  }

  const anon = client(appBase);
  assert.equal((await anon.call('GET', '/api/state')).status, 401);
  assert.equal((await anon.call('GET', '/')).status, 200); // the login screen itself is public

  const bibby = await signIn({ sub: 'u-1', email: 'Bibby@Example.com', name: 'Bibby' });
  assert.equal(bibby.done.status, 302);
  assert.equal(bibby.done.location, '/');
  let st = (await bibby.call('GET', '/api/state')).body;
  assert.equal(st.auth.mode, 'oidc');
  assert.equal(st.me.name, 'Bibby');
  assert.equal(st.me.email, 'bibby@example.com');

  const { body: car } = await bibby.call('POST', '/api/vehicles', { name: 'RAV4', odometer: 50000 });
  // invite someone who has never signed in, and they get the vehicle on first login
  assert.deepEqual((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email: 'Sam@Example.com' })).body, { status: 'invited' });
  assert.deepEqual((await bibby.call('GET', '/api/state')).body.vehicles[0].invites, ['sam@example.com']);

  const sam = await signIn({ sub: 'u-2', email: 'sam@example.com', preferred_username: 'sam' });
  st = (await sam.call('GET', '/api/state')).body;
  assert.equal(st.me.name, 'sam');
  assert.equal(st.vehicles.length, 1);
  assert.equal(st.vehicles[0].role, 'member');
  assert.deepEqual(st.vehicles[0].invites, []);
  assert.equal(st.vehicles[0].members.length, 2);

  // a member can log work and readings, but not rename, delete or re-share
  const item = st.vehicles[0].schedule[0];
  assert.equal((await sam.call('POST', `/api/vehicles/${car.id}/logs`, { odometer: 50500, item_ids: [item.id] })).status, 200);
  assert.equal((await sam.call('PUT', `/api/vehicles/${car.id}`, { name: 'MINE NOW' })).status, 403);
  assert.equal((await sam.call('DELETE', `/api/vehicles/${car.id}`)).status, 403);
  assert.equal((await sam.call('POST', `/api/vehicles/${car.id}/share`, { email: 'x@example.com' })).status, 403);
  st = (await bibby.call('GET', '/api/state')).body;
  assert.equal(st.vehicles[0].logs[0].by, 'sam');
  assert.equal(st.xp, 5); // XP goes to whoever did the logging
  assert.equal((await sam.call('GET', '/api/state')).body.xp, 55);

  // a third user sees nothing and cannot reach the vehicle by id
  const pat = await signIn({ sub: 'u-3', email: 'pat@example.com', name: 'Pat' });
  assert.equal((await pat.call('GET', '/api/state')).body.vehicles.length, 0);
  assert.equal((await pat.call('POST', `/api/vehicles/${car.id}/odometer`, { miles: 60000 })).status, 404);
  assert.equal((await pat.call('PUT', `/api/schedule/${item.id}`, { name: 'HAX' })).status, 404);
  assert.equal((await pat.call('DELETE', `/api/logs/${st.vehicles[0].logs[0].id}`)).status, 404);
  assert.equal((await pat.call('GET', `/api/vehicles/${car.id}/logs.csv`)).status, 404);
  // sharing with someone who already has an account adds them right away
  assert.deepEqual((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email: 'pat@example.com' })).body, { status: 'added' });
  assert.equal((await pat.call('GET', '/api/state')).body.vehicles.length, 1);
  // owner removes Pat; Sam leaves on their own
  const patId = (await pat.call('GET', '/api/state')).body.me.id;
  assert.equal((await sam.call('POST', `/api/vehicles/${car.id}/unshare`, { user_id: patId })).status, 403);
  await bibby.call('POST', `/api/vehicles/${car.id}/unshare`, { user_id: patId });
  assert.equal((await pat.call('GET', '/api/state')).body.vehicles.length, 0);
  const samId = (await sam.call('GET', '/api/state')).body.me.id;
  await sam.call('POST', `/api/vehicles/${car.id}/unshare`, { user_id: samId });
  assert.equal((await sam.call('GET', '/api/state')).body.vehicles.length, 0);
  assert.equal((await bibby.call('GET', '/api/state')).body.vehicles[0].members.length, 1);

  // signing in again is the same account
  const again = await signIn({ sub: 'u-1', email: 'bibby@example.com', name: 'Bibby' });
  assert.equal((await again.call('GET', '/api/state')).body.vehicles.length, 1);

  // sign out
  assert.equal((await bibby.call('POST', '/auth/logout', {})).status, 200);
  assert.equal((await bibby.call('GET', '/api/state')).status, 401);

  // a callback in a different browser than the one that started the login is refused
  idp.person = { sub: 'u-9', email: 'evil@example.com' };
  const victim = client(appBase), attacker = client(appBase);
  const a = await attacker.call('GET', '/auth/login');
  const b = await attacker.call('GET', a.location);
  assert.equal((await victim.call('GET', b.location)).status, 400);
  assert.equal((await victim.call('GET', '/api/state')).status, 401);

  // a token with a bad signature is refused
  idp.tamper = true;
  const forged = await signIn({ sub: 'u-1', email: 'bibby@example.com', name: 'Bibby' });
  assert.equal(forged.done.status, 400);
  assert.match(forged.done.body, /signature/);
  assert.equal((await forged.call('GET', '/api/state')).status, 401);
});

test('first person to sign in inherits data made before SSO was turned on', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-'));
  const dbPath = path.join(dir, 'gb.db');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const solo = createApp(dbPath);
  const soloBase = await listen(solo);
  const c = client(soloBase);
  await c.call('PUT', '/api/me/settings', { dlc: { boats: true } });
  await c.call('POST', '/api/vehicles', { name: 'OLD RAV4', odometer: 1000 });
  await new Promise((r) => solo.close(r));

  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(dbPath, { baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });

  const signIn = async (person) => {
    const u = client(appBase);
    idp.person = person;
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    await u.call('GET', b.location);
    return u;
  };
  const first = await signIn({ sub: 'a', email: 'a@example.com', name: 'A' });
  const st = (await first.call('GET', '/api/state')).body;
  assert.equal(st.vehicles.length, 1);
  assert.equal(st.vehicles[0].role, 'owner');
  assert.equal(st.xp, 5);
  assert.equal(st.settings.dlc.boats, true);
  const second = await signIn({ sub: 'b', email: 'b@example.com', name: 'B' });
  assert.equal((await second.call('GET', '/api/state')).body.vehicles.length, 0);
});
