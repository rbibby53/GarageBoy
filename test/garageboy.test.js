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

  // hand the vehicle over: the new owner can rename it, the old one no longer can
  await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email: 'pat@example.com' });
  assert.equal((await pat.call('POST', `/api/vehicles/${car.id}/transfer`, { user_id: patId })).status, 403);
  assert.equal((await bibby.call('POST', `/api/vehicles/${car.id}/transfer`, { user_id: samId })).status, 400); // not a member
  assert.equal((await bibby.call('POST', `/api/vehicles/${car.id}/transfer`, { user_id: patId })).status, 200);
  assert.equal((await pat.call('PUT', `/api/vehicles/${car.id}`, { name: 'PATS RAV4' })).status, 200);
  assert.equal((await bibby.call('PUT', `/api/vehicles/${car.id}`, { name: 'NOPE' })).status, 403);
  const bibbyId = (await bibby.call('GET', '/api/state')).body.me.id;
  assert.equal((await pat.call('POST', `/api/vehicles/${car.id}/transfer`, { user_id: bibbyId })).status, 200);
  await bibby.call('POST', `/api/vehicles/${car.id}/unshare`, { user_id: patId });

  // read-only API token: works for the summary, refused everywhere else
  const { token } = (await bibby.call('POST', '/api/me/token', {})).body;
  const bot = client(appBase);
  const sum = await bot.call('GET', '/api/summary', null, { Authorization: `Bearer ${token}` });
  assert.equal(sum.status, 200);
  assert.equal(sum.body.vehicles[0].name, 'PATS RAV4');
  assert.equal((await bot.call('GET', '/api/state', null, { Authorization: `Bearer ${token}` })).status, 403);
  assert.equal((await bot.call('DELETE', `/api/vehicles/${car.id}`, null, { Authorization: `Bearer ${token}` })).status, 403);
  assert.equal((await bot.call('GET', '/api/summary', null, { Authorization: 'Bearer gb_wrong' })).status, 401);
  await bibby.call('DELETE', '/api/me/token');
  assert.equal((await bot.call('GET', '/api/summary', null, { Authorization: `Bearer ${token}` })).status, 401);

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

test('OIDC_ALLOWED_GROUP keeps everyone else out', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh', allowedGroup: 'garage' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (person) => {
    const u = client(appBase);
    idp.person = person;
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    return { ...u, done: await u.call('GET', b.location) };
  };
  const out = await signIn({ sub: 'a', email: 'a@example.com', groups: ['users'] });
  assert.equal(out.done.status, 403);
  assert.equal((await out.call('GET', '/api/state')).status, 401);
  const none = await signIn({ sub: 'b', email: 'b@example.com' });
  assert.equal(none.done.status, 403);
  const ok = await signIn({ sub: 'c', email: 'c@example.com', groups: ['users', 'garage'] });
  assert.equal(ok.done.status, 302);
  assert.equal((await ok.call('GET', '/api/state')).status, 200);
});

test('fuel log, glovebox, attachments, trophies, kilometres', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-files-'));
  t.after(() => fs.rmSync(filesDir, { recursive: true, force: true }));
  const server = createApp(':memory:', { filesDir });
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const state = async () => (await call('GET', '/api/state')).body;

  // kilometres: the car schedule is converted, and so is the due-soon window
  const { body: km } = await call('POST', '/api/vehicles', { name: 'KM CAR', unit: 'km', style: 'truck', odometer: 80000 });
  assert.equal((await call('POST', '/api/vehicles', { name: 'X', unit: 'hr' })).status, 400); // cars are not tracked in hours
  let v = (await state()).vehicles[0];
  assert.equal(v.unit, 'km');
  assert.equal(v.style, 'truck');
  assert.equal(v.schedule.find((s) => s.name === 'OIL + FILTER').interval_miles, 16000);

  // fuel: economy is worked out between full tanks, partial fills are folded into the next full one
  await call('POST', `/api/vehicles/${km.id}/fuel`, { odometer: 80100, volume: 40, cost: 70 });
  await call('POST', `/api/vehicles/${km.id}/fuel`, { odometer: 80400, volume: 20, cost: 35, full: false });
  const f3 = await call('POST', `/api/vehicles/${km.id}/fuel`, { odometer: 80700, volume: 22, cost: 40 });
  assert.equal((await call('POST', `/api/vehicles/${km.id}/fuel`, { odometer: 80800, volume: 0 })).status, 400);
  v = (await state()).vehicles[0];
  assert.equal(v.odometer, 80700);
  assert.equal(v.fuel.volume_unit, 'L');
  assert.equal(v.fuel.entries.length, 3);
  assert.equal(v.fuel.entries[0].economy, 7); // 42 L over 600 km = 7.0 L/100km
  assert.equal(v.fuel.entries[1].economy, null);
  assert.equal(v.fuel.average, 7);
  assert.equal(v.fuel.total_cents, 14500);
  assert.equal(v.readings.filter((r) => r.fuel_id).length, 3);
  await call('DELETE', `/api/fuel/${f3.body.id}`);
  v = (await state()).vehicles[0];
  assert.equal(v.odometer, 80400); // its reading went with it
  assert.equal(v.fuel.average, null);

  // MPG for a car in miles
  const { body: mi } = await call('POST', '/api/vehicles', { name: 'MI CAR', odometer: 1000 });
  await call('POST', `/api/vehicles/${mi.id}/fuel`, { odometer: 1000, volume: 10 });
  await call('POST', `/api/vehicles/${mi.id}/fuel`, { odometer: 1300, volume: 10 });
  assert.equal((await state()).vehicles[1].fuel.average, 30);

  // glovebox specs
  const spec = await call('POST', `/api/vehicles/${km.id}/specs`, { label: 'oil type', value: '0W-20' });
  await call('PUT', `/api/specs/${spec.body.id}`, { label: 'Oil type', value: '0W-20 synthetic' });
  v = (await state()).vehicles[0];
  assert.deepEqual(v.specs.map((s) => [s.label, s.value]), [['OIL TYPE', '0W-20 synthetic']]);
  await call('DELETE', `/api/specs/${spec.body.id}`);

  // renewal dates: a repeating one rolls forward, a one-off goes away
  const today = (await state()).today;
  const tag = await call('POST', `/api/vehicles/${km.id}/dates`, { name: 'TAG RENEWAL', due_date: due.addDays(today, -3), repeat_months: 12 });
  const once = await call('POST', `/api/vehicles/${km.id}/dates`, { name: 'EMISSIONS', due_date: due.addDays(today, 10) });
  assert.equal((await call('POST', `/api/vehicles/${km.id}/dates`, { name: 'BAD', due_date: 'soon' })).status, 400);
  v = (await state()).vehicles[0];
  assert.deepEqual(v.dates.map((d) => d.status), ['overdue', 'soon']);
  const rolled = (await call('POST', `/api/dates/${tag.body.id}/done`, {})).body.next;
  assert.equal(rolled, due.addMonths(due.addDays(today, -3), 12));
  await call('POST', `/api/dates/${once.body.id}/done`, {});
  v = (await state()).vehicles[0];
  assert.deepEqual(v.dates.map((d) => [d.name, d.status]), [['TAG RENEWAL', 'ok']]);

  // attachments
  const log = await call('POST', `/api/vehicles/${km.id}/logs`, { odometer: 80500, title: 'BRAKES' });
  const upload = (type, bytes, name = 'receipt 1.jpg') => fetch(`${base}/api/logs/${log.body.id}/attachments`, {
    method: 'POST', headers: { 'Content-Type': type, ...(name ? { 'X-Filename': encodeURIComponent(name) } : {}) }, body: bytes,
  });
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  assert.equal((await upload('text/html', '<script>1</script>')).status, 415);
  assert.equal((await upload('image/jpeg', jpg, null)).status, 400); // no filename header
  assert.equal((await upload('image/jpeg', Buffer.alloc(11 * 1024 * 1024))).status, 413);
  const up = await upload('image/jpeg', jpg, '../../etc/pass"wd.jpg');
  assert.equal(up.status, 200);
  const fileId = (await up.json()).id;
  v = (await state()).vehicles[0];
  assert.equal(v.logs[0].attachments.length, 1);
  assert.equal(v.logs[0].attachments[0].filename, '.._.._etc_pass_wd.jpg');
  const got = await fetch(`${base}/api/attachments/${fileId}`);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  assert.match(got.headers.get('content-disposition'), /^inline/);
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), jpg);
  assert.deepEqual(fs.readdirSync(filesDir), [String(fileId)]);
  const pdf = await upload('application/pdf', Buffer.from('%PDF-1.4'), 'invoice.pdf');
  const pdfGot = await fetch(`${base}/api/attachments/${(await pdf.json()).id}`);
  assert.match(pdfGot.headers.get('content-disposition'), /^attachment/);
  await call('DELETE', `/api/attachments/${fileId}`);
  await call('DELETE', `/api/logs/${log.body.id}`); // takes the PDF with it
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(fs.readdirSync(filesDir), []);

  // trophies and the summary
  await call('POST', `/api/vehicles/${km.id}/logs`, { odometer: 80400, title: 'WASH' });
  const st = await state();
  const trophy = (id) => st.trophies.find((x) => x.id === id);
  assert.equal(trophy('first-wrench').earned, true);
  assert.equal(trophy('regular').earned, false);
  assert.equal(trophy('regular').have, 1);
  assert.equal(trophy('captain').earned, false);
  const sum = (await call('GET', '/api/summary')).body;
  assert.equal(sum.vehicles.length, 2);
  assert.equal(sum.vehicles[0].meter, 80400);
  assert.equal(sum.vehicles[1].fuel_economy, 30);

  // backup round trip carries fuel, specs, dates and style
  await call('POST', `/api/vehicles/${km.id}/specs`, { label: 'TIRE SIZE', value: '225/65R17' });
  const backup = (await call('GET', '/api/export')).body;
  await call('POST', '/api/import', { ...backup, vehicles: [backup.vehicles[0]] });
  const copy = (await state()).vehicles[2];
  assert.equal(copy.style, 'truck');
  assert.equal(copy.fuel.entries.length, 2);
  assert.equal(copy.specs[0].value, '225/65R17');
  assert.equal(copy.dates[0].name, 'TAG RENEWAL');
  assert.equal(copy.odometer, 80400);
});

test('reminders through ntfy and NHTSA lookups', async (t) => {
  const sent = [];
  const nhtsa = { recalls: [{ NHTSACampaignNumber: '20V682000', Component: 'FUEL SYSTEM', Summary: 'Pump may fail.', Remedy: 'Dealer replaces it.', parkIt: false }] };
  // stands in for both outside services
  const fakeFetch = async (url, init = {}) => {
    const u = new URL(url);
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.hostname === 'ntfy.test') { sent.push({ topic: u.pathname.slice(1), title: init.headers.Title, auth: init.headers.Authorization, priority: init.headers.Priority, body: init.body }); return json({}); }
    if (u.hostname === 'vpic.nhtsa.dot.gov') return json({ Results: [{ ModelYear: '2019', Make: 'TOYOTA', Model: 'RAV4', Trim: 'XLE' }] });
    if (u.hostname === 'api.nhtsa.gov') {
      assert.equal(u.searchParams.get('modelYear'), '2019');
      return json({ Count: nhtsa.recalls.length, results: nhtsa.recalls });
    }
    throw new Error('unexpected fetch ' + url);
  };
  const server = createApp(':memory:', { fetch: fakeFetch, ntfy: { url: 'https://ntfy.test/', token: 'tk_1' }, notifyHour: 8, baseUrl: 'https://garage.test' });
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  // VIN decode
  assert.equal((await call('POST', '/api/vin/decode', { vin: 'TOOSHORT' })).status, 400);
  assert.deepEqual((await call('POST', '/api/vin/decode', { vin: '2t3p1rfv8kw000000' })).body, { year: 2019, make: 'TOYOTA', model: 'RAV4', trim: 'XLE' });

  await call('POST', '/api/demo', {});
  let v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal((await call('GET', '/api/state')).body.features.reminders, true);

  // nothing goes out until the person opts in with a topic
  assert.deepEqual(await server.reminders.run(), { sent: 0 });
  assert.equal((await call('PUT', '/api/me/settings', { notify: { topic: 'bad topic!', enabled: true } })).status, 400);
  assert.equal((await call('POST', '/api/me/notify/test', {})).status, 400);
  await call('PUT', '/api/me/settings', { notify: { topic: 'garage-bibby', enabled: true } });
  assert.equal((await call('POST', '/api/me/notify/test', {})).status, 200);
  assert.equal(sent.pop().topic, 'garage-bibby');

  // first run lists everything due; a second run has nothing new to say
  assert.deepEqual(await server.reminders.run(), { sent: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].auth, 'Bearer tk_1');
  assert.equal(sent[0].priority, '4');
  assert.match(sent[0].body, /RAV4: TIRE ROTATION is overdue/);
  assert.match(sent[0].body, /RAV4: OIL \+ FILTER is due soon/);
  assert.deepEqual(await server.reminders.run(), { sent: 0 });

  // something newly due is announced on its own
  const today = (await call('GET', '/api/state')).body.today;
  await call('POST', `/api/vehicles/${v.id}/dates`, { name: 'TAG RENEWAL', due_date: due.addDays(today, 5) });
  await server.reminders.run();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body, `RAV4: TAG RENEWAL is due ${due.addDays(today, 5)}`);
  assert.equal(sent[1].priority, '3');

  // recalls: check, appear as open, mark done, and a recall is a reminder too
  assert.deepEqual((await call('POST', `/api/vehicles/${v.id}/recalls/check`, {})).body, { count: 1 });
  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.recall.open, 1);
  assert.equal(v.recall.items[0].id, '20V682000');
  assert.equal(v.recalls, undefined);
  await server.reminders.run();
  assert.match(sent[2].body, /recall 20V682000/);
  await call('POST', `/api/vehicles/${v.id}/recalls/done`, { id: '20V682000' });
  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.recall.open, 0);
  assert.equal(v.recall.items[0].done, true);

  // the daily tick fires once per day, and not before the configured hour
  const at = (h) => { const d = new Date(); d.setHours(h, 0, 0, 0); return d; };
  assert.equal(await server.reminders.tick(at(6)), false);
  assert.equal(await server.reminders.tick(at(9)), true);
  assert.equal(await server.reminders.tick(at(10)), false);

  // a vehicle without year/make/model cannot be checked
  const { body: bare } = await call('POST', '/api/vehicles', { name: 'MYSTERY' });
  assert.equal((await call('POST', `/api/vehicles/${bare.id}/recalls/check`, {})).status, 400);
});

