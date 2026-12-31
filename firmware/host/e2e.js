'use strict';
// The firmware's own code against the real server: drive a simulated car, post what the
// firmware queued, and give the server's answer back to it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../../server');

(async () => {
  const bin = process.argv[2];
  const run = (args, input) => execFileSync(bin, args, { input, encoding: 'utf8', maxBuffer: 1 << 26 });
  const server = createApp(':memory:');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = {}) => (await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) })).json();
  try {
    const { id } = await call('POST', '/api/vehicles', { name: 'CAR', year: 2019, vin: 'JTMS1M00000000001' });
    await call('PUT', `/api/vehicles/${id}/obd`, { trips: true });
    const { token } = await call('POST', '/api/obd/devices', { name: 'HOST' });
    const upload = async (dir, answer = true) => {
      const res = await fetch(base + '/api/obd/report', { method: 'POST', body: run(['batch', dir]), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
      const text = await res.text();
      assert.equal(res.status, 200, text);
      return { left: Number(run(['settle', dir], answer ? text : '')), results: JSON.parse(text).results };
    };
    const start = String(Math.floor(Date.now() / 1000) - 3600);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbe2e-'));
    run(['drive', dir, start, '1']);
    let out = await upload(dir, false); // the answer never arrives
    assert.deepEqual([out.left, ...out.results.map((r) => r.status + (r.error || ''))], [3, 'ok', 'ok', 'ok']);
    out = await upload(dir);
    assert.deepEqual([out.left, ...out.results.map((r) => r.status)], [0, 'duplicate', 'duplicate', 'duplicate']);

    const { obd, odometer } = (await call('GET', '/api/state')).vehicles[0];
    assert.equal(odometer, Math.floor((93845.2 + 12 + 230 * 50 / 3600) / 1.609344));
    assert.equal(obd.codes[0].code, 'P0301');
    assert.deepEqual(obd.codes[0].freeze, { rpm: 750, coolant_c: 90 });
    assert.deepEqual([obd.battery.rest, obd.battery.running], [12.5, 14.2]);
    assert.equal(obd.emissions.status, 'light_on');
    assert.equal(obd.trips[0].duration_s, 900);
    assert.ok(Math.abs(obd.trips[0].distance - 9.5) < 0.2, String(obd.trips[0].distance));
    assert.equal(obd.events[0].reason, 'code');

    // Codes cleared from the website: the firmware reads the request out of the server's answer.
    assert.deepEqual(await call('POST', `/api/vehicles/${id}/obd/requests`, { do: 'clear' }), { ok: true });
    const res = await fetch(base + '/api/obd/report', { method: 'POST', body: run(['batch', dir, 'JTMS1M00000000001']), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    run(['clear', dir], await res.text());
    out = await upload(dir);
    assert.deepEqual([out.left, ...out.results.map((r) => r.status + (r.error || ''))], [0, 'ok', 'ok', 'ok']);
    const after = (await call('GET', '/api/state')).vehicles[0].obd;
    assert.deepEqual([after.requests.clear.status, after.codes.length, after.cleared[0].code], ['cleared', 0, 'P0301']);

    // A 2013 RAV4, answering with frames captured from 2014 and 2015 cars.
    await call('POST', '/api/vehicles', { name: 'RAV4', year: 2013, vin: '2T3DFREV0DW000001' });
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'gbe2e-'));
    run(['drive', own, start, 't']);
    out = await upload(own);
    assert.equal(out.left, 0);
    assert.ok(out.results.every((r) => r.status === 'ok' || r.status === 'ignored'), JSON.stringify(out.results));
    const rav4 = (await call('GET', '/api/state')).vehicles.find((v) => v.name === 'RAV4');
    assert.equal(rav4.odometer, Math.floor(153599 / 1.609344 + 0.01));
    assert.deepEqual(rav4.obd.extra.tires.list.map((x) => x.pressure), [36, 36, 35, 37]);
    assert.equal(rav4.obd.extra.tank.amount, 14.1);
    assert.equal(rav4.obd.events.length, 1);
    console.log('end to end: ok');
  } finally {
    server.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
