'use strict';
// WHAT DO THESE CODES MEAN: what is sent to Claude, how its answer is checked, and what happens when it cannot
// answer. A stand-in client takes the place of the SDK, so nothing here touches the network or needs the package.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const due = require('../lib/due');
const { createApp } = require('../server');
const { parseCodes } = require('../lib/codes');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

class APIError extends Error { constructor(status, message) { super(message); this.status = status; } }
class PaymentRequiredError extends APIError {}
const errors = { APIError, PaymentRequiredError };

function fakeClaude() {
  const f = { calls: [], reply: {}, stop: 'end_turn', error: null };
  f.messages = {
    create: async (req) => {
      f.calls.push(req);
      if (f.error) throw f.error;
      return { stop_reason: f.stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: typeof f.reply === 'string' ? f.reply : JSON.stringify(f.reply) }] };
    },
  };
  return f;
}

const VIN = '2T3P1RFV8KC012345';
const GOOD = {
  summary: 'The catalytic converter is not cleaning the exhaust as well as it should.',
  urgency: 'soon',
  urgency_why: 'It will fail an emissions test and can get worse.',
  first_checks: ['Look for an exhaust leak ahead of the rear oxygen sensor.'],
  codes: [{ code: 'P0420', known: true, meaning: 'Catalyst efficiency is below the threshold on bank 1.', causes: [
    { cause: 'Worn catalytic converter', fix: 'Replace the converter.', who: 'shop' },
    { cause: 'Ageing rear oxygen sensor', fix: 'Replace the sensor.', who: 'diy' },
  ] }],
};

async function setup(t, claude) {
  const server = createApp(':memory:', claude === null ? {} : { claude: { apiKey: 'k', client: claude, errors, ...claude.cfg } });
  const base = await listen(server);
  t.after(() => server.close());
  const json = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const { body: v } = await json('POST', '/api/vehicles', { name: 'Ravioli', year: 2019, make: 'Toyota', model: 'RAV4', vin: VIN, plate: 'GUS 123', odometer: 48000 });
  const ask = (codes, symptoms) => json('POST', `/api/vehicles/${v.id}/codes/explain`, { codes, symptoms });
  return { json, ask, id: v.id, state: async () => (await json('GET', '/api/state')).body };
}

test('codes are read from what people type', () => {
  assert.deepEqual(parseCodes('p0420, P0171;p0420  u0100'), ['P0420', 'P0171', 'U0100']);
  assert.deepEqual(parseCodes(['b1abc']), ['B1ABC']);
  assert.throws(() => parseCodes(''), /enter a trouble code/);
  assert.throws(() => parseCodes('check engine'), /not a trouble code/);
  assert.throws(() => parseCodes('P0001 P0002 P0003 P0004 P0005 P0006 P0007 P0008 P0009'), /up to 8/);
});

test('off without a key: no section, no route', async (t) => {
  const { state, ask } = await setup(t, null);
  assert.equal((await state()).features.codes, false);
  assert.equal((await ask('P0420')).status, 404);
});