test('nickname and first name come from the identity provider; your own choice wins', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh' } });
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
  const me = async (u) => (await u.call('GET', '/api/state')).body.me;

  const ryan = await signIn({ sub: 'r', email: 'r@example.com', name: 'Ryan Bibby', given_name: 'Ryan', preferred_username: 'rbibby', nickname: 'Bibby' });
  assert.deepEqual([(await me(ryan)).first, (await me(ryan)).nickname, (await me(ryan)).call_me], ['Ryan', 'Bibby', 'Bibby']);

  // a provider that just repeats the login name as the nickname: fall back to the first name
  const sam = await signIn({ sub: 's', email: 's@example.com', name: 'Sam Stone', preferred_username: 'sstone', nickname: 'sstone' });
  assert.deepEqual([(await me(sam)).first, (await me(sam)).nickname, (await me(sam)).call_me], ['Sam', '', 'Sam']);

  await ryan.call('PUT', '/api/me/settings', { call_me: 'Boss' });
  assert.equal((await me(ryan)).call_me, 'Boss');
  await ryan.call('PUT', '/api/me/settings', { call_me: '' });
  assert.equal((await me(ryan)).call_me, 'Bibby');

  // the owner's real first name travels with a shared vehicle
  const car = (await ryan.call('POST', '/api/vehicles', { name: 'RAV4', style: 'wagon' })).body;
  await ryan.call('POST', `/api/vehicles/${car.id}/share`, { email: 's@example.com' });
  const shared = (await sam.call('GET', '/api/state')).body.vehicles[0];
  assert.equal(shared.members.find((m) => m.role === 'owner').first, 'Ryan');
  assert.equal(shared.style, 'wagon');

  // styles are checked against the vehicle type
  await ryan.call('PUT', `/api/vehicles/${car.id}`, { name: 'RAV4', style: 'pontoon' });
  assert.equal((await ryan.call('GET', '/api/state')).body.vehicles[0].style, 'suv');
});

test('daily backups, pruning, and a snapshot before a schema upgrade', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbFile = path.join(dir, 'garageboy.db'), backups = path.join(dir, 'backups');
  const close = (srv) => new Promise((r) => srv.close(r));

  let server = createApp(dbFile, { backupKeep: 2 });
  const base = await listen(server);
  const { call } = client(base);
  await call('POST', '/api/vehicles', { name: 'KEEPER', odometer: 1234 });
  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.equal(fs.existsSync(backups), false); // a brand-new database is not "upgraded"

  // old snapshots get pruned, today's is written once
  for (const d of ['2020-01-01', '2020-01-02', '2020-01-03']) fs.mkdirSync(backups, { recursive: true }), fs.writeFileSync(path.join(backups, `garageboy-${d}.db`), 'old');
  fs.writeFileSync(path.join(backups, 'notes.txt'), 'mine');
  const file = server.backup();
  assert.equal(path.basename(file), `garageboy-${due.today()}.db`);
  assert.equal(server.backup(), null);
  assert.deepEqual(fs.readdirSync(backups).sort(), ['garageboy-2020-01-03.db', path.basename(file), 'notes.txt'].sort());

  // the snapshot is a complete, readable database
  const copy = new DatabaseSync(file);
  assert.equal(copy.prepare('SELECT name FROM vehicles').get().name, 'KEEPER');
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  copy.close();
  await close(server);

  // wind the schema back one version; opening it again snapshots first, then upgrades
  const raw = new DatabaseSync(dbFile);
  raw.exec('DROP TABLE directory_users; ALTER TABLE users DROP COLUMN avatar; ALTER TABLE users DROP COLUMN dir_uid; ALTER TABLE sessions DROP COLUMN sid; ALTER TABLE odometer_readings DROP COLUMN source; ALTER TABLE vehicle_members DROP COLUMN perms; ALTER TABLE vehicle_invites DROP COLUMN perms; ALTER TABLE users DROP COLUMN admin; DROP TABLE admin_log; ALTER TABLE vehicle_invites DROP COLUMN dir_uid; ALTER TABLE vehicle_dates DROP COLUMN day; DROP TABLE seen_entries; ' +
    ['devices', 'seen', 'pending', 'state', 'codes', 'trips', 'events', 'requests'].map((x) => `DROP TABLE obd_${x};`).join(' ') + ' PRAGMA user_version = 4;');
  raw.close();
  server = createApp(dbFile, { backupKeep: 0 });
  const base2 = await listen(server);
  assert.equal(fs.existsSync(path.join(backups, 'garageboy-before-v14.db')), true);
  assert.equal((await client(base2).call('GET', '/api/state')).body.vehicles[0].name, 'KEEPER');
  assert.equal(server.backup(), null); // turned off
  await close(server);
});

test('player sprites: saved per person and shown to the people you share with', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  assert.equal((await call('GET', '/api/state')).body.me.avatar, null);
  const look = { skin: 2, hair: 3, hair_color: 6, shirt: 7, extra: 4 };
  assert.deepEqual((await call('PUT', '/api/me/avatar', look)).body, { avatar: look });
  assert.equal((await call('PUT', '/api/me/avatar', { ...look, hair: 7 })).status, 400);
  assert.equal((await call('PUT', '/api/me/avatar', { skin: 1 })).status, 400);
  await call('POST', '/api/vehicles', { name: 'RAV4', odometer: 10 });
  const { body: st } = await call('GET', '/api/state');
  assert.deepEqual(st.me.avatar, look);
  assert.deepEqual(st.vehicles[0].members[0].avatar, look);
  await call('POST', `/api/vehicles/${st.vehicles[0].id}/logs`, { odometer: 20, title: 'OIL' });
  assert.equal((await call('GET', '/api/state')).body.vehicles[0].logs[0].by_id, st.me.id);
  assert.equal((await call('GET', '/api/directory')).body.enabled, false);
});

test('authentik directory: share with people before they sign in, and end access when they leave', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const person = (uid, name, extra = {}) => ({ uid, username: name.toLowerCase(), name, email: `${name.toLowerCase()}@example.com`, groups: ['garage'], ...extra });
  idp.people = [
    person('u-1', 'Bibby'), person('u-2', 'Sam'), person('u-3', 'Pat'), person('u-4', 'Noemail', { email: '' }),
    person('u-5', 'Outsider', { groups: ['users'] }), person('u-6', 'Gone', { is_active: false }),
    person('u-7', 'Robot', { type: 'service_account' }), person('u-8', 'Lee'),
  ];
  const cfg = () => configFromEnv({
    BASE_URL: appBase, OIDC_ISSUER: idp.base + '/application/o/garageboy/', OIDC_CLIENT_ID: 'gb', OIDC_CLIENT_SECRET: 'shh',
    OIDC_ALLOWED_GROUP: 'garage', AUTHENTIK_TOKEN: 'dir-token',
  });
  assert.equal(cfg().directory.url, idp.base); // defaults to the issuer's host
  assert.throws(() => configFromEnv({ AUTHENTIK_TOKEN: 'x' }), /OIDC_ISSUER/);
  const server = createApp(':memory:', { ...cfg(), quiet: true });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (p) => {
    const u = client(appBase);
    idp.person = p;
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    return { ...u, done: await u.call('GET', b.location) };
  };
  const claims = (uid, name) => ({ sub: uid, name, email: `${name.toLowerCase()}@example.com`, groups: ['garage'] });

  assert.deepEqual(await server.directory.sync(), { people: 7, revoked: [], nested: false }); // all pages, minus the service account
  const bibby = await signIn(claims('u-1', 'Bibby'));
  assert.equal((await bibby.call('GET', '/api/state')).body.features.directory, true);
  let dir = (await bibby.call('GET', '/api/directory')).body;
  assert.deepEqual(dir.people.map((p) => p.name), ['Lee', 'Noemail', 'Pat', 'Sam']); // active, in the group, not me
  assert.ok(dir.synced_at);
  assert.equal(dir.people.every((p) => !p.joined), true);

  const { body: car } = await bibby.call('POST', '/api/vehicles', { name: 'RAV4', odometer: 5 });
  const share = (uid) => bibby.call('POST', `/api/vehicles/${car.id}/share`, { uid });
  assert.deepEqual((await share('u-2')).body, { status: 'invited' }); // never signed in: waits for them
  assert.equal((await share('u-4')).status, 400); // nothing to invite them by
  assert.equal((await share('u-5')).status, 404); // not allowed in
  assert.equal((await share('nope')).status, 404);

  const sam = await signIn(claims('u-2', 'Sam'));
  assert.equal((await sam.call('GET', '/api/state')).body.vehicles.length, 1);
  await sam.call('PUT', '/api/me/avatar', { skin: 0, hair: 1, hair_color: 2, shirt: 3, extra: 0 });
  const pat = await signIn({ ...claims('other-sub', 'Pat') }); // subject differs from the directory id: matched by email
  assert.deepEqual((await share('u-3')).body, { status: 'added' });
  dir = (await bibby.call('GET', '/api/directory')).body;
  assert.deepEqual(dir.people.filter((p) => p.joined).map((p) => p.name), ['Pat', 'Sam']);
  assert.equal(dir.people.find((p) => p.name === 'Sam').avatar.shirt, 3);

  // Sam is deactivated, Pat leaves the group, Lee is new and Bibby is untouched
  const token = (await sam.call('POST', '/api/me/token', {})).body.token;
  assert.match(token, /^gb_/);
  const feed = async (u) => appBase + (await u.call('POST', '/api/me/calendar', {})).body.path;
  const samFeed = await feed(sam), bibbyFeed = await feed(bibby);
  assert.equal((await fetch(samFeed)).status, 200);
  idp.people[1].is_active = false;
  idp.people[2].groups = ['users'];
  const out = await server.directory.sync();
  assert.deepEqual(out.revoked.sort(), ['pat@example.com', 'sam@example.com']);
  assert.equal((await sam.call('GET', '/api/state')).status, 401);
  assert.equal((await pat.call('GET', '/api/state')).status, 401);
  assert.equal((await fetch(appBase + '/api/summary', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
  assert.equal((await fetch(samFeed)).status, 404); // the calendar address needs no sign-in, so it ends as well
  assert.equal((await fetch(bibbyFeed)).status, 200);
  assert.equal((await bibby.call('GET', '/api/state')).status, 200);
  assert.deepEqual((await bibby.call('GET', '/api/directory')).body.people.map((p) => p.name), ['Lee', 'Noemail']);

  // an account deleted from the directory after it was linked loses access too
  const lee = await signIn(claims('u-8', 'Lee'));
  idp.people.pop();
  assert.deepEqual((await server.directory.sync()).revoked, ['lee@example.com']);
  assert.equal((await lee.call('GET', '/api/state')).status, 401);

  // a failed read changes nothing and is reported; a refresh is rate limited
  idp.apiToken = 'rotated';
  await assert.rejects(server.directory.sync(), /AUTHENTIK_TOKEN/);
  assert.equal((await bibby.call('GET', '/api/state')).status, 200);
  dir = (await bibby.call('GET', '/api/directory')).body;
  assert.match(dir.error, /AUTHENTIK_TOKEN/);
  assert.equal(dir.people.length, 1);
  assert.equal(JSON.stringify(dir).includes('dir-token'), false);
  idp.apiToken = 'dir-token';
  const before = idp.apiCalls;
  assert.equal((await bibby.call('POST', '/api/directory/sync', {})).status, 200);
  assert.equal((await bibby.call('POST', '/api/directory/sync', {})).status, 200);
  assert.equal(idp.apiCalls - before, 3); // one read of three pages, not two
  idp.people = [];
  await assert.rejects(server.directory.sync(), /no people/);
  assert.equal((await bibby.call('GET', '/api/state')).status, 200);
});

// An app wired to a stand-in provider, plus a signIn(person) that returns a signed-in client.
async function ssoApp(t, env = {}) {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, ...configFromEnv({
    BASE_URL: appBase, OIDC_ISSUER: idp.base + '/application/o/garageboy/', OIDC_CLIENT_ID: 'gb', OIDC_CLIENT_SECRET: 'shh', ...env,
  }) });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (person) => {
    const u = client(appBase);
    idp.person = person;
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    const done = await u.call('GET', b.location);
    return { ...u, done, status: async () => (await u.call('GET', '/api/state')).status };
  };
  return { idp, appBase, server, signIn };
}

