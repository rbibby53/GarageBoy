'use strict';
// Everything beyond core maintenance tracking: fuel log, glovebox (specs, renewal
// dates, recalls), attachments, trophies, push reminders, the summary endpoint.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const due = require('./due');
const { HttpError, bad, str, num, dateStr, cents } = require('./validate');

const MIGRATE_V3 = `
ALTER TABLE vehicles ADD COLUMN style TEXT NOT NULL DEFAULT 'suv';
ALTER TABLE vehicles ADD COLUMN recalls TEXT;
ALTER TABLE vehicles ADD COLUMN recalls_checked TEXT;
ALTER TABLE vehicles ADD COLUMN recalls_done TEXT NOT NULL DEFAULT '[]';
CREATE TABLE fuel_logs (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  odometer REAL NOT NULL,
  volume REAL NOT NULL,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  full INTEGER NOT NULL DEFAULT 1,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);
ALTER TABLE odometer_readings ADD COLUMN fuel_id INTEGER REFERENCES fuel_logs(id) ON DELETE CASCADE;
CREATE TABLE vehicle_specs (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE vehicle_dates (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  due_date TEXT NOT NULL,
  repeat_months INTEGER,
  notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY,
  log_id INTEGER NOT NULL REFERENCES service_logs(id) ON DELETE CASCADE,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE notified (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
PRAGMA user_version = 3;
`;

// Only these can be uploaded. None of them is a "simple" content type, so a
// cross-site page cannot post one without a CORS preflight (which is refused).
const ATTACH_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];
const MAX_ATTACH = 10 * 1024 * 1024;
const MAX_ATTACH_PER_LOG = 12;
const MAX_ATTACH_PER_VEHICLE = 500 * 1024 * 1024; // all of one vehicle's files together

const dec = (unit) => (unit === 'hr' ? 1 : 0);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const dayOf = (date) => Number(date.slice(8, 10));

// Fuel economy between consecutive full fill-ups. mi: MPG, km: L/100km, hr: gal per hour.
function fuelStats(rows, unit) {
  const asc = [...rows].sort((a, b) => a.odometer - b.odometer || (a.date < b.date ? -1 : 1));
  const econ = (dist, vol) => (unit === 'mi' ? r1(dist / vol) : unit === 'km' ? r1((vol / dist) * 100) : r2(vol / dist));
  let lastFull = null, acc = 0, dist = 0, vol = 0;
  for (const e of asc) {
    e.economy = null;
    if (lastFull != null) acc += e.volume;
    if (!e.full) continue;
    if (lastFull != null && e.odometer > lastFull && acc > 0) {
      e.economy = econ(e.odometer - lastFull, acc);
      dist += e.odometer - lastFull;
      vol += acc;
    }
    lastFull = e.odometer;
    acc = 0;
  }
  return {
    entries: asc.reverse(),
    average: dist > 0 && vol > 0 ? econ(dist, vol) : null,
    total_cents: rows.reduce((t, e) => t + e.cost_cents, 0),
    volume_unit: unit === 'km' ? 'L' : 'gal',
  };
}

