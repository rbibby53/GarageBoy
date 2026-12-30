'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const due = require('../lib/due');
const { createApp } = require('../server');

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

test('API round trip', async (t) => {
  const server = createApp(':memory:');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: res.headers.get('content-type').includes('json') ? await res.json() : await res.text() };
  };

  assert.equal((await call('GET', '/healthz')).status, 200);
  assert.equal((await call('GET', '/')).status, 200);
  assert.equal((await call('GET', '/..%2fserver.js')).status, 404);
  assert.equal((await call('POST', '/api/vehicles', { name: '' })).status, 400);

  const { body: made } = await call('POST', '/api/vehicles', { name: 'RAV4', year: 2019, make: 'Toyota', model: 'RAV4', odometer: 50000 });
  let state = (await call('GET', '/api/state')).body;
  let v = state.vehicles[0];
  assert.equal(v.id, made.id);
  assert.equal(v.odometer, 50000);
  assert.ok(v.schedule.length >= 8);
  assert.ok(v.schedule.every((s) => s.status === 'unknown'));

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

  // edit the record, CSV, export / import
  assert.equal((await call('PUT', `/api/logs/${log.body.id}`, { odometer: 50200, title: '=SUM(A1)', item_ids: [oil.id] })).status, 200);
  const csv = await call('GET', `/api/vehicles/${v.id}/logs.csv`);
  assert.match(csv.body, /50200,'=SUM\(A1\)/);
  const backup = (await call('GET', '/api/export')).body;
  await call('DELETE', `/api/vehicles/${v.id}`);
  assert.equal((await call('GET', '/api/state')).body.vehicles.length, 0);
  assert.equal((await call('POST', '/api/import', { nope: 1 })).status, 400);
  assert.equal((await call('POST', '/api/import', backup)).status, 200);
  state = (await call('GET', '/api/state')).body;
  assert.equal(state.vehicles[0].logs.length, 1);
  assert.equal(state.vehicles[0].logs[0].item_ids.length, 1);

  // demo vehicle has a bit of everything
  await call('POST', '/api/demo', {});
  const demo = (await call('GET', '/api/state')).body.vehicles[1];
  const statuses = new Set(demo.schedule.map((s) => s.status));
  for (const s of ['overdue', 'soon', 'ok', 'unknown']) assert.ok(statuses.has(s), `demo has ${s}`);
  assert.ok(demo.estimate.miles > demo.odometer);
  assert.ok(demo.logs.every((l) => l.title));
});