test('back-channel logout: the provider ends the session it names and nothing else', async (t) => {
  const { idp, appBase, signIn } = await ssoApp(t);
  const post = (token) => fetch(appBase + '/auth/backchannel-logout', { method: 'POST', body: new URLSearchParams(token === undefined ? {} : { logout_token: token }) });
  const logout = async (claims) => (await post(idp.logoutToken('gb', claims))).status;
  const me = { sub: 'u-1', email: 'a@example.com', name: 'A' };
  const phone = await signIn({ ...me, sid: 's-phone' }), laptop = await signIn({ ...me, sid: 's-laptop' }), old = await signIn(me);
  const other = await signIn({ sub: 'u-2', email: 'b@example.com', name: 'B', sid: 's-b' });
  const api = (await laptop.call('POST', '/api/me/token', {})).body.token;

  // refused, and nobody is signed out
  const good = idp.logoutToken('gb', { sub: 'u-1' });
  const none = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const bad = {
    missing: undefined, garbage: 'x.y.z', tampered: good.slice(0, -4) + (good.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
    unsigned: none({ alg: 'none' }) + '.' + good.split('.')[1] + '.',
    'other client': idp.logoutToken('someone-else', { sub: 'u-1' }), 'other issuer': idp.logoutToken('gb', { sub: 'u-1', iss: 'https://evil.example/' }),
    expired: idp.logoutToken('gb', { sub: 'u-1', exp: 1000 }), 'no expiry and old': idp.logoutToken('gb', { sub: 'u-1', exp: undefined, iat: Math.floor(Date.now() / 1000) - 3600 }),
    'no expiry or issue time': idp.logoutToken('gb', { sub: 'u-1', exp: undefined, iat: undefined }),
    'no event': idp.logoutToken('gb', { sub: 'u-1', events: undefined }), nonce: idp.logoutToken('gb', { sub: 'u-1', nonce: 'n' }),
    nobody: idp.logoutToken('gb', {}), 'other type': idp.logoutToken('gb', { sub: 'u-1' }, { typ: 'at+jwt' }), huge: 'x'.repeat(70000),
  };
  for (const [name, token] of Object.entries(bad)) assert.equal((await post(token)).status, 400, name);
  assert.equal((await fetch(appBase + '/auth/backchannel-logout')).status, 404); // POST only
  for (const c of [phone, laptop, old, other]) assert.equal(await c.status(), 200);

  // someone else's session id with my subject does nothing to them
  assert.equal(await logout({ sub: 'u-9', sid: 's-b' }), 200);
  assert.equal(await other.status(), 200);
  // one session: that one goes, and so does the one whose provider session is unknown
  assert.equal(await logout({ sub: 'u-1', sid: 's-phone' }), 200);
  assert.deepEqual([await phone.status(), await old.status(), await laptop.status(), await other.status()], [401, 401, 200, 200]);
  // the whole person
  const again = await signIn({ ...me, sid: 's-3' });
  assert.equal(await logout({ sub: 'u-1' }), 200);
  assert.deepEqual([await laptop.status(), await again.status(), await other.status()], [401, 401, 200]);
  // a session id alone is enough
  assert.equal(await logout({ sid: 's-b' }), 200);
  assert.equal(await other.status(), 401);
  // signing out is not losing access: the dashboard token still works
  assert.equal((await fetch(appBase + '/api/summary', { headers: { Authorization: 'Bearer ' + api } })).status, 200);
});

test('nested groups: the claim can be chosen, and the directory follows parents', async (t) => {
  const { idp, server, signIn } = await ssoApp(t, { OIDC_ALLOWED_GROUP: 'garage', OIDC_GROUPS_CLAIM: 'all_groups', AUTHENTIK_TOKEN: 'dir-token' });
  const person = (uid, name, group) => ({ uid, username: name, name, email: name + '@example.com', groups: [group] });
  idp.people = [person('u-1', 'direct', 'garage'), person('u-2', 'child', 'family'), person('u-3', 'grandchild', 'kids'), person('u-4', 'outsider', 'users'), person('u-5', 'above', 'everyone')];
  // kids > family > garage > everyone, and a loop back to family that must not hang
  idp.groups = [
    { pk: 'pk-kids', name: 'kids', parents: ['pk-users', 'pk-family'] }, { pk: 'pk-family', name: 'family', parents: ['pk-garage', 'pk-kids'] },
    { pk: 'pk-garage', name: 'garage', parents: ['pk-everyone'] }, { pk: 'pk-everyone', name: 'everyone', parents: [] }, { pk: 'pk-users', name: 'users', parents: [] },
  ];
  const claims = (uid, name, all) => ({ sub: uid, name, email: name + '@example.com', groups: ['x'], all_groups: all });
  assert.equal((await signIn({ ...claims('u-4', 'outsider', ['users']), groups: ['garage'] })).done.status, 403); // only the chosen claim counts
  const direct = await signIn(claims('u-1', 'direct', ['garage'])), grandchild = await signIn(claims('u-3', 'grandchild', ['kids', 'family', 'garage']));
  assert.equal(grandchild.done.status, 302);
  assert.deepEqual(await server.directory.sync(), { people: 5, revoked: [], nested: true });
  assert.equal(await grandchild.status(), 200);
  assert.deepEqual((await direct.call('GET', '/api/directory')).body.people.map((p) => p.name), ['child', 'grandchild']);

  // the older API: one parent per group
  idp.groups = idp.groups.map(({ parents, ...g }) => ({ ...g, parent: { 'pk-kids': 'pk-family', 'pk-family': 'pk-garage', 'pk-garage': 'pk-everyone' }[g.pk] || null }));
  assert.deepEqual((await server.directory.sync()).revoked, []);
  // moving the nested group out ends access for the people in it
  idp.groups.find((g) => g.name === 'family').parent = null;
  assert.deepEqual((await server.directory.sync()).revoked, ['grandchild@example.com']);
  assert.deepEqual([await direct.status(), await grandchild.status()], [200, 401]);
});

// ---- OBD dongle ---------------------------------------------------------------

const { SimCar, SimDongle, commute, FAULTS, decodeReadiness, decodeDtc } = require('../dev/sim-dongle');
const { checkReading } = require('../lib/obd');
const MI = 1.609344;
const DAY = 864e5;

// An app with one car, a dongle token and a simulated car + dongle that share a VIN.
async function obdRig(t, { car = {}, vehicle = {}, config = {}, typed = true, ...dongle } = {}) {
  const server = createApp(':memory:', config);
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const sim = new SimCar({ odometerKm: 58300.5 * MI, ...car });
  const { body: v } = await call('POST', '/api/vehicles', { name: 'RAV4', year: 2019, vin: sim.vin, ...vehicle });
  if (typed) await call('POST', `/api/vehicles/${v.id}/odometer`, { miles: 58200, date: due.addDays(due.today(), -30) });
  const { body: dev } = await call('POST', '/api/obd/devices', { name: 'GLOVEBOX DONGLE' });
  const d = new SimDongle({ car: sim, url: base, token: dev.token, now: Date.now() - 6 * 3600e3, ...dongle });
  const state = async () => (await call('GET', '/api/state')).body;
  const post = (records, token = dev.token) => call('POST', '/api/obd/report', { v: 1, records }, { Authorization: `Bearer ${token}` });
  const check = (o = {}) => ({ id: crypto.randomUUID(), kind: 'check', vin: sim.vin, at: new Date().toISOString(), ...o });
  return { server, base, call, car: sim, dongle: d, id: v.id, dev, state, post, check, veh: async () => (await state()).vehicles.find((x) => x.id === v.id) };
}

test('OBD decoding: readiness bits and trouble codes', () => {
  // light on, 1 code; all three continuous monitors; catalyst, EVAP, O2 sensor, O2 heater, EGR present, EVAP unfinished
  assert.deepEqual(decodeReadiness([0x81, 0x07, 0xe5, 0x04]), {
    mil: true, monitors: { misfire: true, fuel_system: true, components: true, catalyst: true, evap: false, o2_sensor: true, o2_heater: true, egr: true },
  });
  assert.equal(decodeDtc(0x03, 0x01), 'P0301');
  assert.equal(decodeDtc(0xc1, 0x23), 'U0123');
  assert.equal(decodeDtc(0x5a, 0xbc), 'C1ABC');
});

test('OBD meter check: wild values are caught, late ones are not', () => {
  const r = [{ date: '2026-06-01', miles: 50000 }, { date: '2026-07-01', miles: 51000 }];
  assert.equal(checkReading(51200, '2026-07-05', r, 'mi'), null);
  assert.equal(checkReading(50500, '2026-06-15', r, 'mi'), null); // uploaded late, fits between
  assert.equal(checkReading(51900, '2026-06-15', r, 'mi').kind, 'high');
  assert.equal(checkReading(50000, '2026-07-05', r, 'mi').kind, 'low');
  assert.equal(checkReading(50998, '2026-07-05', r, 'mi'), null); // rounding
  assert.equal(checkReading(429496729, '2026-07-05', r, 'mi').kind, 'jump');
  assert.equal(checkReading(58000, '2026-07-01', r, 'mi').kind, 'jump'); // same day
  assert.equal(checkReading(123456, '2026-07-01', [], 'mi'), null);
});

test('OBD drive: uploads once however often it is sent, no XP, trips only when switched on', async (t) => {
  const { dongle, car, state, veh, call, id } = await obdRig(t);
  const xp = (await state()).xp;

  dongle.drive(commute(20));
  assert.deepEqual(dongle.queue.map((r) => r.kind), ['check', 'trip']);
  const kept = [...dongle.queue];
  await assert.rejects(dongle.upload({ loseAnswer: true }), /lost/);
  assert.equal(dongle.queue.length, 2); // still there, the dongle never heard back
  assert.deepEqual((await dongle.upload()).map((r) => r.status), ['duplicate', 'duplicate']);
  assert.equal(dongle.queue.length, 0);

  let v = await veh();
  assert.equal(v.odometer, Math.floor(car.odometerKm / MI));
  assert.equal(v.readings.filter((r) => r.source === 'obd').length, 1);
  assert.equal((await state()).xp, xp);
  assert.equal(v.obd.trip_count, 0); // off until the owner says so
  assert.equal(v.obd.meter_source, 'odometer');
  assert.equal(v.obd.battery.low, false);
  assert.deepEqual([v.obd.emissions.status, v.obd.emissions.not_ready], ['probably', ['evap']]);

  await call('PUT', `/api/vehicles/${id}/obd`, { trips: true });
  dongle.drive(commute(20));
  dongle.drive(commute(15));
  await dongle.upload();
  v = await veh();
  assert.equal(v.obd.trip_count, 2);
  const [last] = v.obd.trips;
  assert.equal(last.duration_s, 900);
  assert.ok(last.distance > 5 && last.distance < 12, String(last.distance));
  assert.equal(last.max_speed, 40);
  assert.ok(last.fuel > 0.1 && last.fuel < 0.6, String(last.fuel));
  // the day's meter reading moves up instead of piling up
  assert.equal(v.odometer, Math.floor(car.odometerKm / MI));
  assert.ok(v.readings.filter((r) => r.source === 'obd').length <= 2); // two only when the test runs across midnight
  assert.ok(kept.length);

  assert.equal((await call('DELETE', `/api/vehicles/${id}/trips`)).body.deleted, 2);
  // a backup keeps dongle readings as dongle readings
  const backup = (await call('GET', '/api/export')).body;
  const before = (await state()).xp;
  await call('POST', '/api/import', backup);
  assert.equal((await state()).vehicles[1].readings.some((r) => r.source === 'obd'), true);
  assert.equal((await state()).xp - before, 5); // just the one typed reading
});

test('OBD upload delayed for days: each drive lands on its own day', async (t) => {
  const { dongle, veh, call, id } = await obdRig(t, { typed: false });
  await call('PUT', `/api/vehicles/${id}/obd`, { trips: true });
  const start = Date.now() - 5 * DAY - 3600e3;
  for (let i = 0; i < 6; i++) { dongle.now = start + i * DAY; dongle.drive(commute(15)); }
  assert.equal(dongle.queue.length, 12);
  // reversed: an older check must not overwrite what is known about now, but its reading still counts
  dongle.queue.reverse();
  await dongle.upload();
  const v = await veh();
  assert.equal(new Set(v.readings.map((r) => r.date)).size, 6);
  assert.equal(v.obd.trip_count, 6);
  assert.ok(Date.parse(v.obd.checked_at) > Date.now() - DAY);
  assert.equal(v.obd.held, null);
});

test('OBD faults: codes with freeze frame, recordings, and a push right away', async (t) => {
  const sent = [];
  const fakeFetch = async (url, init) => { sent.push({ title: init.headers.Title, body: init.body, priority: init.headers.Priority }); return new Response('{}'); };
  const { server, dongle, car, veh, call, id, base, post, check } = await obdRig(t, { config: { fetch: fakeFetch, ntfy: { url: 'https://ntfy.test' } } });
  await call('PUT', '/api/me/settings', { notify: { topic: 'garage', enabled: true } });
  await server.reminders.run();
  sent.length = 0;
  const settle = () => new Promise((r) => setTimeout(r, 30));

  car.pending = ['P0171'];
  dongle.drive(commute(20), FAULTS.misfire);
  assert.deepEqual(dongle.queue.map((r) => r.kind), ['event', 'check', 'trip']);
  await dongle.upload();
  await settle();
  let v = await veh();
  assert.deepEqual(v.obd.codes.map((c) => [c.code, c.state]), [['P0301', 'stored'], ['P0171', 'pending']]);
  assert.equal(v.obd.codes[0].text, 'Cylinder 1 misfire');
  assert.ok(v.obd.codes[0].freeze.rpm > 700);
  assert.equal(v.obd.emissions.status, 'light_on');
  assert.deepEqual(sent, [{ title: 'GarageBoy: RAV4', body: 'RAV4: trouble code P0301 (Cylinder 1 misfire)', priority: '4' }]);
  await server.reminders.run(); // the daily run does not repeat it
  assert.equal(sent.length, 1);
  assert.deepEqual((await call('GET', '/api/summary')).body.vehicles[0].trouble_codes, ['P0301']);

  // two minutes before to one after, and no speeds while trips are off
  const csv = (await (await fetch(`${base}/api/obd/events/${v.obd.events[0].id}.csv`)).text()).trim().split('\r\n');
  assert.equal(csv.length, 1 + 181);
  assert.ok(csv[1].startsWith('-120,') && csv.at(-1).startsWith('60,'));
  assert.ok(!csv[0].includes('speed_kmh') && csv[0].includes('rpm'));

  // cleared codes move to the past
  car.clearCodes();
  dongle.drive(commute(15));
  await dongle.upload();
  v = await veh();
  assert.equal(v.obd.codes.length, 0);
  assert.equal(v.obd.cleared.length, 2);
  assert.equal(v.obd.emissions.status, 'not_ready');

  // one low reading is a cold morning, two are a weak battery
  await post([check({ battery_rest_v: 11.9 })]);
  assert.equal((await veh()).obd.battery.low, false);
  await post([check({ battery_rest_v: 11.8 })]);
  await settle();
  assert.equal((await veh()).obd.battery.low, true);
  assert.equal(sent.at(-1).body, 'RAV4: battery is weak (11.8 V at rest)');

  for (const fault of ['overheat', 'voltage']) {
    dongle.queue = [];
    dongle.drive(commute(20), FAULTS[fault]);
    assert.equal(dongle.queue.find((r) => r.kind === 'event').reason, fault);
    Object.assign(car, { overheating: false, coolant: 15 });
  }
  assert.deepEqual((await dongle.upload()).map((r) => r.status), ['ok', 'ok', 'ignored']);
  assert.equal((await call('DELETE', `/api/obd/events/${v.obd.events[0].id}`)).status, 200);
  assert.ok(id);
});

test('OBD on a RAV4: Toyota readings, a low tire, and nonsense refused', async (t) => {
  const { dongle, car, veh, call, id, post, check } = await obdRig(t, { car: { rav4: true } });
  await call('PUT', `/api/vehicles/${id}/obd`, { trips: true });
  dongle.drive(commute(20));
  assert.deepEqual((await dongle.upload()).map((r) => r.status), ['ok', 'ok']);
  let v = await veh();
  assert.equal(v.odometer, Math.floor(Math.floor(car.odometerKm) / MI + 0.01));
  assert.equal(v.obd.meter_source, 'odometer');
  assert.deepEqual(v.obd.extra.tires.list.map((x) => x.pressure), [36, 36, 35, 37]);
  assert.equal(v.obd.extra.tires.low, false);
  assert.ok(v.obd.extra.tank.amount > 10);
  assert.deepEqual(v.obd.extra.misfires.counts, [0, 0, 0, 0]);
  assert.ok(v.obd.trips[0].gearbox_max > 150 && v.obd.trips[0].oil_max > 150);
  assert.equal(v.obd.trips[0].catalyst_max, 1148);
  assert.deepEqual([v.obd.extra.climate.outside, v.obd.extra.climate.cabin, v.obd.extra.climate.ac], [47, 73, 77]);

  // one losing air is reported; a check without tires leaves the last reading standing
  await post([check({ extra: { tires_bar: [2.4, 2.4, null, 1.9] } })]);
  await post([check({ extra: { tank_l: 20 } }), check()]);
  v = await veh();
  assert.deepEqual(v.obd.extra.tires.list.map((x) => x && x.low), [false, false, null, true]);
  assert.equal(v.obd.extra.tank.amount, 5.3);
  // all four down together: nothing to compare with, so an absolute limit
  await post([check({ extra: { tires_bar: [1.7, 1.7, 1.7, 1.7] } })]);
  assert.equal((await veh()).obd.extra.tires.low, true);
  for (const extra of [[], 'x', { tires_bar: 'x' }, { tires_bar: [99] }, { misfires: Array(13).fill(0) }, { permanent: ['nope'] }, { permanent: 'P0301' }, { light_km: -1 }, { tires_c: [999] }, { tank_l: '5' }]) {
    assert.equal((await post([check({ extra })])).body.results[0].status, 'rejected');
  }
});

test('OBD without an odometer PID: counts from a starting point until codes are cleared', async (t) => {
  const { dongle, car, veh, call, id } = await obdRig(t, { car: { hasOdometer: false } });
  dongle.drive(commute(20));
  await dongle.upload();
  let v = await veh();
  assert.equal(v.odometer, 58200);
  assert.equal(v.obd.needs_start, true);
  const dash = Math.floor(car.odometerKm / MI);
  assert.equal((await call('POST', `/api/vehicles/${id}/obd/start`, { miles: dash })).status, 200);
  dongle.now = Date.now() - 2 * 3600e3; // the last of the four ends now
  for (let i = 0; i < 4; i++) dongle.drive(commute(30));
  await dongle.upload();
  v = await veh();
  assert.ok(Math.abs(v.odometer - car.odometerKm / MI) <= 2, `${v.odometer} vs ${car.odometerKm / MI}`);
  assert.ok(v.odometer > dash);

  const frozen = v.odometer;
  car.clearCodes();
  dongle.drive(commute(5));
  await dongle.upload();
  v = await veh();
  assert.equal(v.obd.needs_start, true);
  assert.equal(v.odometer, frozen);
});

test('OBD requests: read now and clear codes, fetched by the dongle', async (t) => {
  const { dongle, car, veh, call, id, post, check } = await obdRig(t, { car: { hasOdometer: false } });
  const url = `/api/vehicles/${id}/obd/requests`;
  assert.equal((await call('POST', url, { do: 'read' })).status, 400); // no dongle has been in this car
  dongle.drive(commute(20), FAULTS.misfire);
  await dongle.upload();
  await call('POST', `/api/vehicles/${id}/obd/start`, { miles: Math.floor(car.odometerKm / MI) });
  assert.equal((await call('POST', url, { do: 'explode' })).status, 400);
  assert.equal((await call('POST', url, { do: 'read' })).status, 200);
  assert.equal((await call('POST', url, { do: 'read' })).status, 400); // once is enough
  assert.equal((await veh()).obd.requests.read.status, 'waiting');

  // a dongle that does not say which car it is in is told nothing, and a drive from before is no answer
  const old = await post([check({ at: new Date(Date.now() - 3600e3).toISOString() })]);
  assert.deepEqual(old.body.commands, []);
  assert.equal((await veh()).obd.requests.read.status, 'waiting');
  await dongle.upload();
  assert.deepEqual(dongle.commands.map((c) => c.do), ['read']);
  assert.equal((await veh()).obd.requests.read.status, 'taken');
  dongle.now = Date.now();
  dongle.obey();
  await dongle.upload();
  assert.deepEqual(dongle.commands, []);
  let v = await veh();
  assert.equal(v.obd.requests.read.status, 'done');
  assert.equal(v.obd.codes.length, 1);

  assert.deepEqual([v.obd.extra.misfires.counts, v.obd.extra.misfires.ten], [[240, 0, 0, 0], [24, 0, 0, 0]]);
  assert.equal(v.obd.extra.light_on.distance, 40);

  // clearing: cancelled, then for real
  await call('POST', url, { do: 'clear' });
  assert.equal((await call('DELETE', `${url}/clear`)).status, 200);
  assert.equal((await call('DELETE', `${url}/clear`)).status, 404);
  await dongle.upload();
  assert.deepEqual(dongle.commands, []);
  await call('POST', url, { do: 'clear' });
  await dongle.upload();
  dongle.obey();
  assert.deepEqual(dongle.queue.map((r) => r.kind), ['check', 'result', 'check']);
  assert.deepEqual((await dongle.upload()).map((r) => r.status), ['ok', 'ok', 'ok']);
  v = await veh();
  assert.equal(v.obd.requests.clear.status, 'cleared');
  assert.equal(v.obd.codes.length, 0);
  assert.equal(v.obd.cleared[0].code, 'P0301');
  assert.deepEqual(v.obd.extra.permanent.codes, [{ code: 'P0301', text: 'Cylinder 1 misfire' }]); // that one stays
  assert.equal(v.obd.extra.light_on, undefined);
  assert.ok(v.obd.cleared[0].freeze.rpm > 700);
  assert.equal(v.obd.emissions.status, 'not_ready');
  assert.equal((await call('POST', url, { do: 'clear' })).status, 400); // nothing left

  // the car's distance counter started over, the meter did not
  assert.equal(v.obd.needs_start, false);
  dongle.drive(commute(30));
  dongle.queue.forEach((r) => { r.at = new Date().toISOString(); });
  await dongle.upload();
  v = await veh();
  assert.ok(Math.abs(v.odometer - car.odometerKm / MI) <= 2, `${v.odometer} vs ${car.odometerKm / MI}`);
  assert.equal(v.obd.held, null);

  for (const x of [{ command: '999', result: 'cleared' }, { command: '1', result: 'cleared' }, { command: 'x', result: 'refused' }, { result: 'cleared' }]) {
    assert.equal((await post([check({ kind: 'result', ...x })])).body.results[0].status, 'rejected');
  }
});

test('OBD wrong readings are held for a person to judge', async (t) => {
  const { veh, call, id, post, check } = await obdRig(t);
  await post([check({ odometer_km: 429496729.5 / 100 })]);
  let v = await veh();
  assert.equal(v.odometer, 58200);
  assert.equal(v.obd.held.kind, 'jump');
  await call('POST', `/api/vehicles/${id}/obd/held`, { accept: false });
  assert.equal((await veh()).obd.held, null);
  // a real one: the car sat unrecorded
  await post([check({ odometer_km: 62000.4 * MI })]);
  await call('POST', `/api/vehicles/${id}/obd/held`, { accept: true });
  v = await veh();
  assert.equal(v.odometer, 62000);
  assert.equal((await call('POST', `/api/vehicles/${id}/obd/held`, { accept: true })).status, 404);
});

test('OBD unknown VIN waits to be claimed; the lost clock is marked', async (t) => {
  const { dongle, call, id, state, veh } = await obdRig(t, { vehicle: { vin: '' }, clock: false });
  dongle.drive(commute(15));
  assert.deepEqual((await dongle.upload()).map((r) => r.status), ['unclaimed', 'ignored']);
  const vin = dongle.vin;
  let st = await state();
  assert.deepEqual(st.obd.unclaimed.map((x) => [x.vin, x.records]), [[vin, 1]]);
  assert.equal(st.vehicles[0].obd, null);
  assert.equal((await call('POST', '/api/obd/claim', { vin, vehicle_id: id })).status, 200);
  st = await state();
  assert.equal(st.obd.unclaimed.length, 0);
  assert.equal(st.vehicles[0].vin, vin);
  assert.ok(st.vehicles[0].odometer > 58300);

  await call('PUT', `/api/vehicles/${id}/obd`, { trips: true });
  dongle.drive(commute(15));
  await dongle.upload();
  assert.equal((await veh()).obd.trips[0].approx, true);

  // adding a car with the waiting VIN files its reports too
  const other = new SimDongle({ car: new SimCar({ vin: 'JTMS1M00000000002', odometerKm: 1000 }), url: dongle.url, token: dongle.token, now: Date.now() - 3600e3 });
  other.drive(commute(15));
  await other.upload();
  await call('POST', '/api/vehicles', { name: 'SECOND', vin: 'jtms1m00000000002' });
  st = await state();
  assert.equal(st.obd.unclaimed.length, 0);
  assert.ok(st.vehicles[1].odometer > 620);
});

test('OBD report endpoint: only dongle tokens, and one bad record does not sink the rest', async (t) => {
  const { call, dev, post, check, base } = await obdRig(t);
  assert.equal((await call('POST', '/api/obd/report', { v: 1, records: [] })).status, 401); // even with sign-in off
  assert.equal((await post([], 'gbd_wrong')).status, 401);
  for (const [m, u] of [['GET', '/api/state'], ['GET', '/api/summary'], ['POST', '/api/obd/devices']]) {
    assert.equal((await call(m, u, m === 'POST' ? { name: 'X' } : null, { Authorization: `Bearer ${dev.token}` })).status, 403);
  }
  const { body: dash } = await call('POST', '/api/me/token', {});
  assert.equal((await post([], dash.token)).status, 401);

  const out = (await post([
    check({ odometer_km: 'lots' }), check({ at: new Date(Date.now() + DAY).toISOString() }), check({ vin: 'NOPE' }), check({ codes: [{ code: '<b>', state: 'stored' }] }),
    check({ id: 'x' }), { ...check(), kind: 'party' }, null, check({ kind: 'trip', duration_s: 60, distance_km: 400, idle_s: 0, max_kmh: 90 }),
    check({ battery_rest_v: 12.5 }),
  ])).body.results;
  assert.deepEqual(out.map((r) => r.status), [...Array(8).fill('rejected'), 'ok']);
  assert.equal((await post(Array(201).fill(null))).status, 400);
  assert.equal((await fetch(base + '/api/obd/report', { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${dev.token}` } })).status, 415);

  assert.equal((await call('DELETE', `/api/obd/devices/${dev.id}`)).status, 200);
  assert.equal((await post([check()])).status, 401);
});

test('OBD with sign-in: a dongle only reaches vehicles its owner can see, and only the owner turns trips on', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (name) => {
    const u = client(appBase);
    idp.person = { sub: name, name, email: `${name}@example.com` };
    const a = await u.call('GET', '/auth/login');
    await u.call('GET', (await u.call('GET', a.location)).location);
    return u;
  };
  const ann = await signIn('ann'), bob = await signIn('bob');
  const vin = 'JTMS1M00000000001';
  const { body: v } = await ann.call('POST', '/api/vehicles', { name: 'ANNS', vin });
  await ann.call('POST', `/api/vehicles/${v.id}/odometer`, { miles: 58200, date: due.addDays(due.today(), -30) });
  const { body: dev } = await bob.call('POST', '/api/obd/devices', { name: 'BOBS' });
  const d = new SimDongle({ car: new SimCar({ vin, odometerKm: 58300 * MI }), url: appBase, token: dev.token, now: Date.now() - 3600e3 });
  d.drive(commute(15));
  assert.deepEqual((await d.upload()).map((r) => r.status), ['unclaimed', 'ignored']); // does not reveal that the car exists
  assert.equal((await ann.call('GET', '/api/state')).body.vehicles[0].odometer, 58200);
  assert.equal((await bob.call('POST', '/api/obd/claim', { vin, vehicle_id: v.id })).status, 404);
  assert.equal((await ann.call('DELETE', `/api/obd/devices/${dev.id}`)).status, 404);

  await ann.call('POST', `/api/vehicles/${v.id}/share`, { email: 'bob@example.com' });
  assert.equal((await bob.call('PUT', `/api/vehicles/${v.id}/obd`, { trips: true })).status, 403);
  assert.equal((await bob.call('DELETE', `/api/vehicles/${v.id}/trips`)).status, 403);
  d.drive(commute(15));
  assert.deepEqual((await d.upload()).map((r) => r.status), ['ok', 'ignored']);
  assert.ok((await ann.call('GET', '/api/state')).body.vehicles[0].odometer > 58300);
});

test('sharing permissions: each person can do only what they were given', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (name) => {
    const u = client(appBase);
    idp.person = { sub: name, name, email: `${name}@example.com` };
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    await u.call('GET', b.location);
    return { ...u, id: (await u.call('GET', '/api/state')).body.me.id };
  };
  const owner = await signIn('owner'), viewer = await signIn('viewer'), driver = await signIn('driver'), manager = await signIn('manager'), other = await signIn('other');
  const { body: car } = await owner.call('POST', '/api/vehicles', { name: 'RAV4', odometer: 100 });
  const V = `/api/vehicles/${car.id}`;
  const share = (who, body) => who.call('POST', V + '/share', body);
  const mine = async (who) => (await who.call('GET', '/api/state')).body.vehicles[0];

  assert.equal((await share(owner, { email: 'viewer@example.com', perms: [] })).status, 200);
  assert.equal((await share(owner, { email: 'driver@example.com', perms: ['meter'] })).status, 200);
  assert.equal((await share(owner, { email: 'manager@example.com', perms: ['meter', 'log', 'schedule', 'glovebox', 'edit', 'share'] })).status, 200);
  assert.equal((await share(owner, { email: 'x@example.com', perms: ['fly'] })).status, 400);
  assert.equal((await share(owner, { email: 'x@example.com', perms: 'meter' })).status, 400);

  // view only: sees everything, changes nothing
  let v = await mine(viewer);
  assert.deepEqual(v.perms, []);
  assert.equal(v.schedule.length > 0, true);
  assert.deepEqual(v.invites, []); // the guest list is for people who manage sharing
  const item = v.schedule[0].id;
  const { body: log } = await owner.call('POST', V + '/logs', { odometer: 120, title: 'OIL', item_ids: [item] });
  const { body: spec } = await owner.call('POST', V + '/specs', { label: 'OIL', value: '0W-16' });
  const denied = [
    ['POST', V + '/odometer', { miles: 200 }], ['POST', V + '/fuel', { odometer: 210, volume: 10 }],
    ['POST', V + '/logs', { odometer: 220, title: 'X' }], ['PUT', `/api/logs/${log.id}`, { odometer: 120, title: 'Y' }], ['DELETE', `/api/logs/${log.id}`],
    ['POST', V + '/schedule', { name: 'NEW', interval_miles: 1000 }], ['DELETE', `/api/schedule/${item}`], ['POST', `/api/schedule/${item}/baseline`, {}],
    ['POST', V + '/specs', { label: 'A', value: 'B' }], ['DELETE', `/api/specs/${spec.id}`], ['POST', V + '/dates', { name: 'TAG', due_date: '2030-01-01' }],
    ['PUT', V, { name: 'MINE' }], ['DELETE', V], ['POST', V + '/share', { email: 'other@example.com' }],
    ['PUT', V + '/perms', { user_id: driver.id, perms: [] }], ['POST', V + '/unshare', { user_id: driver.id }], ['POST', V + '/transfer', { user_id: viewer.id }],
  ];
  for (const [method, path, body] of denied) {
    const r = await viewer.call(method, path, body);
    assert.equal(r.status, 403, `${method} ${path} as viewer`);
  }
  assert.match((await viewer.call('POST', V + '/odometer', { miles: 200 })).body.error, /permission to add readings and fuel on RAV4/);
  assert.equal((await viewer.call('GET', V + '/logs.csv')).status, 200);

  // driver: readings and fuel, nothing else
  assert.deepEqual((await mine(driver)).perms, ['meter']);
  assert.equal((await driver.call('POST', V + '/odometer', { miles: 200 })).status, 200);
  assert.equal((await driver.call('POST', V + '/fuel', { odometer: 210, volume: 10 })).status, 200);
  assert.equal((await driver.call('POST', V + '/logs', { odometer: 220, title: 'X' })).status, 403);
  assert.equal((await driver.call('POST', V + '/schedule', { name: 'NEW', interval_miles: 1000 })).status, 403);
  assert.equal((await driver.call('PUT', V, { name: 'MINE' })).status, 403);

  // the owner changes someone's permissions; they apply at once
  assert.deepEqual((await owner.call('PUT', V + '/perms', { user_id: driver.id, perms: ['log', 'meter'] })).body, { perms: ['meter', 'log'] });
  assert.equal((await driver.call('POST', V + '/logs', { odometer: 220, title: 'X' })).status, 200);
  assert.equal((await owner.call('PUT', V + '/perms', { user_id: owner.id, perms: [] })).status, 400);
  assert.equal((await owner.call('PUT', V + '/perms', { user_id: other.id, perms: [] })).status, 404);

  // manager: edits and shares, but cannot delete, hand over, touch the owner or exceed their own permissions
  assert.equal((await manager.call('PUT', V, { name: 'FAMILY RAV4' })).status, 200);
  assert.equal((await manager.call('DELETE', V)).status, 403);
  assert.equal((await manager.call('POST', V + '/transfer', { user_id: manager.id })).status, 403);
  assert.equal((await manager.call('PUT', V + '/perms', { user_id: owner.id, perms: [] })).status, 403);
  assert.equal((await manager.call('POST', V + '/unshare', { user_id: owner.id })).status, 200); // a no-op: owners cannot be removed
  assert.equal((await mine(owner)).role, 'owner');
  assert.equal((await manager.call('PUT', V + '/perms', { user_id: manager.id, perms: [] })).status, 400);
  assert.deepEqual((await share(manager, { email: 'new@example.com', perms: ['meter'] })).body, { status: 'invited' });
  v = await mine(manager);
  assert.deepEqual(v.invite_perms, { 'new@example.com': ['meter'] });
  assert.deepEqual((await manager.call('PUT', V + '/perms', { email: 'new@example.com', perms: ['meter', 'glovebox'] })).body, { perms: ['meter', 'glovebox'] });
  assert.equal((await manager.call('PUT', V + '/perms', { email: 'nobody@example.com', perms: [] })).status, 404);
  const fresh = await signIn('new'); // the invite's permissions come along at first sign-in
  assert.deepEqual((await mine(fresh)).perms, ['meter', 'glovebox']);
  assert.equal((await fresh.call('POST', V + '/specs', { label: 'A', value: 'B' })).status, 200);

  // someone with "share" but not "edit" cannot hand out or take away "edit"
  await owner.call('PUT', V + '/perms', { user_id: driver.id, perms: ['share'] });
  assert.equal((await share(driver, { email: 'other@example.com', perms: ['edit'] })).status, 403);
  assert.equal((await driver.call('PUT', V + '/perms', { user_id: manager.id, perms: ['share'] })).status, 403);
  assert.equal((await driver.call('PUT', V + '/perms', { user_id: viewer.id, perms: ['share'] })).status, 200);
  assert.equal((await share(driver, { email: 'other@example.com' })).status, 200); // no list given: the default set, cut down to what they hold
  assert.deepEqual((await mine(other)).perms, []);

  // not given a list: the same as before permissions existed
  await owner.call('POST', V + '/unshare', { user_id: other.id });
  await share(owner, { email: 'other@example.com' });
  assert.deepEqual((await mine(other)).perms, ['meter', 'log', 'schedule', 'glovebox']);
  // anyone can still leave
  assert.equal((await viewer.call('POST', V + '/unshare', { user_id: viewer.id })).status, 200);
  assert.equal((await viewer.call('GET', '/api/state')).body.vehicles.length, 0);
});

test('admins can look at every garage and change none of them', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const cfg = configFromEnv({ BASE_URL: appBase, OIDC_ISSUER: idp.base + '/application/o/garageboy/', OIDC_CLIENT_ID: 'gb', OIDC_CLIENT_SECRET: 'shh', OIDC_ADMIN_GROUP: 'garage-admins' });
  assert.equal(cfg.oidc.adminGroup, 'garage-admins');
  const server = createApp(':memory:', { ...cfg, quiet: true });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (name, groups = []) => {
    const u = client(appBase);
    idp.person = { sub: name, name, email: `${name}@example.com`, groups };
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    await u.call('GET', b.location);
    return u;
  };
  const sam = await signIn('sam'), pat = await signIn('pat');
  let boss = await signIn('boss', ['users', 'garage-admins']);
  const { body: car } = await sam.call('POST', '/api/vehicles', { name: 'CIVIC', odometer: 100 });
  const { body: log } = await sam.call('POST', `/api/vehicles/${car.id}/logs`, { odometer: 150, title: 'OIL' });
  await sam.call('POST', `/api/logs/${log.id}/attachments`, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), { 'Content-Type': 'image/jpeg', 'X-Filename': 'r.jpg' }).catch(() => {});
  await pat.call('POST', '/api/vehicles', { name: 'TRUCK', odometer: 5 });
  const V = `/api/vehicles/${car.id}`;

  // ordinary people: no admin routes, no other garages
  assert.equal((await sam.call('GET', '/api/state')).body.me.admin, false);
  assert.equal((await sam.call('GET', '/api/admin/garages')).status, 403);
  assert.equal((await pat.call('GET', `/api/admin/vehicles/${car.id}`)).status, 403);
  assert.equal((await pat.call('GET', V + '/logs.csv')).status, 404);

  // the admin sees everyone, but their own garage stays their own
  const me = (await boss.call('GET', '/api/state')).body;
  assert.equal(me.me.admin, true);
  assert.equal(me.vehicles.length, 0);
  const { people } = (await boss.call('GET', '/api/admin/garages')).body;
  assert.deepEqual(people.map((p) => [p.name, p.vehicles.map((v) => v.name)]), [['boss', []], ['pat', ['TRUCK']], ['sam', ['CIVIC']]]);
  assert.equal(people[2].vehicles[0].odometer, 150);
  const seen = (await boss.call('GET', `/api/admin/vehicles/${car.id}`)).body.vehicle;
  assert.equal(seen.role, 'admin');
  assert.deepEqual(seen.perms, []);
  assert.equal(seen.logs[0].title, 'OIL');
  assert.equal((await boss.call('GET', V + '/logs.csv')).status, 200);
  assert.equal((await boss.call('GET', '/api/admin/vehicles/999')).status, 404);

  // and can change nothing there
  const item = seen.schedule[0]?.id;
  const writes = [
    ['POST', V + '/odometer', { miles: 200 }], ['POST', V + '/fuel', { odometer: 210, volume: 10 }], ['POST', V + '/logs', { odometer: 220, title: 'X' }],
    ['PUT', `/api/logs/${log.id}`, { odometer: 150, title: 'Y' }], ['DELETE', `/api/logs/${log.id}`], ['POST', V + '/schedule', { name: 'N', interval_miles: 1000 }],
    ['POST', V + '/specs', { label: 'A', value: 'B' }], ['POST', V + '/dates', { name: 'TAG', due_date: '2030-01-01' }], ['POST', V + '/recalls/done', { id: 'x' }],
    ['PUT', V, { name: 'MINE' }], ['DELETE', V], ['POST', V + '/share', { email: 'boss@example.com' }], ['PUT', V + '/perms', { email: 'x@example.com', perms: [] }],
    ['POST', V + '/transfer', { user_id: 1 }], ...(item ? [['DELETE', `/api/schedule/${item}`], ['POST', `/api/schedule/${item}/baseline`, {}]] : []),
  ];
  for (const [method, path, body] of writes) assert.equal((await boss.call(method, path, body)).status, 403, `${method} ${path} as admin`);
  assert.equal((await boss.call('POST', V + '/unshare', { user_id: (await sam.call('GET', '/api/state')).body.me.id })).status, 403);
  const after = (await sam.call('GET', '/api/state')).body.vehicles[0];
  assert.equal(after.name, 'CIVIC');
  assert.equal(after.logs.length, 1);
  assert.equal(after.members.length, 1);

  // leaving the admin group takes effect at the next sign-in
  boss = await signIn('boss', ['users']);
  assert.equal((await boss.call('GET', '/api/state')).body.me.admin, false);
  assert.equal((await boss.call('GET', '/api/admin/garages')).status, 403);
  assert.equal((await boss.call('GET', V + '/logs.csv')).status, 404);
});

test('admin tools: reassign, sign out, delete, server defaults, edit mode, system', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-admin-'));
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(path.join(dir, 'garageboy.db'), { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh', adminGroup: 'garage-admins' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const signIn = async (name, groups = []) => {
    const u = client(appBase);
    idp.person = { sub: name, name, email: `${name}@example.com`, groups };
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    await u.call('GET', b.location);
    return { ...u, id: (await u.call('GET', '/api/state')).body.me.id };
  };
  const sam = await signIn('sam'), pat = await signIn('pat'), boss = await signIn('boss', ['garage-admins']);
  const { body: car } = await sam.call('POST', '/api/vehicles', { name: 'CIVIC', odometer: 100 });
  const V = `/api/vehicles/${car.id}`, A = '/api/admin';

  // none of it for ordinary people
  for (const [method, path_, body] of [['GET', A + '/system'], ['POST', A + '/backup', {}], ['POST', A + '/sync', {}], ['PUT', A + '/settings', { unit: 'km' }],
    ['POST', `${A}/users/${pat.id}/revoke`, {}], ['DELETE', `${A}/users/${pat.id}`], ['POST', `${A}/vehicles/${car.id}/owner`, { user_id: pat.id }], ['DELETE', `${A}/vehicles/${car.id}`]]) {
    assert.equal((await pat.call(method, path_, body)).status, 403, `${method} ${path_}`);
  }

  // edit mode: off unless asked for, limited to the day-to-day permissions, and logged
  assert.equal((await boss.call('POST', V + '/odometer', { miles: 200 })).status, 403);
  const edit = { 'X-Admin-Edit': '1' };
  assert.equal((await pat.call('POST', V + '/odometer', { miles: 200 }, edit)).status, 404); // the header means nothing from a non-admin
  assert.equal((await boss.call('POST', V + '/odometer', { miles: 200 }, edit)).status, 200);
  assert.equal((await boss.call('POST', V + '/logs', { odometer: 210, title: 'FIXED BY ADMIN' }, edit)).status, 200);
  assert.equal((await boss.call('PUT', V, { name: 'MINE' }, edit)).status, 403);
  assert.equal((await boss.call('POST', V + '/share', { email: 'boss@example.com' }, edit)).status, 403);
  assert.equal((await boss.call('DELETE', V, undefined, edit)).status, 403);
  assert.deepEqual((await boss.call('GET', `${A}/vehicles/${car.id}`)).body.vehicle.perms, []);
  assert.deepEqual((await boss.call('GET', `${A}/vehicles/${car.id}`, undefined, edit)).body.vehicle.perms, ['meter', 'log', 'schedule', 'glovebox']);
  const samCar = (await sam.call('GET', '/api/state')).body.vehicles[0];
  assert.equal(samCar.odometer, 210);
  assert.equal(samCar.logs[0].by, 'boss'); // attributed to the admin

  // server defaults
  assert.deepEqual((await sam.call('GET', '/api/state')).body.instance, { unit: 'mi', packs: { boats: true, offroad: true }, share_perms: ['meter', 'log', 'schedule', 'glovebox'] });
  assert.equal((await boss.call('PUT', A + '/settings', { unit: 'furlongs' })).status, 400);
  assert.equal((await boss.call('PUT', A + '/settings', { share_perms: ['fly'] })).status, 400);
  await sam.call('PUT', '/api/me/settings', { dlc: { boats: true } });
  assert.deepEqual((await boss.call('PUT', A + '/settings', { unit: 'km', packs: { boats: false }, share_perms: ['meter'] })).body, { unit: 'km', packs: { boats: false, offroad: true }, share_perms: ['meter'] });
  assert.equal((await sam.call('GET', '/api/state')).body.settings.dlc.boats, false); // switched off for everyone
  assert.equal((await sam.call('PUT', '/api/me/settings', { dlc: { boats: true } })).status, 400);
  assert.equal((await sam.call('POST', '/api/vehicles', { name: 'BOAT', type: 'boat' })).status, 400);
  const { body: km } = await sam.call('POST', '/api/vehicles', { name: 'METRIC' });
  assert.equal((await sam.call('GET', '/api/state')).body.vehicles.find((v) => v.id === km.id).unit, 'km');
  await sam.call('POST', V + '/share', { email: 'pat@example.com' }); // no list: the server default
  assert.deepEqual((await pat.call('GET', '/api/state')).body.vehicles[0].perms, ['meter']);

  // give a vehicle to someone else; the old owner stays on as a member
  assert.equal((await boss.call('POST', `${A}/vehicles/${car.id}/owner`, { user_id: sam.id })).status, 400);
  assert.equal((await boss.call('POST', `${A}/vehicles/${car.id}/owner`, { user_id: 999 })).status, 404);
  assert.equal((await boss.call('POST', `${A}/vehicles/${car.id}/owner`, { user_id: pat.id })).status, 200);
  assert.equal((await pat.call('GET', '/api/state')).body.vehicles[0].role, 'owner');
  const now = (await sam.call('GET', '/api/state')).body.vehicles.find((v) => v.id === car.id);
  assert.equal(now.role, 'member');
  assert.deepEqual(now.perms, ['meter', 'log', 'schedule', 'glovebox']);
  assert.equal(now.members.filter((x) => x.role === 'owner').length, 1);
  // ... and to someone who was not on it at all
  assert.equal((await boss.call('POST', `${A}/vehicles/${km.id}/owner`, { user_id: boss.id })).status, 200);
  assert.equal((await boss.call('GET', '/api/state')).body.vehicles[0].role, 'owner');

  // sign someone out everywhere, API token included
  const { body: tok } = await pat.call('POST', '/api/me/token', {});
  assert.equal((await fetch(appBase + '/api/summary', { headers: { Authorization: 'Bearer ' + tok.token } })).status, 200);
  assert.deepEqual((await boss.call('POST', `${A}/users/${pat.id}/revoke`, {})).body, { sessions: 1, tokens: 1 });
  assert.equal((await pat.call('GET', '/api/state')).status, 401);
  assert.equal((await fetch(appBase + '/api/summary', { headers: { Authorization: 'Bearer ' + tok.token } })).status, 401);

  // delete: a person only once they own nothing; a vehicle outright
  assert.equal((await boss.call('DELETE', `${A}/users/${boss.id}`)).status, 400);
  assert.match((await boss.call('DELETE', `${A}/users/${pat.id}`)).body.error, /give away or delete their vehicle first/);
  assert.equal((await boss.call('DELETE', `${A}/vehicles/${car.id}`)).status, 200);
  assert.equal((await boss.call('DELETE', `${A}/vehicles/${car.id}`)).status, 404);
  assert.equal((await boss.call('DELETE', `${A}/users/${pat.id}`)).status, 200);
  const { people } = (await boss.call('GET', A + '/garages')).body;
  assert.deepEqual(people.map((p) => p.name), ['boss', 'sam']);
  assert.equal(people[0].locked, false);

  // system panel: backups, and a record of all of the above
  assert.equal((await boss.call('POST', A + '/sync', {})).status, 400); // no directory configured
  const { body: bk } = await boss.call('POST', A + '/backup', {});
  assert.match(bk.file, /^garageboy-\d{4}-\d\d-\d\d\.db$/);
  const sys = (await boss.call('GET', A + '/system')).body;
  assert.equal(sys.version, require('../package.json').version);
  assert.equal(sys.backups.last.name, bk.file);
  assert.equal(sys.db_bytes > 0, true);
  assert.equal(sys.people, 2);
  assert.equal(sys.admin_group, 'garage-admins');
  const log = sys.log.map((l) => l.action).reverse();
  assert.match(log[0], /^added a reading on CIVIC \(vehicle \d+, edit mode\)$/);
  assert.equal(log.some((a) => /^gave vehicle \d+ \(CIVIC\) to pat@example.com, from sam@example.com$/.test(a)), true);
  assert.equal(log.some((a) => a === 'signed out pat@example.com (1 sessions, 1 API tokens)'), true);
  assert.equal(log.some((a) => a === 'deleted pat@example.com'), true);
  assert.equal(sys.log.every((l) => l.who === 'boss@example.com'), true);
});

test('OBD and permissions: a dongle needs its owner to hold the meter permission', async (t) => {
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const server = createApp(':memory:', { quiet: true, baseUrl: appBase, oidc: { issuer: idp.base + '/application/o/garageboy/', clientId: 'gb', clientSecret: 'shh', adminGroup: 'admins' } });
  await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
  t.after(() => { server.close(); idp.server.close(); });
  const signIn = async (name, groups = []) => {
    const u = client(appBase);
    idp.person = { sub: name, name, email: `${name}@example.com`, groups };
    const a = await u.call('GET', '/auth/login');
    await u.call('GET', (await u.call('GET', a.location)).location);
    return { ...u, id: (await u.call('GET', '/api/state')).body.me.id };
  };
  const ann = await signIn('ann'), bob = await signIn('bob'), boss = await signIn('boss', ['admins']);
  const vin = 'JTMS1M00000000001';
  const { body: v } = await ann.call('POST', '/api/vehicles', { name: 'ANNS', vin });
  await ann.call('POST', `/api/vehicles/${v.id}/odometer`, { miles: 58200, date: due.addDays(due.today(), -30) });
  await ann.call('POST', `/api/vehicles/${v.id}/share`, { email: 'bob@example.com', perms: [] });
  const { body: dev } = await bob.call('POST', '/api/obd/devices', { name: 'BOBS' });
  const d = new SimDongle({ car: new SimCar({ vin, odometerKm: 58300 * MI }), url: appBase, token: dev.token, now: Date.now() - 3600e3 });
  d.drive(commute(15));
  assert.equal((await d.upload())[0].status, 'unclaimed'); // view only: the dongle may not write either
  assert.equal((await ann.call('GET', '/api/state')).body.vehicles[0].odometer, 58200);
  for (const who of [bob, boss]) {
    assert.equal((await who.call('POST', `/api/vehicles/${v.id}/obd/held`, { accept: false })).status, 403);
    assert.equal((await who.call('POST', `/api/vehicles/${v.id}/obd/start`, { miles: 1 })).status, 403);
  }
  await ann.call('PUT', `/api/vehicles/${v.id}/perms`, { user_id: bob.id, perms: ['meter'] });
  d.drive(commute(15));
  assert.equal((await d.upload())[0].status, 'ok');
  assert.ok((await ann.call('GET', '/api/state')).body.vehicles[0].odometer > 58300);
});

test('link preview: the page names the card image by its full address, and the icons are served', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const page = await (await fetch(base + '/')).text();
  assert.ok(page.includes(`<meta property="og:image" content="${base}/og.png">`), 'falls back to the address the request came to');
  assert.ok(!page.includes('__ORIGIN__'));
  const proxied = await (await fetch(base + '/', { headers: { 'X-Forwarded-Proto': 'https' } })).text();
  assert.ok(proxied.includes(`content="${base.replace('http:', 'https:')}/og.png"`), 'https behind a proxy');
  for (const f of ['og.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon-32.png']) {
    const res = await fetch(`${base}/${f}`);
    assert.equal(res.status, 200, f);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  }
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));

  // BASE_URL wins over whatever the request claims.
  const fixed = createApp(':memory:', { baseUrl: 'https://garage.example.com' });
  const base2 = await listen(fixed);
  t.after(() => fixed.close());
  const page2 = await (await fetch(base2 + '/', { headers: { 'X-Forwarded-Proto': 'http' } })).text();
  assert.ok(page2.includes('content="https://garage.example.com/og.png"'));
});

test('calendar feed: services and renewals as dated events, behind its own key', async (t) => {
  const server = createApp(':memory:', { baseUrl: 'https://garage.example.com' });
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: made } = await call('POST', '/api/vehicles', { name: 'RAV4', year: 2019, make: 'Toyota', model: 'RAV4', odometer: 50000 });
  let v = (await call('GET', '/api/state')).body.vehicles[0];
  const oil = v.schedule.find((s) => s.name.startsWith('OIL'));
  const today = (await call('GET', '/api/state')).body.today;
  const due = require('../lib/due');
  // 60 days of readings at 50 a day, an oil change 30 days ago, and the filter's part number on the spec sheet
  await call('POST', `/api/vehicles/${made.id}/odometer`, { miles: 47000, date: due.addDays(today, -60) });
  await call('POST', `/api/vehicles/${made.id}/logs`, { odometer: 48500, date: due.addDays(today, -30), item_ids: [oil.id] });
  await call('POST', `/api/vehicles/${made.id}/specs`, { label: 'OIL FILTER', value: '04152-YZZA1' });
  await call('POST', `/api/vehicles/${made.id}/specs`, { label: 'CABIN AIR FILTER', value: 'CF10285' });
  await call('POST', `/api/vehicles/${made.id}/dates`, { name: 'Tag renewal; Cobb, GA', due_date: due.addDays(today, 45) });
  await call('POST', `/api/vehicles/${made.id}/dates`, { name: 'Emissions', due_date: due.addDays(today, -3) });

  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.deepEqual(v.schedule.find((s) => s.id === oil.id).parts, [{ label: 'OIL FILTER', value: '04152-YZZA1' }]);
  assert.deepEqual(v.schedule.find((s) => /CABIN/.test(s.name))?.parts ?? [{ label: 'CABIN AIR FILTER', value: 'CF10285' }], [{ label: 'CABIN AIR FILTER', value: 'CF10285' }]);

  assert.equal((await call('GET', '/api/state')).body.features.calendar, false);
  const { body: made1 } = await call('POST', '/api/me/calendar', {});
  assert.match(made1.path, /^\/calendar\/gbc_[\w-]+\.ics$/);
  assert.equal((await call('GET', '/api/state')).body.features.calendar, true);

  const res = await fetch(base + made1.path); // no cookie: the key in the address is enough
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/calendar/);
  const raw = await res.text();
  assert.ok(raw.startsWith('BEGIN:VCALENDAR\r\n') && raw.endsWith('END:VCALENDAR\r\n'));
  assert.ok(raw.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'lines are folded');
  const ics = raw.replace(/\r\n /g, ''); // unfold
  const events = ics.split('BEGIN:VEVENT').slice(1);
  const ev = (re) => events.find((e) => re.test(e));
  // the oil change: 10,000 mi interval from 48,500, now at 50,000, about 50 a day -> 8,500 / 50 = 170 days out
  const oilEv = ev(/SUMMARY:RAV4: OIL/);
  assert.ok(oilEv, 'oil change is on the calendar');
  const rate = v.estimate.per_day;
  assert.ok(oilEv.includes(`DTSTART;VALUE=DATE:${due.addDays(today, Math.ceil(8500 / rate)).replace(/-/g, '')}`) || oilEv.includes(`DTSTART;VALUE=DATE:${v.schedule.find((s) => s.id === oil.id).due_date?.replace(/-/g, '')}`));
  assert.match(oilEv, /You will need: OIL FILTER 04152-YZZA1/);
  assert.match(oilEv, /URL:https:\/\/garage\.example\.com/);
  assert.match(ev(/Tag renewal/), /SUMMARY:RAV4: Tag renewal\\; Cobb\\, GA/);
  assert.ok(ev(/Tag renewal/).includes(`DTSTART;VALUE=DATE:${due.addDays(today, 45).replace(/-/g, '')}`));
  assert.match(ev(/Emissions/), /SUMMARY:OVERDUE: RAV4: Emissions/);
  assert.ok(ev(/Emissions/).includes(`DTSTART;VALUE=DATE:${today.replace(/-/g, '')}`), 'overdue things sit on today');
  assert.ok(!events.some((e) => /BRAKE/.test(e) && !/OVERDUE/.test(e) && v.schedule.find((s) => /BRAKE/.test(s.name))?.status === 'unknown'), 'jobs with no record have no date');

  // a wrong key, a replaced key and a revoked key all get nothing
  assert.equal((await fetch(base + '/calendar/gbc_' + 'x'.repeat(32) + '.ics')).status, 404);
  const { body: made2 } = await call('POST', '/api/me/calendar', {});
  assert.equal((await fetch(base + made1.path)).status, 404);
  assert.equal((await fetch(base + made2.path)).status, 200);
  await call('DELETE', '/api/me/calendar');
  assert.equal((await fetch(base + made2.path)).status, 404);
  assert.equal((await fetch(base + made2.path, { method: 'POST' })).status, 405);
});

test('history import from a spreadsheet: preview, commit, matching, no doubles', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: made } = await call('POST', '/api/vehicles', { name: 'Truck', year: 2006, make: 'Chevrolet', model: 'Silverado', odometer: 180000 });
  const url = `/api/vehicles/${made.id}/import-csv`;
  let v = (await call('GET', '/api/state')).body.vehicles[0];
  const oil = v.schedule.find((s) => s.name.startsWith('OIL'));
  const csv = [
    '\uFEFFDate,Mileage,Description,Total,Vendor,Notes,Gallons',
    `3/14/2019,"120,500",${oil.name},$64.99,Quick Lube,"said ""fine"", twice",`,
    `11/2/2020,"141,200 mi","${oil.name} + New tires","1,204.10",Tire Barn,,`,
    '2021-06-01,150000,Alignment,89,,,',
    '6/15/2021,151000,,52.10,,,21.4',
    'not a date,1,Thing,,,,',
    '1/1/2022,,No reading,,,,',
    '1/1/2999,200000,From the future,,,,',
    '',
  ].join('\r\n');

  const preview = (await call('POST', url, { csv })).body;
  assert.equal(preview.committed, false);
  assert.equal(preview.services, 3);
  assert.equal(preview.fuel, 1);
  assert.equal(preview.matched, 2);
  assert.equal(preview.skipped, 3);
  assert.deepEqual(preview.skipped_rows.map((r) => r.line), [6, 7, 8]);
  assert.deepEqual(preview.columns, { date: 'Date', odometer: 'Mileage', title: 'Description', cost: 'Total', shop: 'Vendor', notes: 'Notes', volume: 'Gallons' });
  assert.equal(preview.from, '2019-03-14');
  assert.equal((await call('GET', '/api/state')).body.vehicles[0].logs.length, 0, 'a preview writes nothing');

  assert.equal((await call('POST', url, { csv, commit: true })).body.committed, true);
  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.logs.length, 3);
  const first = v.logs.find((l) => l.date === '2019-03-14');
  assert.equal(first.odometer, 120500);
  assert.equal(first.cost_cents, 6499);
  assert.equal(first.shop, 'Quick Lube');
  assert.equal(first.notes, 'said "fine", twice');
  assert.deepEqual(first.item_ids, [oil.id]);
  const tires = v.logs.find((l) => l.date === '2020-11-02');
  assert.equal(tires.cost_cents, 120410);
  assert.deepEqual(tires.item_ids, [oil.id]);
  assert.equal(v.schedule.find((s) => s.id === oil.id).last.date, '2020-11-02', 'imported history counts toward the schedule');
  assert.equal(v.fuel.entries.length, 1);
  assert.equal(v.fuel.entries[0].volume, 21.4);

  // the same file again adds nothing, and the app's own export comes back in
  const again = (await call('POST', url, { csv, commit: true })).body;
  assert.equal(again.services + again.fuel, 0);
  assert.equal(again.skipped, 7);
  const exported = await (await fetch(base + `/api/vehicles/${made.id}/logs.csv`)).text();
  const { body: other } = await call('POST', '/api/vehicles', { name: 'Copy', odometer: 1 });
  const round = (await call('POST', `/api/vehicles/${other.id}/import-csv`, { csv: exported, commit: true })).body;
  assert.equal(round.services, 3);

  // day-first dates, semicolons, and the errors
  const eu = (await call('POST', url, { csv: 'Datum;date;odometer;service\nx;25/12/2018;100000;Timing belt\nx;05/01/2019;101000;Wipers' })).body;
  assert.equal(eu.day_first, true);
  assert.equal(eu.from, '2018-12-25');
  assert.equal(eu.to, '2019-01-05');
  assert.equal((await call('POST', url, { csv: 'when?,what\n1,2' })).status, 400);
  assert.equal((await call('POST', url, { csv: 'date,odometer,service' })).status, 400);
  assert.equal((await call('POST', url, {})).status, 400);
});

test('offline support: the worker and every file it keeps are served', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const sw = await fetch(base + '/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /javascript/);
  assert.equal(sw.headers.get('cache-control'), 'no-cache', 'a new worker is picked up straight away');
  const src = await sw.text();
  const files = JSON.parse(/const FILES = (\[[^\]]+\])/.exec(src)[1].replace(/'/g, '"'));
  assert.ok(files.includes('/app.js') && files.includes('/more.js'));
  for (const f of files) assert.equal((await fetch(base + f)).status, 200, f);
  // every script the page loads is on the worker's list
  const page = await (await fetch(base + '/')).text();
  for (const m of page.matchAll(/<script src="([^"]+)"/g)) assert.ok(files.includes('/' + m[1]), m[1]);
});

test('nested groups without a custom claim: the directory answers for the allowed and the admin group', async (t) => {
  const { idp, server, signIn } = await ssoApp(t, { OIDC_ALLOWED_GROUP: 'garage', OIDC_ADMIN_GROUP: 'garage-admins', AUTHENTIK_TOKEN: 'dir-token' });
  const person = (uid, name, groups) => ({ uid, username: name, name, email: name + '@example.com', groups });
  idp.people = [person('u-1', 'boss', ['garage', 'garage-admins']), person('u-2', 'tech', ['family', 'it-staff']), person('u-3', 'kid', ['family']), person('u-4', 'stranger', ['users'])];
  idp.groups = [
    { pk: 'pk-garage', name: 'garage', parents: [] }, { pk: 'pk-family', name: 'family', parents: ['pk-garage'] },
    { pk: 'pk-garage-admins', name: 'garage-admins', parents: [] }, { pk: 'pk-it-staff', name: 'it-staff', parents: ['pk-garage-admins'] },
    { pk: 'pk-users', name: 'users', parents: [] },
  ];
  // the default claim: only the groups someone is in directly
  const claims = (p) => ({ sub: p.uid, name: p.name, email: p.email, groups: p.groups });
  const [bossP, techP, kidP, strangerP] = idp.people;
  const admin = async (who) => (await who.call('GET', '/api/state')).body.me.admin;

  // before the directory has been read, only direct members get in
  assert.equal((await signIn(claims(techP))).done.status, 403);
  const boss = await signIn(claims(bossP));
  assert.equal(await admin(boss), true);
  assert.deepEqual(await server.directory.sync(), { people: 4, revoked: [], nested: true });

  const tech = await signIn(claims(techP)), kid = await signIn(claims(kidP));
  assert.equal(tech.done.status, 302, 'in the allowed group through a nested one');
  assert.equal(await admin(tech), true, 'in the admin group through a nested one');
  assert.equal(kid.done.status, 302);
  assert.equal(await admin(kid), false);
  assert.equal((await signIn(claims(strangerP))).done.status, 403);
  assert.equal((await tech.call('GET', '/api/admin/garages')).status, 200);

  // taking the nested group out of the admin group ends admin at the next read, without a new sign-in
  idp.groups.find((g) => g.name === 'it-staff').parents = [];
  await server.directory.sync();
  assert.equal(await admin(tech), false);
  assert.equal((await tech.call('GET', '/api/admin/garages')).status, 403);
  assert.equal(await admin(boss), true);
  // and putting the kid's group into it grants it
  idp.groups.find((g) => g.name === 'family').parents = ['pk-garage', 'pk-garage-admins'];
  await server.directory.sync();
  assert.equal(await admin(kid), true);

  // a token that cannot view groups sees direct members only, and leaves admins as they were
  idp.groups = null;
  assert.equal((await server.directory.sync()).nested, false);
  assert.equal(await admin(boss), true);
  assert.equal((await signIn(claims(techP))).done.status, 403);
});

test('console: GarageBoy Advance is a setting saved on the account', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  assert.equal((await call('GET', '/api/state')).body.settings.console, 'color');
  assert.equal((await call('PUT', '/api/me/settings', { console: 'advance' })).body.console, 'advance');
  assert.equal((await call('GET', '/api/state')).body.settings.console, 'advance');
  assert.equal((await call('PUT', '/api/me/settings', { console: '64' })).status, 400);
  // other settings leave it alone
  await call('PUT', '/api/me/settings', { call_me: 'Boss' });
  assert.equal((await call('GET', '/api/state')).body.settings.console, 'advance');
  assert.equal((await call('PUT', '/api/me/settings', { console: 'classic' })).body.console, 'classic');
  assert.equal((await call('PUT', '/api/me/settings', { console: 'color' })).body.console, 'color');
  assert.equal((await fetch(base + '/advance.js')).status, 200);
});

test('mechanic: unset until picked, then saved on the account; new body styles are accepted', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  assert.equal((await call('GET', '/api/state')).body.settings.mechanic, '', 'a new player has not picked yet');
  assert.equal((await call('PUT', '/api/me/settings', { mechanic: 'abayomi' })).body.mechanic, 'abayomi');
  assert.equal((await call('PUT', '/api/me/settings', { mechanic: 'nobody' })).status, 400);
  await call('PUT', '/api/me/settings', { console: 'advance' });
  assert.equal((await call('GET', '/api/state')).body.settings.mechanic, 'abayomi');
  assert.equal((await call('PUT', '/api/me/settings', { mechanic: 'rosie' })).body.mechanic, 'rosie');

  for (const style of ['convertible', 'sportbike', 'scooter', 'trailer', 'impala67', 'delorean', 'transam', 'beetle', 'db5', 'caddy59']) {
    const { id } = (await call('POST', '/api/vehicles', { name: style.toUpperCase(), style })).body;
    assert.equal((await call('GET', '/api/state')).body.vehicles.find((v) => v.id === id).style, style);
  }
  await call('PUT', '/api/me/settings', { dlc: { boats: true, offroad: true } });
  for (const [type, style] of [['boat', 'fishing'], ['offroad', 'snowmobile']]) {
    const { id } = (await call('POST', '/api/vehicles', { name: style.toUpperCase(), type, style })).body;
    assert.equal((await call('GET', '/api/state')).body.vehicles.find((v) => v.id === id).style, style);
  }
});

test('shop decor: bought with earned points, once each, and can be put away', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);

  const shop = async () => (await call('GET', '/api/state')).body.shop;
  assert.equal((await shop()).points, 0);
  assert.equal((await call('PUT', '/api/me/settings', { decor_buy: 'plant' })).status, 400, 'nothing earned yet');
  assert.equal((await call('PUT', '/api/me/settings', { decor_buy: 'hot-tub' })).status, 400);

  const { id } = (await call('POST', '/api/vehicles', { name: 'RAV4' })).body;
  for (let i = 1; i <= 12; i++) await call('POST', `/api/vehicles/${id}/odometer`, { miles: 1000 * i }); // 12 readings, 5 XP each
  assert.equal((await shop()).points, 60);
  assert.deepEqual((await call('PUT', '/api/me/settings', { decor_buy: 'plant' })).body.decor, { owned: ['plant'], on: ['plant'] });
  const after = await call('GET', '/api/state');
  assert.equal(after.body.shop.points, 0, 'points are XP minus what was spent');
  assert.equal(after.body.xp, 60, 'spending does not take XP or levels away');
  assert.equal((await call('PUT', '/api/me/settings', { decor_buy: 'plant' })).status, 400, 'only once');
  assert.deepEqual((await call('PUT', '/api/me/settings', { decor_on: ['clock'] })).body.decor, { owned: ['plant'], on: [] }, 'only what you own can be shown');
  assert.deepEqual((await call('PUT', '/api/me/settings', { decor_on: ['plant'] })).body.decor.on, ['plant']);
});

// ---- regression tests for the audit fixes ---------------------------------------------------------------------------

test('sign-in: any number of abandoned logins leaves the next one working, and a flow cookie cannot be forged', async (t) => {
  const { appBase, signIn } = await ssoApp(t);
  for (let i = 0; i < 600; i++) assert.equal((await fetch(appBase + '/auth/login', { redirect: 'manual' })).status, 302);
  const me = await signIn({ sub: 'u-1', name: 'Bibby', email: 'bibby@example.com' });
  assert.equal(await me.status(), 200);
  // a made-up flow cookie with a matching state is turned away before the provider is asked anything
  const res = await fetch(appBase + '/auth/callback?code=x&state=abc', { redirect: 'manual', headers: { Cookie: 'gb_flow=abc' } });
  assert.notEqual(res.headers.get('location'), '/');
  assert.equal(/gb_session=[^;]/.test(res.headers.getSetCookie().join(';')), false);
});

test('back-channel logout: a token without an expiry is taken while fresh, and each token works once', async (t) => {
  const { idp, appBase, signIn } = await ssoApp(t);
  const post = (token) => fetch(appBase + '/auth/backchannel-logout', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: token }) });
  const who = { sub: 'u-1', name: 'Bibby', email: 'bibby@example.com' };
  let me = await signIn(who);
  // what authentik sends: iss, sub, aud, iat, jti, events, sid and no exp
  const token = idp.logoutToken('gb', { sub: 'u-1', exp: undefined });
  assert.equal((await post(token)).status, 200);
  assert.equal(await me.status(), 401);
  me = await signIn(who);
  assert.equal((await post(token)).status, 400); // the same token again
  assert.equal(await me.status(), 200);
  const dated = idp.logoutToken('gb', { sub: 'u-1' });
  assert.equal((await post(dated)).status, 200);
  me = await signIn(who);
  assert.equal((await post(dated)).status, 400);
  assert.equal(await me.status(), 200);
});

test('small hardening: odd paths, future readings, HSTS, an older program on a newer database', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const server = createApp(':memory:', { baseUrl: 'https://garage.test' });
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const nul = await fetch(base + '/%00');
  assert.equal(nul.status, 404);
  assert.equal(nul.headers.get('strict-transport-security'), 'max-age=31536000');
  const { body: car } = await call('POST', '/api/vehicles', { name: 'RAV4', odometer: 100 });
  assert.equal((await call('POST', `/api/vehicles/${car.id}/odometer`, { miles: 200, date: due.addDays(due.today(), 400) })).status, 400);
  assert.equal((await call('POST', `/api/vehicles/${car.id}/odometer`, { miles: 200, date: due.today() })).status, 200);

  const plain = createApp(':memory:');
  const plainBase = await listen(plain);
  t.after(() => plain.close());
  assert.equal((await fetch(plainBase + '/healthz')).headers.get('strict-transport-security'), null); // no BASE_URL: plain http on a LAN

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-newer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'garageboy.db');
  createApp(file, { backupKeep: 0 }).close();
  const raw = new DatabaseSync(file);
  const now = raw.prepare('PRAGMA user_version').get().user_version;
  raw.exec(`PRAGMA user_version = ${now + 1}`);
  raw.close();
  assert.throws(() => createApp(file, { backupKeep: 0 }), /newer GarageBoy/);
  const again = new DatabaseSync(file);
  assert.equal(again.prepare('PRAGMA user_version').get().user_version, now + 1); // left as it was
  again.close();
});

test('entries saved without a signal: the same entry sent twice is kept once', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: car } = await call('POST', '/api/vehicles', { name: 'RAV4', odometer: 100 });
  const before = (await call('GET', '/api/state')).body.vehicles[0];
  const send = (kind, body, id) => call('POST', `/api/vehicles/${car.id}/${kind}`, body, id ? { 'X-Entry-Id': id } : {});
  assert.equal((await send('odometer', { miles: 150 }, '1700000000000-abcdef12')).status, 200);
  assert.deepEqual((await send('odometer', { miles: 150 }, '1700000000000-abcdef12')).body, { ok: true, duplicate: true });
  assert.equal((await send('logs', { title: 'Wipers', odometer: 160 }, '1700000000001-abcdef12')).status, 200);
  assert.equal((await send('logs', { title: 'Wipers', odometer: 160 }, '1700000000001-abcdef12')).status, 200);
  assert.equal((await send('fuel', { volume: 10, odometer: 170 }, '1700000000002-abcdef12')).status, 200);
  assert.equal((await send('fuel', { volume: 10, odometer: 170 }, '1700000000002-abcdef12')).status, 200);
  // a refused entry is not remembered, so the corrected one goes through under the same id
  assert.equal((await send('logs', { odometer: 180 }, '1700000000003-abcdef12')).status, 400);
  assert.equal((await send('logs', { title: 'Bulb', odometer: 180 }, '1700000000003-abcdef12')).status, 200);
  const v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.logs.length - before.logs.length, 2);
  assert.equal(v.fuel.entries.length, 1);
  assert.equal(v.readings.filter((r) => r.miles === 150).length, 1);
  // without an id nothing is held back
  assert.equal((await send('odometer', { miles: 190 })).status, 200);
  assert.equal((await send('odometer', { miles: 190 })).status, 200);
});

test('directory: a list that puts nobody in the allowed group revokes nothing', async (t) => {
  const { idp, server, signIn } = await ssoApp(t, { OIDC_ALLOWED_GROUP: 'garage', AUTHENTIK_TOKEN: 'dir-token' });
  idp.people = [{ uid: 'u-1', username: 'bibby', name: 'Bibby', email: 'bibby@example.com', groups: ['garage'] }, { uid: 'u-2', username: 'sam', name: 'Sam', email: 'sam@example.com', groups: ['garage'] }];
  await server.directory.sync();
  const me = await signIn({ sub: 'u-1', name: 'Bibby', email: 'bibby@example.com', groups: ['garage'] });
  const { body: tok } = await me.call('POST', '/api/me/token', {});
  idp.people = idp.people.map((p) => ({ ...p, groups: [] })); // the list comes back without its group data
  await assert.rejects(server.directory.sync(), /nobody in "garage"/);
  assert.equal(await me.status(), 200);
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/summary`, { headers: { Authorization: 'Bearer ' + tok.token } })).status, 200);
  // one person leaving the group is still acted on
  idp.people = [{ ...idp.people[0], groups: [] }, { ...idp.people[1], groups: ['garage'] }];
  assert.deepEqual((await server.directory.sync()).revoked, ['bibby@example.com']);
  assert.equal(await me.status(), 401);
});

test('invites: one picked from the directory is for that account; a share-only member cannot touch a bigger invite', async (t) => {
  const { idp, server, signIn } = await ssoApp(t, { AUTHENTIK_TOKEN: 'dir-token' });
  const p = (uid, name) => ({ uid, username: name.toLowerCase(), name, email: `${name.toLowerCase()}@example.com` });
  idp.people = [p('u-1', 'Bibby'), p('u-2', 'Sam'), p('u-3', 'Mallory'), p('u-4', 'Helper')];
  await server.directory.sync();
  const claims = (uid, name, extra = {}) => ({ sub: uid, name, email: `${name.toLowerCase()}@example.com`, ...extra });
  const bibby = await signIn(claims('u-1', 'Bibby'));
  const { body: car } = await bibby.call('POST', '/api/vehicles', { name: 'RAV4', odometer: 5 });
  assert.deepEqual((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { uid: 'u-2', perms: ['meter', 'log'] })).body, { status: 'invited' });
  // another directory account reporting Sam's address does not get Sam's invite
  const mallory = await signIn(claims('u-3', 'Mallory', { email: 'sam@example.com', email_verified: false }));
  assert.equal((await mallory.call('GET', '/api/state')).body.vehicles.length, 0);
  // with the directory connected an address cannot be typed, not even the address of someone on the list
  assert.equal((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email: 'typed@example.com', perms: ['meter'] })).status, 400);
  assert.equal((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email: 'sam@example.com' })).status, 400);
  assert.deepEqual((await bibby.call('GET', '/api/state')).body.vehicles[0].invites_by_email, []);

  // someone holding only SHARE: may not strip or withdraw an invite that carries what they lack
  const helper = await signIn(claims('u-4', 'Helper'));
  await bibby.call('POST', `/api/vehicles/${car.id}/share`, { uid: 'u-4', perms: ['share'] });
  assert.equal((await helper.call('PUT', `/api/vehicles/${car.id}/perms`, { email: 'sam@example.com', perms: [] })).status, 403);
  assert.equal((await helper.call('POST', `/api/vehicles/${car.id}/unshare`, { email: 'sam@example.com' })).status, 403);
  assert.equal((await bibby.call('PUT', `/api/vehicles/${car.id}/perms`, { email: 'sam@example.com', perms: ['meter'] })).status, 200);

  const sam = await signIn(claims('u-2', 'Sam'));
  const mine = (await sam.call('GET', '/api/state')).body.vehicles;
  assert.equal(mine.length, 1);
  assert.deepEqual(mine[0].perms, ['meter']);
});