function createExtras(ctx) {
  const { q, tx, config, vehicleFor, vehicleOfRow } = ctx;
  const doFetch = config.fetch || fetch;
  const ntfy = config.ntfy || null; // { url, token }
  fs.mkdirSync(ctx.filesDir, { recursive: true });
  const filePath = (id) => path.join(ctx.filesDir, String(Number(id)));

  function removeFiles(ids) {
    for (const id of ids) fs.rm(filePath(id), { force: true }, () => {});
  }
  const attachmentIds = (where, id) => q(`SELECT id FROM attachments WHERE ${where} = ?`).all(id).map((r) => r.id);

  // ---- per-vehicle state ----------------------------------------------------

  function recallsOf(v) {
    let items = [], done = [];
    try { items = JSON.parse(v.recalls || '[]'); done = JSON.parse(v.recalls_done || '[]'); } catch { /* treat as none */ }
    items = items.map((r) => ({ ...r, done: done.includes(r.id) }));
    return { checked: v.recalls_checked, items, open: items.filter((r) => !r.done).length };
  }

  function vehicleExtra(v, logs, today) {
    const byLog = new Map();
    for (const a of q('SELECT id, log_id, filename, mime, size FROM attachments WHERE vehicle_id = ? ORDER BY id').all(v.id)) {
      if (!byLog.has(a.log_id)) byLog.set(a.log_id, []);
      byLog.get(a.log_id).push(a);
    }
    for (const l of logs) l.attachments = byLog.get(l.id) || [];
    const dates = q('SELECT id, name, due_date, repeat_months, notes FROM vehicle_dates WHERE vehicle_id = ? ORDER BY due_date, id').all(v.id).map((d) => {
      const days_left = due.daysBetween(today, d.due_date);
      return { ...d, days_left, status: days_left < 0 ? 'overdue' : days_left <= 30 ? 'soon' : 'ok' };
    });
    const fuelRows = q(`SELECT f.id, f.date, f.odometer, f.volume, f.cost_cents, f.full, u.name AS by FROM fuel_logs f
                        LEFT JOIN users u ON u.id = f.user_id WHERE f.vehicle_id = ?`).all(v.id);
    return {
      fuel: fuelStats(fuelRows, v.unit),
      specs: q('SELECT id, label, value FROM vehicle_specs WHERE vehicle_id = ? ORDER BY id').all(v.id),
      dates,
      recall: recallsOf(v),
    };
  }

  // ---- trophies: worked out from the data each time, nothing stored ----------

  function achievements(user, vehicles) {
    const n = (sql) => q(sql).get(user.id).n;
    const logs = n('SELECT COUNT(*) AS n FROM service_logs WHERE user_id = ?');
    const readings = n('SELECT COUNT(*) AS n FROM odometer_readings WHERE user_id = ? AND log_id IS NULL AND fuel_id IS NULL');
    const fills = n('SELECT COUNT(*) AS n FROM fuel_logs WHERE user_id = ?');
    const files = vehicles.reduce((t, v) => t + v.logs.reduce((s, l) => s + l.attachments.length, 0), 0);
    const specs = Math.max(0, ...vehicles.map((v) => v.specs.filter((s) => s.value).length));
    const clean = vehicles.some((v) => v.schedule.length >= 5 && v.schedule.every((s) => s.status === 'ok'));
    const high = vehicles.some((v) => v.odometer >= { mi: 100000, km: 160000, hr: 1000 }[v.unit]);
    const A = (id, name, desc, have, need = 1) => ({ id, name, desc, earned: Number(have) >= need, have: Math.min(Number(have), need), need });
    return [
      A('first-wrench', 'FIRST WRENCH', 'Log your first service.', logs),
      A('regular', 'REGULAR', 'Log 10 services.', logs, 10),
      A('paper-trail', 'PAPER TRAIL', 'Log 25 services.', logs, 25),
      A('meter-reader', 'METER READER', 'Record 20 meter readings.', readings, 20),
      A('fill-er-up', "FILL 'ER UP", 'Log 10 fill-ups.', fills, 10),
      A('receipt-keeper', 'RECEIPT KEEPER', 'Attach a receipt or photo to a service.', files),
      A('spec-nerd', 'SPEC NERD', 'Fill in 8 glovebox specs on one vehicle.', specs, 8),
      A('clean-sheet', 'CLEAN SHEET', 'Get every quest on a vehicle to OK.', clean),
      A('high-miler', 'HIGH MILER', 'Reach 100,000 miles, 160,000 km or 1,000 hours.', high),
      A('fleet-manager', 'FLEET MANAGER', 'Keep 3 vehicles in your garage.', vehicles.length, 3),
      A('captain', 'CAPTAIN', 'Add a boat.', vehicles.some((v) => v.type === 'boat')),
      A('trailblazer', 'TRAILBLAZER', 'Add an off-road machine.', vehicles.some((v) => v.type === 'offroad')),
      A('co-op', 'CO-OP MODE', 'Share a vehicle with someone.', vehicles.some((v) => v.members.length > 1)),
      A('recall-ready', 'RECALL READY', 'Check a vehicle for recalls.', vehicles.some((v) => v.recall.checked)),
    ];
  }

  // ---- what needs attention (shared by reminders and the summary endpoint) ---

  const unitLabel = (v) => v.unit;
  function itemDetail(v, s) {
    const parts = [];
    if (s.miles_left != null) parts.push(s.miles_left <= 0 ? `${-s.miles_left} ${unitLabel(v)} over` : `${s.miles_left} ${unitLabel(v)} left`);
    if (s.days_left != null) parts.push(s.days_left < 0 ? `${-s.days_left} days late` : `${s.days_left} days left`);
    return parts.join(', ');
  }

  function attention(vehicles) {
    const out = [];
    for (const v of vehicles) {
      for (const s of v.schedule) {
        if (s.status !== 'overdue' && s.status !== 'soon') continue;
        out.push({ key: `item:${s.id}`, status: s.status, text: `${v.name}: ${s.name} ${s.status === 'overdue' ? 'is overdue' : 'is due soon'} (${itemDetail(v, s)})` });
      }
      for (const d of v.dates) {
        if (d.status === 'ok') continue;
        out.push({ key: `date:${d.id}:${d.due_date}`, status: d.status, text: `${v.name}: ${d.name} ${d.status === 'overdue' ? `was due ${d.due_date}` : `is due ${d.due_date}`}` });
      }
      for (const r of v.recall.items) {
        if (!r.done) out.push({ key: `recall:${v.id}:${r.id}`, status: 'recall', text: `${v.name}: recall ${r.id} (${r.component})` });
      }
      out.push(...ctx.obd().attention(v));
    }
    return out;
  }

  function summary(user) {
    const vehicles = ctx.vehiclesFor(user).map((v) => {
      const rank = (s) => {
        const f = [];
        if (s.interval_miles && s.miles_left != null) f.push(s.miles_left / s.interval_miles);
        if (s.interval_months && s.days_left != null) f.push(s.days_left / (s.interval_months * 30.44));
        return f.length ? Math.min(...f) : Infinity;
      };
      const next = v.schedule.filter((s) => s.last && rank(s) !== Infinity).sort((a, b) => rank(a) - rank(b))[0];
      return {
        id: v.id, name: v.name, type: v.type, unit: v.unit, meter: v.odometer, meter_date: v.odometer_date, hp: v.hp,
        overdue: v.schedule.filter((s) => s.status === 'overdue').length,
        due_soon: v.schedule.filter((s) => s.status === 'soon').length,
        unknown: v.schedule.filter((s) => s.status === 'unknown').length,
        renewals_due: v.dates.filter((d) => d.status !== 'ok').length,
        open_recalls: v.recall.open,
        trouble_codes: v.obd ? v.obd.codes.filter((c) => c.state === 'stored').map((c) => c.code) : [],
        battery_v: v.obd?.battery?.rest ?? null,
        battery_low: !!v.obd?.battery?.low,
        fuel_economy: v.fuel.average,
        next_due: next ? { name: next.name, status: next.status, meter_left: next.miles_left, days_left: next.days_left, due_date: next.due_date } : null,
      };
    });
    return { generated: new Date().toISOString(), today: due.today(), vehicles };
  }

  // ---- push reminders through ntfy ------------------------------------------

  // Header values are Latin-1 only. A title with anything else (an emoji, "Škoda") goes out in the RFC 2047 form ntfy reads.
  const headerText = (s) => {
    s = String(s).replace(/[\r\n]+/g, ' ');
    return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
  };
  async function push(topic, title, message, priority = 3) {
    const res = await doFetch(`${ntfy.url.replace(/\/+$/, '')}/${topic}`, {
      method: 'POST',
      body: message,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8', Title: headerText(title), Priority: String(priority), Tags: 'wrench',
        ...(ntfy.token ? { Authorization: `Bearer ${ntfy.token}` } : {}),
        ...(config.baseUrl ? { Click: config.baseUrl } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
  }

  const notifyOf = (user) => ctx.settingsOf(user).notify;

  const isUrgent = (a) => ['overdue', 'recall', 'code'].includes(a.status);

  /** A dongle just reported: tell the vehicle's people about a new code or weak battery now, not tomorrow morning. */
  async function pushObd(vehicleId) {
    if (!ntfy) return;
    for (const user of q('SELECT u.* FROM users u JOIN vehicle_members m ON m.user_id = u.id WHERE m.vehicle_id = ?').all(vehicleId)) {
      const n = notifyOf(user);
      if (!n.enabled || !n.topic) continue;
      const known = new Map(q('SELECT key, status FROM notified WHERE user_id = ?').all(user.id).map((r) => [r.key, r.status]));
      const v = ctx.vehiclesFor(user).find((x) => x.id === vehicleId);
      const fresh = ctx.obd().attention(v).filter((a) => known.get(a.key) !== a.status);
      if (!fresh.length) continue;
      const mark = q('INSERT OR REPLACE INTO notified (user_id, key, status) VALUES (?,?,?)');
      for (const a of fresh) mark.run(user.id, a.key, a.status); // first, so a second report meanwhile does not repeat it
      try {
        await push(n.topic, `GarageBoy: ${v.name}`, fresh.map((a) => a.text).join('\n'), fresh.some(isUrgent) ? 4 : 3);
      } catch (e) {
        console.error(`OBD alert for user ${user.id} failed: ${e.message}`);
        for (const a of fresh) q('DELETE FROM notified WHERE user_id = ? AND key = ?').run(user.id, a.key); // the daily run tries again
      }
    }
  }

  /** Sends each person one message listing whatever newly became due soon or overdue. */
  async function runNotifications() {
    if (!ntfy) return { sent: 0 };
    await refreshStaleRecalls();
    let sent = 0;
    for (const user of q('SELECT * FROM users').all()) {
      const n = notifyOf(user);
      if (!n.enabled || !n.topic) continue;
      const now = attention(ctx.vehiclesFor(user));
      const before = new Map(q('SELECT key, status FROM notified WHERE user_id = ?').all(user.id).map((r) => [r.key, r.status]));
      const fresh = now.filter((a) => before.get(a.key) !== a.status);
      if (fresh.length) {
        try {
          const urgent = fresh.some(isUrgent);
          await push(n.topic, `GarageBoy: ${fresh.length} ${fresh.length === 1 ? 'thing needs' : 'things need'} attention`, fresh.map((a) => a.text).join('\n'), urgent ? 4 : 3);
          sent++;
        } catch (e) {
          console.error(`reminder for user ${user.id} failed: ${e.message}`);
          continue; // leave the record alone so it is retried next time
        }
      }
      tx(() => {
        q('DELETE FROM notified WHERE user_id = ?').run(user.id);
        for (const a of now) q('INSERT OR REPLACE INTO notified (user_id, key, status) VALUES (?,?,?)').run(user.id, a.key, a.status);
      });
    }
    return { sent };
  }

  // Called every few minutes; does the real work once a day after NOTIFY_HOUR.
  async function tick(now = new Date()) {
    if (!ntfy) return false;
    const today = due.today();
    if (now.getHours() < (config.notifyHour ?? 8)) return false;
    if (q("SELECT value FROM meta WHERE key = 'notify_last'").get()?.value === today) return false;
    q("INSERT OR REPLACE INTO meta (key, value) VALUES ('notify_last', ?)").run(today);
    await runNotifications();
    return true;
  }

  // ---- NHTSA (free, no key): VIN decoding and recalls by year/make/model -----

  async function nhtsa(url) {
    let res;
    try {
      res = await doFetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } });
    } catch {
      throw new HttpError(502, 'could not reach NHTSA');
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new HttpError(502, `NHTSA answered ${res.status}`);
    return body;
  }

  async function fetchRecalls(v) {
    if (!v.year || !v.make || !v.model) throw bad('add the year, make and model first');
    const qs = new URLSearchParams({ make: v.make, model: v.model, modelYear: String(v.year) });
    const body = await nhtsa(`https://api.nhtsa.gov/recalls/recallsByVehicle?${qs}`);
    const cut = (x, n) => String(x || '').slice(0, n);
    const items = (Array.isArray(body.results) ? body.results : []).slice(0, 50).map((r) => ({
      id: cut(r.NHTSACampaignNumber, 20), component: cut(r.Component, 200), summary: cut(r.Summary, 1500),
      remedy: cut(r.Remedy, 1000), park: !!r.parkIt,
    })).filter((r) => r.id);
    q('UPDATE vehicles SET recalls = ?, recalls_checked = ? WHERE id = ?').run(JSON.stringify(items), due.today(), v.id);
    return items;
  }

  // Vehicles someone has already checked get re-checked monthly, so a new recall turns into a reminder.
  async function refreshStaleRecalls() {
    const cutoff = due.addDays(due.today(), -30);
    for (const v of q('SELECT * FROM vehicles WHERE recalls_checked IS NOT NULL AND recalls_checked < ?').all(cutoff)) {
      try { await fetchRecalls(v); } catch (e) { console.error(`recall refresh for vehicle ${v.id} failed: ${e.message}`); }
    }
  }

  // ---- backup ---------------------------------------------------------------

  const exportExtra = (v) => ({
    style: v.style,
    specs: v.specs.map((s) => ({ label: s.label, value: s.value })),
    dates: v.dates.map((d) => ({ name: d.name, due_date: d.due_date, repeat_months: d.repeat_months, notes: d.notes })),
    fuel: v.fuel.entries.map((f) => ({ date: f.date, odometer: f.odometer, volume: f.volume, cost_cents: f.cost_cents, full: !!f.full })),
  });

  function specFields(b) {
    return { label: str(b.label, 'label', { max: 40, required: true }).toUpperCase(), value: str(b.value, 'value', { max: 120 }) };
  }
  function dateFields(b) {
    return {
      name: str(b.name, 'name', { max: 40, required: true }),
      due_date: dateStr(b.due_date, 'due date'),
      repeat_months: num(b.repeat_months, 'repeat', { min: 1, max: 600 }),
      notes: str(b.notes, 'notes', { max: 500 }),
    };
  }
  function insertFuel(vehicle, f, userId) {
    const id = Number(q('INSERT INTO fuel_logs (vehicle_id, date, odometer, volume, cost_cents, full, user_id) VALUES (?,?,?,?,?,?,?)')
      .run(vehicle.id, f.date, f.odometer, f.volume, f.cost_cents, f.full ? 1 : 0, userId).lastInsertRowid);
    q('INSERT INTO odometer_readings (vehicle_id, date, miles, fuel_id, user_id) VALUES (?,?,?,?,?)').run(vehicle.id, f.date, f.odometer, id, userId);
    return id;
  }
  function fuelFields(vehicle, b) {
    const date = dateStr(b.date, 'date', due.today());
    if (date > due.addDays(due.today(), 1)) throw bad('date is in the future');
    return {
      date,
      odometer: num(b.odometer, vehicle.unit === 'hr' ? 'hours' : 'odometer', { required: true, decimals: dec(vehicle.unit) }),
      volume: num(b.volume, 'amount', { required: true, min: 0.001, max: 9999, decimals: 3 }),
      cost_cents: b.cost_cents != null ? num(b.cost_cents, 'cost', { max: 1e9 }) || 0 : cents(b.cost),
      full: b.full !== false && b.full !== 'no',
    };
  }

  function importExtra(vehicle, bv, userId) {
    const list = (x) => (Array.isArray(x) ? x : []);
    for (const s of list(bv.specs)) {
      const f = specFields(s || {});
      q('INSERT INTO vehicle_specs (vehicle_id, label, value) VALUES (?,?,?)').run(vehicle.id, f.label, f.value);
    }
    for (const d of list(bv.dates)) {
      const f = dateFields(d || {});
      q('INSERT INTO vehicle_dates (vehicle_id, name, due_date, repeat_months, notes, day) VALUES (?,?,?,?,?,?)').run(vehicle.id, f.name, f.due_date, f.repeat_months, f.notes, dayOf(f.due_date));
    }
    for (const e of list(bv.fuel)) insertFuel(vehicle, fuelFields(vehicle, e || {}), userId);
  }

  // ---- routes: handler(match, body, user, req) -------------------------------

  const routes = [
    // fuel
    ['POST', /^\/api\/vehicles\/(\d+)\/fuel$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'meter');
      return { id: insertFuel(v, fuelFields(v, b), user.id) };
    })],
    // Fix a typo in a fill-up without deleting it; its odometer reading moves with it.
    ['PUT', /^\/api\/fuel\/(\d+)$/, (m, b, user) => tx(() => {
      const { vehicle: v } = vehicleOfRow(user, 'fuel_logs', m[1], 'fill-up', 'meter');
      const f = fuelFields(v, b);
      q('UPDATE fuel_logs SET date = ?, odometer = ?, volume = ?, cost_cents = ?, full = ? WHERE id = ?').run(f.date, f.odometer, f.volume, f.cost_cents, f.full ? 1 : 0, m[1]);
      q('UPDATE odometer_readings SET date = ?, miles = ? WHERE fuel_id = ?').run(f.date, f.odometer, m[1]);
      return { ok: true };
    })],
    ['DELETE', /^\/api\/fuel\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'fuel_logs', m[1], 'fill-up', 'meter');
      q('DELETE FROM fuel_logs WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    // glovebox: spec sheet
    ['POST', /^\/api\/vehicles\/(\d+)\/specs$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], 'glovebox');
      if (q('SELECT COUNT(*) AS n FROM vehicle_specs WHERE vehicle_id = ?').get(v.id).n >= 100) throw bad('that is plenty of specs');
      const f = specFields(b);
      return { id: Number(q('INSERT INTO vehicle_specs (vehicle_id, label, value) VALUES (?,?,?)').run(v.id, f.label, f.value).lastInsertRowid) };
    }],
    ['PUT', /^\/api\/specs\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'vehicle_specs', m[1], 'spec', 'glovebox');
      const f = specFields(b);
      q('UPDATE vehicle_specs SET label = ?, value = ? WHERE id = ?').run(f.label, f.value, m[1]);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/specs\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'vehicle_specs', m[1], 'spec', 'glovebox');
      q('DELETE FROM vehicle_specs WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    // glovebox: renewal dates (registration, inspection, insurance...)
    ['POST', /^\/api\/vehicles\/(\d+)\/dates$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], 'glovebox');
      const f = dateFields(b);
      return { id: Number(q('INSERT INTO vehicle_dates (vehicle_id, name, due_date, repeat_months, notes, day) VALUES (?,?,?,?,?,?)').run(v.id, f.name, f.due_date, f.repeat_months, f.notes, dayOf(f.due_date)).lastInsertRowid) };
    }],
    ['PUT', /^\/api\/dates\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'vehicle_dates', m[1], 'date', 'glovebox');
      const f = dateFields(b);
      // The day to come back to changes only when the date itself was changed.
      q('UPDATE vehicle_dates SET name = ?, due_date = ?, repeat_months = ?, notes = ?, day = CASE WHEN due_date = ? THEN day ELSE ? END WHERE id = ?').run(f.name, f.due_date, f.repeat_months, f.notes, f.due_date, dayOf(f.due_date), m[1]);
      return { ok: true };
    }],
    // Done: a repeating date rolls forward to its next occurrence, a one-off is removed.
    ['POST', /^\/api\/dates\/(\d+)\/done$/, (m, b, user) => {
      const { row } = vehicleOfRow(user, 'vehicle_dates', m[1], 'date', 'glovebox');
      if (!row.repeat_months) {
        q('DELETE FROM vehicle_dates WHERE id = ?').run(m[1]);
        return { ok: true, next: null };
      }
      let next = due.addMonths(row.due_date, row.repeat_months, row.day);
      while (next <= due.today()) next = due.addMonths(next, row.repeat_months, row.day);
      q('UPDATE vehicle_dates SET due_date = ? WHERE id = ?').run(next, m[1]);
      return { ok: true, next };
    }],
    ['DELETE', /^\/api\/dates\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'vehicle_dates', m[1], 'date', 'glovebox');
      q('DELETE FROM vehicle_dates WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    // attachments: the request body is the file itself
    ['POST', /^\/api\/logs\/(\d+)\/attachments$/, (m, buf, user, req) => {
      const { row, vehicle } = vehicleOfRow(user, 'service_logs', m[1], 'record', 'log');
      const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!ATTACH_TYPES.includes(mime)) throw new HttpError(415, 'attach a photo (JPEG, PNG, WebP, HEIC) or a PDF');
      if (!buf.length) throw bad('that file is empty');
      if (q('SELECT COUNT(*) AS n FROM attachments WHERE log_id = ?').get(row.id).n >= MAX_ATTACH_PER_LOG) throw bad(`at most ${MAX_ATTACH_PER_LOG} files per record`);
      if (q('SELECT COALESCE(SUM(size), 0) AS n FROM attachments WHERE vehicle_id = ?').get(vehicle.id).n + buf.length > MAX_ATTACH_PER_VEHICLE) throw bad(`${vehicle.name} already holds ${Math.round(MAX_ATTACH_PER_VEHICLE / 1048576)} MB of files; remove some first`);
      let name = 'file';
      try { name = decodeURIComponent(String(req.headers['x-filename'] || 'file')); } catch { /* keep default */ }
      name = name.replace(/[\\/\0-\x1f"]/g, '_').trim().slice(-80) || 'file';
      const id = Number(q('INSERT INTO attachments (log_id, vehicle_id, filename, mime, size, created_at) VALUES (?,?,?,?,?,?)')
        .run(row.id, vehicle.id, name, mime, buf.length, due.today()).lastInsertRowid);
      try {
        fs.writeFileSync(filePath(id), buf);
      } catch (e) {
        q('DELETE FROM attachments WHERE id = ?').run(id);
        throw e;
      }
      return { id };
    }, { rawBody: MAX_ATTACH }],
    ['GET', /^\/api\/attachments\/(\d+)$/, (m, b, user) => {
      const { row } = vehicleOfRow(user, 'attachments', m[1], 'file');
      let raw;
      try { raw = fs.readFileSync(filePath(row.id)); } catch { throw new HttpError(404, 'file not found'); }
      return { raw, type: row.mime, filename: row.filename, inline: row.mime.startsWith('image/') }; // PDFs download
    }],
    ['DELETE', /^\/api\/attachments\/(\d+)$/, (m, b, user) => {
      const { row } = vehicleOfRow(user, 'attachments', m[1], 'file', 'log');
      q('DELETE FROM attachments WHERE id = ?').run(row.id);
      removeFiles([row.id]);
      return { ok: true };
    }],

    // hand a shared vehicle to one of its members
    ['POST', /^\/api\/vehicles\/(\d+)\/transfer$/, (m, b, user) => tx(() => {
      vehicleFor(user, m[1], true);
      const target = num(b.user_id, 'user', { required: true });
      const r = q("UPDATE vehicle_members SET role = 'owner' WHERE vehicle_id = ? AND user_id = ? AND role = 'member'").run(m[1], target);
      if (!r.changes) throw bad('share the vehicle with them first');
      q("UPDATE vehicle_members SET role = 'member', perms = 'meter,log,schedule,glovebox' WHERE vehicle_id = ? AND user_id = ?").run(m[1], user.id);
      return { ok: true };
    })],

    // NHTSA lookups. Only the VIN, or year/make/model, leaves the server, and only when asked.
    ['POST', /^\/api\/vin\/decode$/, async (m, b) => {
      const vin = str(b.vin, 'VIN', { max: 17, required: true }).toUpperCase();
      if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw bad('a VIN is 17 letters and digits (no I, O or Q)');
      const body = await nhtsa(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`);
      const r = (Array.isArray(body.Results) && body.Results[0]) || {};
      const title = (x) => String(x || '').trim().slice(0, 40);
      const out = { year: Number(r.ModelYear) || null, make: title(r.Make), model: title(r.Model), trim: title(r.Trim || r.Series) };
      if (!out.year && !out.make && !out.model) throw bad('NHTSA could not decode that VIN');
      return out;
    }],
    ['POST', /^\/api\/vehicles\/(\d+)\/recalls\/check$/, async (m, b, user) => {
      const v = vehicleFor(user, m[1], 'glovebox');
      return { count: (await fetchRecalls(v)).length };
    }],
    ['POST', /^\/api\/vehicles\/(\d+)\/recalls\/done$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], 'glovebox');
      const id = str(b.id, 'recall', { max: 20, required: true });
      let done = [];
      try { done = JSON.parse(v.recalls_done || '[]'); } catch { /* start over */ }
      done = done.filter((x) => x !== id);
      if (b.done !== false) done.push(id);
      q('UPDATE vehicles SET recalls_done = ? WHERE id = ?').run(JSON.stringify(done.slice(-200)), v.id);
      return { ok: true };
    }],

    // reminders
    ['POST', /^\/api\/me\/notify\/test$/, async (m, b, user) => {
      if (!ntfy) throw bad('reminders are not set up on this server (NTFY_URL)');
      const n = notifyOf(user);
      if (!n.topic) throw bad('save a topic first');
      try {
        await push(n.topic, 'GarageBoy test', 'Gus here. If you can read this, reminders work.');
      } catch (e) {
        throw new HttpError(502, `could not send: ${e.message}`);
      }
      return { ok: true };
    }],

    // read-only token for dashboards (Home Assistant and friends)
    ['POST', /^\/api\/me\/token$/, (m, b, user) => {
      const token = 'gb_' + crypto.randomBytes(24).toString('base64url');
      q('INSERT OR REPLACE INTO api_tokens (id, user_id) VALUES (?, ?)').run(sha256(token), user.id);
      return { token }; // shown once; only its hash is kept
    }],
    ['DELETE', /^\/api\/me\/token$/, (m, b, user) => {
      q('DELETE FROM api_tokens WHERE user_id = ?').run(user.id);
      return { ok: true };
    }],
    ['GET', /^\/api\/summary$/, (m, b, user) => summary(user)],
  ];

  const userForToken = (token) => q('SELECT u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.id = ?').get(sha256(token)) || null;
  const hasToken = (user) => !!q('SELECT 1 FROM api_tokens WHERE user_id = ?').get(user.id);

  return {
    routes, vehicleExtra, achievements, exportExtra, importExtra, insertFuel, removeFiles, attachmentIds,
    runNotifications, pushObd, tick, userForToken, hasToken, ntfyOn: !!ntfy,
  };
}

module.exports = { createExtras, MIGRATE_V3 };