test('a typed code is explained for this vehicle; the answer is checked', async (t) => {
  const claude = fakeClaude();
  const { state, ask, json, id } = await setup(t, claude);
  assert.equal((await state()).features.codes, true);
  await json('POST', `/api/vehicles/${id}/logs`, { date: due.addDays(due.today(), -10), odometer: 47000, title: 'Spark plugs', shop: 'Main Street Tire', cost: '210', notes: 'paid by card' });

  claude.reply = { ...GOOD, urgency: 'panic', first_checks: ['a', 'b', 'c', 'd', 'e'],
    codes: [...GOOD.codes, { code: 'P9999', known: true, meaning: 'not asked', causes: [] }, { code: 'P1135', known: false, meaning: 'Specific to the maker.', causes: [{ cause: 'guess', fix: 'guess', who: 'diy' }] }] };
  const r = await ask('p0420 p1135', 'rough idle when cold');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.urgency, 'soon'); // not one of the choices: the careful one
  assert.equal(r.body.first_checks.length, 4);
  assert.deepEqual(r.body.codes.map((c) => c.code), ['P0420', 'P1135']); // only what was asked, in that order
  assert.equal(r.body.codes[0].causes[1].who, 'diy');
  assert.equal(r.body.codes[1].known, false);
  assert.deepEqual(r.body.codes[1].causes, []); // no causes for a code whose meaning is not certain

  const sent = claude.calls[0];
  assert.equal(sent.model, 'claude-haiku-5-5');
  assert.equal(sent.output_config.format.type, 'json_schema');
  const told = JSON.parse(sent.messages[0].content[0].text);
  assert.deepEqual(told.vehicle, { year: 2019, make: 'Toyota', model: 'RAV4', kind: 'car' });
  assert.deepEqual(told.meter, { reading: 48000, unit: 'mi' });
  assert.deepEqual(told.codes, [{ code: 'P0420', state: 'typed', generic_meaning: 'Catalyst efficiency below threshold (bank 1)' }, { code: 'P1135', state: 'typed' }]);
  assert.equal(told.symptoms, 'rough idle when cold');
  assert.deepEqual(told.recent_service, [{ what: 'Spark plugs', days_ago: 10, mi_ago: 1000 }]);
  for (const secret of ['Ravioli', VIN, 'GUS 123', 'Main Street Tire', 'paid by card']) assert.ok(!JSON.stringify(sent).includes(secret), secret);

  // the same question again is answered from memory; a different one is asked
  assert.deepEqual((await ask('P1135 P0420 ', 'rough idle when cold')).body.codes.map((c) => c.code), ['P1135', 'P0420']);
  assert.equal(claude.calls.length, 2); // another order is another question
  await ask('p0420 p1135', 'rough idle when cold');
  assert.equal(claude.calls.length, 2);

  assert.equal((await ask('hello')).status, 400);
  assert.equal((await ask('')).status, 400);
  assert.equal((await json('POST', '/api/vehicles/999/codes/explain', { codes: 'P0420' })).status, 404);
  assert.equal(claude.calls.length, 2);
});

test("the dongle's codes go with their state and freeze frame", async (t) => {
  const claude = fakeClaude();
  const { ask, json } = await setup(t, claude);
  const { body: dev } = await json('POST', '/api/obd/devices', { name: 'DONGLE' });
  const rec = { id: crypto.randomUUID(), kind: 'check', vin: VIN, at: new Date().toISOString(), codes: [{ code: 'P0420', state: 'stored', freeze: { rpm: 2100, coolant_c: 88 } }, { code: 'P0171', state: 'pending' }] };
  const up = await json('POST', '/api/obd/report', { v: 1, records: [rec] }, { Authorization: `Bearer ${dev.token}` });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  claude.reply = GOOD;
  const r = await ask(['P0420', 'P0171']);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.codes[1].meaning, /too lean/); // nothing came back for it: the built-in meaning
  const told = JSON.parse(claude.calls[0].messages[0].content[0].text);
  assert.deepEqual(told.codes[0], { code: 'P0420', state: 'active', generic_meaning: 'Catalyst efficiency below threshold (bank 1)', freeze: { rpm: 2100, coolant_c: 88 } });
  assert.equal(told.codes[1].state, 'pending');
});

test('when Claude cannot answer it says so and pauses; a daily limit stops it', async (t) => {
  const quiet = console.error;
  console.error = () => {};
  t.after(() => { console.error = quiet; });
  const claude = fakeClaude();
  const { ask } = await setup(t, claude);
  claude.stop = 'refusal';
  const no = await ask('P0420');
  assert.equal(no.status, 503);
  assert.match(no.body.error, /could not be explained/);
  claude.stop = 'end_turn';
  claude.reply = { ...GOOD, summary: '' };
  assert.equal((await ask('P0420')).status, 503); // an empty answer is no answer
  claude.error = new PaymentRequiredError(402, 'budget');
  const spent = await ask('P0420');
  assert.equal(spent.status, 503);
  assert.match(spent.body.error, /not available right now/);
  claude.error = null;
  claude.reply = GOOD;
  assert.equal((await ask('P0420')).status, 503); // paused: not asked again
  assert.equal(claude.calls.length, 3);

  const limited = fakeClaude();
  limited.cfg = { dailyLimit: 1 };
  limited.reply = GOOD;
  const two = await setup(t, limited);
  assert.equal((await two.ask('P0420')).status, 200);
  const over = await two.ask('P0300');
  assert.equal(over.status, 503);
  assert.match(over.body.error, /enough questions for today/);
  assert.equal(limited.calls.length, 1);
});