test('ntfy: a title outside Latin-1 is sent encoded, and topics can be held to a prefix', async (t) => {
  const sent = [];
  // like the real fetch, this refuses a header value that is not Latin-1
  const fakeFetch = async (url, init = {}) => { new Headers(init.headers); sent.push({ url: String(url), title: init.headers.Title }); return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  const { call, dongle } = await obdRig(t, { vehicle: { name: 'Škoda 🚗' }, config: { fetch: fakeFetch, ntfy: { url: 'https://ntfy.test/', topicPrefix: 'garage-' }, notifyHour: 0 } });
  assert.equal(configFromEnv({ NTFY_URL: 'https://ntfy.test', NTFY_TOPIC_PREFIX: 'garage-' }).ntfy.topicPrefix, 'garage-');
  assert.throws(() => configFromEnv({ NTFY_URL: 'https://ntfy.test', NTFY_TOPIC_PREFIX: 'a/b' }), /NTFY_TOPIC_PREFIX/);
  assert.equal((await call('PUT', '/api/me/settings', { notify: { topic: 'someone-elses', enabled: true } })).status, 400);
  assert.equal((await call('PUT', '/api/me/settings', { notify: { topic: 'garage-bibby', enabled: true } })).status, 200);
  dongle.drive(commute(20), FAULTS.misfire);
  await dongle.upload();
  for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1); // the alert about the new code went out
  const m = /^=\?UTF-8\?B\?(.+)\?=$/.exec(sent[0].title);
  assert.ok(m, sent[0].title);
  assert.match(Buffer.from(m[1], 'base64').toString(), /Škoda 🚗/i);
});

