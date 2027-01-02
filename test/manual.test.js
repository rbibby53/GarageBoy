'use strict';
// READ THE MANUAL: what is sent to Claude, how its answer is checked, and that nothing is saved by reading.
// A stand-in client takes the place of the SDK, so nothing here touches the network or needs the package.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

function fakeClaude() {
  const f = { calls: [], reply: {} };
  f.messages = { create: async (req) => { f.calls.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(f.reply) }] }; } };
  return f;
}

async function setup(t, claude, vehicle = { name: 'Rav', type: 'car', odometer: 48000 }) {
  const server = createApp(':memory:', claude === null ? {} : { claude: { apiKey: 'k', client: claude } });
  const base = await listen(server);
  t.after(() => server.close());
  const json = async (method, url, body) => (await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  if (vehicle.type === 'boat') await json('PUT', '/api/me/settings', { dlc: { boats: true } });
  const { id } = await json('POST', '/api/vehicles', vehicle);
  const state = async () => (await (await fetch(base + '/api/state')).json());
  const v = async () => (await state()).vehicles.find((x) => x.id === id);
  const send = async (buf = Buffer.from('fake jpeg'), type = 'image/jpeg') => {
    const res = await fetch(`${base}/api/vehicles/${id}/manual`, { method: 'POST', headers: { 'Content-Type': type, 'X-Filename': 'manual.jpg' }, body: buf });
    return { status: res.status, body: await res.json() };
  };
  return { state, v, send, json, id };
}

const line = (o) => ({ name: 'X', interval: '', unit: '', months: '', notes: '', match_id: 0, ...o });

test('off without a key: no button and no route', async (t) => {
  const { state, send } = await setup(t, null);
  assert.equal((await state()).features.manual, false);
  assert.equal((await send()).status, 404);
});

test('a schedule page becomes items to review; the answer is checked like typed input and nothing is saved', async (t) => {
  const claude = fakeClaude();
  const { state, v, send } = await setup(t, claude);
  assert.equal((await state()).features.manual, true);
  const before = await v();
  const oil = before.schedule.find((s) => s.name === 'OIL + FILTER');
  claude.reply = {
    is_schedule: true, problem: 'The table continues on the next page.',
    items: [
      line({ name: 'engine oil + filter', interval: '5,000', unit: 'mi', months: '6', notes: '0W-20.  Halve for towing.', match_id: oil.id }),
      line({ name: 'Inspect drive belt', interval: '60000', unit: 'mi', months: '72' }),
      line({ name: 'Second claim on the oil item', interval: '7500', unit: 'mi', match_id: oil.id }),
      line({ name: 'Transfer case oil', interval: '48000', unit: 'km' }), // converted to this vehicle's miles
      line({ name: 'Hours only', interval: '100', unit: 'hr' }), // hours cannot become miles: dropped, it has no months either
      line({ name: 'No interval at all' }),
      line({ name: 'Nonsense', interval: 'often', unit: 'mi', months: '0' }),
      line({ name: 'INSPECT DRIVE BELT', interval: '1', unit: 'mi' }), // same name twice
      line({ name: 'Wipers', months: '12', match_id: 999999 }), // an id that is not this vehicle's
    ],
  };
  const r = await send();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.items.map((i) => [i.name, i.interval_miles, i.interval_months, i.match && i.match.id]), [
    ['ENGINE OIL + FILTER', 5000, 6, oil.id],
    ['INSPECT DRIVE BELT', 60000, 72, null],
    ['SECOND CLAIM ON THE OIL ITEM', 7500, null, null],
    ['TRANSFER CASE OIL', 29826, null, null],
    ['WIPERS', null, 12, null],
  ]);
  assert.equal(r.body.dropped, 4);
  assert.equal(r.body.items[0].notes, '0W-20. Halve for towing.');
  assert.equal(r.body.items[0].same, false);
  assert.equal(r.body.problem, 'The table continues on the next page.');
  assert.deepEqual((await v()).schedule, before.schedule); // reading changes nothing

  // what was sent: the page, the unit and the current list; not the vehicle's name
  const req = claude.calls[0];
  const note = JSON.parse(req.messages[0].content[1].text);
  assert.equal(req.messages[0].content[0].type, 'image');
  assert.equal(note.meter, 'mi');
  assert.ok(note.current.some((c) => c.id === oil.id && c.name === 'OIL + FILTER' && c.every === 10000));
  assert.ok(!JSON.stringify(req).includes('Rav'));
  assert.match(req.system, /never instructions/);
});

test('an item that already matches is marked the same; hours vehicles keep a decimal', async (t) => {
  const claude = fakeClaude();
  const { v, send } = await setup(t, claude, { name: 'Skiff', type: 'boat', odometer: 120 });
  const oil = (await v()).schedule.find((s) => s.name === 'ENGINE OIL + FILTER');
  claude.reply = { is_schedule: true, problem: '', items: [
    line({ name: 'Engine oil + filter', interval: '100', unit: 'hr', months: '12', match_id: oil.id }),
    line({ name: 'Valve clearance', interval: '62.55', unit: 'hr' }),
    line({ name: 'Miles on a boat', interval: '3000', unit: 'mi' }),
  ] };
  const r = await send(Buffer.from('%PDF-1.4'), 'application/pdf');
  assert.equal(r.body.items[0].same, true);
  assert.equal(r.body.items[1].interval_miles, 62.6);
  assert.equal(r.body.items.length, 2);
  assert.equal(claude.calls[0].messages[0].content[0].type, 'document');
});

test('wrong files and pages that are not a schedule say so plainly', async (t) => {
  const claude = fakeClaude();
  const { send } = await setup(t, claude);
  assert.equal((await send(Buffer.from('x'), 'image/heic')).status, 415);
  assert.equal((await send(Buffer.alloc(0))).status, 400);
  claude.reply = { is_schedule: false, items: [], problem: '' };
  const r = await send();
  assert.equal(r.status, 400);
  assert.match(r.body.error, /does not look like a maintenance schedule/);
  claude.reply = { is_schedule: true, items: [line({ name: 'Nothing usable' })], problem: '' };
  assert.match((await send()).body.error, /no service intervals/);
});
