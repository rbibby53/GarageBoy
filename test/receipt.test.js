'use strict';
// READ A RECEIPT: what is sent to Claude, how its answer is checked, and what happens when it cannot answer.
// A stand-in client takes the place of the SDK, so nothing here touches the network or needs the package.
const test = require('node:test');
const assert = require('node:assert/strict');
const due = require('../lib/due');
const { createApp, configFromEnv } = require('../server');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));

class APIError extends Error { constructor(status, message) { super(message); this.status = status; } }
class PaymentRequiredError extends APIError {}
class BadRequestError extends APIError {}
const errors = { APIError, PaymentRequiredError, BadRequestError };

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

const GOOD = { is_receipt: true, date: '2026-12-30', meter: '48,210', item_ids: [], other_work: 'Alignment', cost: '$184.37', shop: 'Main Street Tire', notes: '0W-20 full synthetic, filter 04152-YZZA6', problem: '' };

async function setup(t, claude) {
  const server = createApp(':memory:', claude === null ? {} : { claude: { apiKey: 'k', client: claude, errors, ...claude.cfg } });
  const base = await listen(server);
  t.after(() => server.close());
  const json = async (method, url, body) => (await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const { id } = await json('POST', '/api/vehicles', { name: 'Rav', type: 'car', odometer: 48000 });
  const state = await (await fetch(base + '/api/state')).json();
  const v = state.vehicles.find((x) => x.id === id);
  const send = async (buf = Buffer.from('fake jpeg'), type = 'image/jpeg', headers = { 'X-Filename': 'receipt.jpg' }) => {
    const res = await fetch(`${base}/api/vehicles/${id}/receipt`, { method: 'POST', headers: { 'Content-Type': type, ...headers }, body: buf });
    return { status: res.status, body: await res.json() };
  };
  return { state, v, send, json, base };
}

test('off without a key: no button, no route, and the key needs the package', async (t) => {
  const { state, send } = await setup(t, null);
  assert.equal(state.features.receipt, false);
  assert.equal((await send()).status, 404);
  assert.equal(configFromEnv({}).claude, undefined);
  assert.throws(() => configFromEnv({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'gateway:8011' }), /ANTHROPIC_BASE_URL|not installed/);
});

test('a receipt fills the form fields; the answer is checked like typed input', async (t) => {
  const claude = fakeClaude();
  const { state, v, send, base } = await setup(t, claude);
  assert.equal(state.features.receipt, true);
  const oil = v.schedule.find((s) => /OIL/.test(s.name));
  claude.reply = { ...GOOD, item_ids: [oil.id, 999999, oil.id] };
  const r = await send();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { date: '2026-12-30', odometer: 48210, item_ids: [oil.id], title: 'Alignment', cost: '184.37', shop: 'Main Street Tire', notes: '0W-20 full synthetic, filter 04152-YZZA6', problem: '' });

  const sent = claude.calls[0];
  assert.equal(sent.model, 'claude-haiku-5-5');
  assert.equal(sent.output_config.format.type, 'json_schema');
  const [file, note] = sent.messages[0].content;
  assert.deepEqual(file, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('fake jpeg').toString('base64') } });
  const told = JSON.parse(note.text);
  assert.deepEqual(Object.keys(told), ['meter', 'today', 'services']);
  assert.ok(told.services.some((s) => s.id === oil.id && s.name === oil.name));
  assert.ok(!JSON.stringify(sent).includes('Rav')); // the vehicle's name stays here

  // a PDF goes as a document; what cannot be trusted comes back blank, never guessed
  claude.reply = { ...GOOD, date: due.addDays(due.today(), 30), meter: 'about 50k', cost: 'n/a', shop: 'x'.repeat(200), problem: 'The total is torn off.' };
  const p = await send(Buffer.from('%PDF-1.7'), 'application/pdf');
  assert.equal(claude.calls[1].messages[0].content[0].type, 'document');
  assert.equal(p.body.date, '');
  assert.equal(p.body.odometer, null);
  assert.equal(p.body.cost, '');
  assert.equal(p.body.shop.length, 60);
  assert.equal(p.body.problem, 'The total is torn off.');
  // nothing was saved by reading
  const after = await (await fetch(`${base}/api/state`)).json();
  assert.equal(after.vehicles[0].logs.length, 0);
});

test('wrong files and unreadable receipts say so plainly', async (t) => {
  const claude = fakeClaude();
  const { send } = await setup(t, claude);
  assert.equal((await send(Buffer.from('x'), 'image/heic')).status, 415);
  assert.equal((await send(Buffer.alloc(0))).status, 400);
  assert.equal((await send(Buffer.from('x'), 'image/jpeg', {})).status, 400); // no X-Filename: not from the app
  assert.equal(claude.calls.length, 0);
  claude.reply = { ...GOOD, is_receipt: false };
  const r = await send();
  assert.equal(r.status, 400);
  assert.match(r.body.error, /does not look like a service receipt/);
  claude.stop = 'refusal';
  assert.equal((await send()).status, 503);
  claude.stop = 'end_turn';
  claude.reply = 'not json';
  assert.equal((await send()).status, 503);
});

test('a spent budget pauses the reader; a daily limit stops it', async (t) => {
  const claude = fakeClaude();
  const quiet = console.error;
  console.error = () => {};
  t.after(() => { console.error = quiet; });
  const { send } = await setup(t, claude);
  claude.error = new PaymentRequiredError(402, 'budget');
  const r = await send();
  assert.equal(r.status, 503);
  assert.match(r.body.error, /by hand/);
  claude.error = null;
  claude.reply = GOOD;
  assert.equal((await send()).status, 503); // paused: not asked again
  assert.equal(claude.calls.length, 1);

  const limited = fakeClaude();
  limited.cfg = { dailyLimit: 1 };
  limited.reply = GOOD;
  const two = await setup(t, limited);
  assert.equal((await two.send()).status, 200);
  const over = await two.send();
  assert.equal(over.status, 503);
  assert.match(over.body.error, /enough receipts for today/);
  assert.equal(limited.calls.length, 1);
});