test('renewals: one on the 31st comes back to the 31st', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: car } = await call('POST', '/api/vehicles', { name: 'RAV4', odometer: 5 });
  const year = Number(due.today().slice(0, 4)) + 1;
  const { body: d } = await call('POST', `/api/vehicles/${car.id}/dates`, { name: 'Parking permit', due_date: `${year}-01-31`, repeat_months: 1 });
  const next = async () => { await call('POST', `/api/dates/${d.id}/done`, {}); return (await call('GET', '/api/state')).body.vehicles[0].dates.find((x) => x.id === d.id).due_date; };
  const feb = await next();
  assert.match(feb, new RegExp(`^${year}-02-2[89]$`));
  assert.equal(await next(), `${year}-03-31`);
  assert.equal(await next(), `${year}-04-30`);
  assert.equal(await next(), `${year}-05-31`);
});

test('import: a semicolon sheet with decimal commas is read as written, and the preview shows rows', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: made } = await call('POST', '/api/vehicles', { name: 'Golf', odometer: 200000, unit: 'km' });
  const url = `/api/vehicles/${made.id}/import-csv`;
  const eu = ['Date;km;Service;Cost', '14.03.2019;120.500;Oil;45,50', '02.11.2020;141.200;Tires;1.204,10'].join('\n');
  const a = (await call('POST', url, { csv: eu })).body;
  assert.equal(a.decimal_comma, true);
  assert.deepEqual(a.sample.map((r) => [r.odometer, r.cost_cents]), [[120500, 4550], [141200, 120410]]);
  // semicolons with plain decimal points stay as they are
  const mixed = ['Date;Odometer;Service;Cost', '2019-03-14;120500;Oil;45.50'].join('\n');
  const b = (await call('POST', url, { csv: mixed })).body;
  assert.equal(b.decimal_comma, false);
  assert.deepEqual([b.sample[0].odometer, b.sample[0].cost_cents], [120500, 4550]);
  // commas as separators: a comma inside a number is between thousands
  const us = ['Date,Odometer,Service,Cost', '3/14/2019,"120,500",Oil,"1,204.10"'].join('\n');
  const c = (await call('POST', url, { csv: us })).body;
  assert.deepEqual([c.sample[0].odometer, c.sample[0].cost_cents], [120500, 120410]);
});

test('import: mixed number styles in one sheet, and rows worth a second look', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: made } = await call('POST', '/api/vehicles', { name: 'Mix', odometer: 90000 });
  const url = `/api/vehicles/${made.id}/import-csv`;
  // a decimal-comma sheet where one cost was typed with a point and the odometer uses a comma between thousands
  const mixed = ['Date;Odometer;Service;Cost', '14.03.2019;47,500;Oil;45,50', '02.11.2020;61,200;Tires;89.99'].join('\n');
  const a = (await call('POST', url, { csv: mixed })).body;
  assert.deepEqual(a.sample.map((r) => [r.odometer, r.cost_cents]), [[47500, 4550], [61200, 8999]]);
  assert.deepEqual(a.check, []);
  // a slipped digit and an unlikely cost are pointed out, by line, before anything is saved
  const odd = ['Date,Odometer,Service,Cost', '2019-03-14,47500,Oil,45.50', '2020-11-02,6120,Tires,400', '2021-05-01,70000,Brakes,9000'].join('\n');
  const b = (await call('POST', url, { csv: odd })).body;
  assert.deepEqual(b.check.map((c) => c.line), [3, 4]);
  assert.match(b.check[0].reason, /far below/);
  assert.match(b.check[1].reason, /looks high/);
});

test('a fill-up can be corrected, and its meter reading moves with it', async (t) => {
  const server = createApp(':memory:');
  const base = await listen(server);
  t.after(() => server.close());
  const { call } = client(base);
  const { body: made } = await call('POST', '/api/vehicles', { name: 'Typo', odometer: 53000 });
  const f = (await call('POST', `/api/vehicles/${made.id}/fuel`, { odometer: 535005, volume: 12, cost: 40 })).body;
  let v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.odometer, 535005);
  assert.equal((await call('PUT', `/api/fuel/${f.id}`, { date: v.fuel.entries[0].date, odometer: 53505, volume: 12.5, cost: 41, full: false })).status, 200);
  v = (await call('GET', '/api/state')).body.vehicles[0];
  assert.equal(v.odometer, 53505);
  assert.deepEqual([v.fuel.entries[0].odometer, v.fuel.entries[0].volume, v.fuel.entries[0].cost_cents, !!v.fuel.entries[0].full], [53505, 12.5, 4100, false]);
  assert.equal(v.readings.filter((r) => r.fuel_id === f.id)[0].miles, 53505);
  assert.equal((await call('PUT', `/api/fuel/${f.id}`, { odometer: 53505, volume: 0 })).status, 400);
  assert.equal((await call('PUT', '/api/fuel/9999', { odometer: 1, volume: 1 })).status, 404);
});

test('invites typed before the directory was connected are tied to the one person who has that address', async (t) => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-invites-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const idp = mockIdp();
  idp.base = await listen(idp.server);
  const probe = http.createServer();
  const appBase = await listen(probe);
  await new Promise((r) => probe.close(r));
  const start = async (env = {}) => {
    const server = createApp(path.join(dir, 'garageboy.db'), { quiet: true, backupKeep: 0, ...configFromEnv({
      BASE_URL: appBase, OIDC_ISSUER: idp.base + '/application/o/garageboy/', OIDC_CLIENT_ID: 'gb', OIDC_CLIENT_SECRET: 'shh', ...env }) });
    await new Promise((r) => server.listen(Number(new URL(appBase).port), '127.0.0.1', r));
    return server;
  };
  const signIn = async (person) => {
    const u = client(appBase);
    idp.person = person;
    const a = await u.call('GET', '/auth/login');
    const b = await u.call('GET', a.location);
    await u.call('GET', b.location);
    return u;
  };
  const claims = (uid, name, extra = {}) => ({ sub: uid, name, email: `${name.toLowerCase()}@example.com`, ...extra });
  t.after(() => idp.server.close());

  // no directory: an address is typed
  let server = await start();
  let bibby = await signIn(claims('u-1', 'Bibby'));
  const { body: car } = await bibby.call('POST', '/api/vehicles', { name: 'RAV4', odometer: 5 });
  for (const email of ['sam@example.com', 'nobody@example.com']) assert.deepEqual((await bibby.call('POST', `/api/vehicles/${car.id}/share`, { email })).body, { status: 'invited' });
  assert.deepEqual((await bibby.call('GET', '/api/state')).body.vehicles[0].invites_by_email, ['nobody@example.com', 'sam@example.com']);
  await new Promise((r) => server.close(r));

  // the directory is connected
  const p = (uid, name) => ({ uid, username: name.toLowerCase(), name, email: `${name.toLowerCase()}@example.com` });
  idp.people = [p('u-1', 'Bibby'), p('u-2', 'Sam'), p('u-3', 'Mallory')];
  server = await start({ AUTHENTIK_TOKEN: 'dir-token' });
  t.after(() => server.close());
  await server.directory.sync();
  bibby = await signIn(claims('u-1', 'Bibby'));
  assert.deepEqual((await bibby.call('GET', '/api/state')).body.vehicles[0].invites_by_email, ['nobody@example.com']);
  const mallory = await signIn(claims('u-3', 'Mallory', { email: 'sam@example.com' }));
  assert.equal((await mallory.call('GET', '/api/state')).body.vehicles.length, 0);
  const sam = await signIn(claims('u-2', 'Sam'));
  assert.equal((await sam.call('GET', '/api/state')).body.vehicles.length, 1);
  // the leftover can still be withdrawn
  assert.equal((await bibby.call('POST', `/api/vehicles/${car.id}/unshare`, { email: 'nobody@example.com' })).status, 200);
  assert.deepEqual((await bibby.call('GET', '/api/state')).body.vehicles[0].invites, []);
});
