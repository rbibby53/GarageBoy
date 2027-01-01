'use strict';
// OBD dongles: device tokens, the report endpoint they post to, and what is made of the
// reports (meter readings, trouble codes, battery, emissions readiness, trips, recordings).
// The wire format is described in docs/obd-protocol.md.

const crypto = require('node:crypto');
const due = require('./due');
const { HttpError, bad, str, num } = require('./validate');

const MIGRATE_V7 = `
ALTER TABLE odometer_readings ADD COLUMN source TEXT NOT NULL DEFAULT '';
CREATE TABLE obd_devices (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  fw TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_seen TEXT
);
CREATE TABLE obd_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  record_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (user_id, record_id)
);
CREATE TABLE obd_pending (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vin TEXT NOT NULL,
  payload TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE TABLE obd_state (
  vehicle_id INTEGER PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
  trips_on INTEGER NOT NULL DEFAULT 0,
  last_sync TEXT,
  checked_at TEXT,
  battery_rest REAL,
  battery_prev REAL,
  battery_run REAL,
  mil INTEGER,
  monitors TEXT,
  meter_source TEXT,
  since_clear_km REAL,
  anchor_km REAL,
  anchor_since REAL,
  held TEXT
);
CREATE TABLE obd_codes (
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  state TEXT NOT NULL,
  first_at TEXT NOT NULL,
  last_at TEXT NOT NULL,
  cleared_at TEXT,
  freeze TEXT,
  PRIMARY KEY (vehicle_id, code)
);
CREATE TABLE obd_trips (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  end_at TEXT NOT NULL,
  approx INTEGER NOT NULL DEFAULT 0,
  duration_s INTEGER NOT NULL,
  distance_km REAL NOT NULL,
  idle_s INTEGER NOT NULL,
  max_kmh REAL NOT NULL,
  fuel_l REAL,
  coolant_max_c REAL
);
CREATE INDEX idx_obd_trips ON obd_trips(vehicle_id, end_at);
CREATE TABLE obd_events (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  approx INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL,
  samples TEXT NOT NULL
);
PRAGMA user_version = 7;
`;
// What a dongle can read beyond the standard, on makes it knows.
const MIGRATE_V11 = `
ALTER TABLE obd_state ADD COLUMN extra TEXT;
ALTER TABLE obd_trips ADD COLUMN gearbox_max_c REAL;
ALTER TABLE obd_trips ADD COLUMN oil_max_c REAL;
PRAGMA user_version = 11;
`;

// What people ask of a dongle from the website. It fetches these itself; GarageBoy cannot reach it.
const MIGRATE_V12 = `
CREATE TABLE obd_requests (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  what TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  taken_at TEXT,
  finished_at TEXT,
  result TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_obd_requests ON obd_requests(vehicle_id, what);
PRAGMA user_version = 12;
`;
// The hottest the catalyst got.
const MIGRATE_V13 = `
ALTER TABLE obd_trips ADD COLUMN catalyst_max_c REAL;
PRAGMA user_version = 13;
`;

const KM_PER_MI = 1.609344;
const L_PER_GAL = 3.785411784;
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const CODE_RE = /^[PCBU][0-3][0-9A-F]{3}$/;
const MAX_RECORDS = 200;      // per request
const MAX_SAMPLES = 300;      // per recording: 3 minutes at 1 Hz, with room to spare
const MAX_PENDING = 200;      // held per person for cars nobody has claimed
const KEEP_EVENTS = 50;       // recordings per vehicle
const SEEN_DAYS = 400;        // how long a record id is remembered
const MAX_DEVICES = 20;
const BATTERY_LOW = 12.2;     // volts at rest; two checks in a row
const TIRE_LOW = 1.8;        // bar (26 psi): low on any passenger car
const TIRE_BEHIND = 0.85;    // or this far behind the fullest one
const SINCE_CLEAR_MAX = 65535; // PID 31 is 16 bits and sticks at the top
const SLACK = 5;              // rounding between the dash, the dongle and what people type
const MAX_PER_DAY = { mi: 1500, km: 2400 };
const MAX_JUMP = { mi: 50000, km: 80000 };

// How long a request waits for the dongle. Clearing is for someone about to walk to the car, not for next week.
const REQUEST_MS = { read: 7 * 864e5, clear: 3600e3 };
const CLOCK_SLACK_MS = 2000;  // the dongle's clock has whole seconds

const SAMPLE_FIELDS = ['t', 'speed_kmh', 'rpm', 'load', 'throttle', 'maf', 'coolant_c', 'intake_c', 'stft', 'ltft', 'volts', 'fuel_level', 'gearbox_c', 'oil_c', 'catalyst_c', 'gear'];
const REASONS = { code: 'NEW TROUBLE CODE', overheat: 'OVERHEATING', voltage: 'VOLTAGE DROP' };

// Generic (SAE) meanings of the codes people meet most. Anything else is shown as just the code.
const CODE_TEXT = {
  P0011: 'Intake camshaft timing over-advanced (bank 1)', P0016: 'Crankshaft / camshaft correlation (bank 1)',
  P0101: 'Mass airflow sensor range / performance', P0113: 'Intake air temperature sensor high',
  P0117: 'Coolant temperature sensor low', P0118: 'Coolant temperature sensor high',
  P0128: 'Coolant below thermostat temperature', P0131: 'Oxygen sensor low voltage (bank 1 sensor 1)',
  P0171: 'System too lean (bank 1)', P0172: 'System too rich (bank 1)', P0174: 'System too lean (bank 2)', P0175: 'System too rich (bank 2)',
  P0217: 'Engine over temperature',
  P0300: 'Random / multiple cylinder misfire', P0301: 'Cylinder 1 misfire', P0302: 'Cylinder 2 misfire', P0303: 'Cylinder 3 misfire',
  P0304: 'Cylinder 4 misfire', P0305: 'Cylinder 5 misfire', P0306: 'Cylinder 6 misfire', P0307: 'Cylinder 7 misfire', P0308: 'Cylinder 8 misfire',
  P0325: 'Knock sensor 1 circuit', P0335: 'Crankshaft position sensor circuit', P0340: 'Camshaft position sensor circuit',
  P0401: 'EGR flow insufficient', P0420: 'Catalyst efficiency below threshold (bank 1)', P0430: 'Catalyst efficiency below threshold (bank 2)',
  P0441: 'EVAP incorrect purge flow', P0442: 'EVAP small leak', P0455: 'EVAP large leak', P0456: 'EVAP very small leak',
  P0500: 'Vehicle speed sensor', P0505: 'Idle control system', P0562: 'System voltage low', P0700: 'Transmission control system fault',
};

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const parse = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };

// A measured value: a real JSON number in range, or null when the car does not report it.
function real(v, name, min, max, required = false) {
  if (v == null) {
    if (required) throw bad(`${name} is required`);
    return null;
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`${name} must be a number from ${min} to ${max}`);
  return v;
}

/**
 * When something happened. `at` is null when the dongle had lost its clock; then the time
 * it arrived stands in, marked approximate.
 */
function timeOf(rec, now) {
  if (rec.at == null) return { at: now.toISOString(), approx: 1 };
  const t = typeof rec.at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(rec.at) ? Date.parse(rec.at) : NaN;
  if (Number.isNaN(t)) throw bad('at must be a UTC time like 2027-01-15T17:04:05Z, or null');
  if (t > now.getTime() + 10 * 60 * 1000) throw bad('at is in the future');
  if (t < Date.UTC(2020, 0, 1)) return { at: now.toISOString(), approx: 1 }; // a clock that was never set
  return { at: new Date(t).toISOString(), approx: 0 };
}

const fromKm = (km, unit) => (unit === 'km' ? km : km / KM_PER_MI);
const toKm = (n, unit) => (unit === 'km' ? n : n * KM_PER_MI);

/**
 * Does a meter value fit the readings around it? Readings from the same day are left out of
 * the comparison, since their order within the day is not known.
 * Returns null when it fits, or { kind, reason }.
 */
function checkReading(value, date, readings, unit) {
  const before = readings.filter((r) => r.date < date), after = readings.filter((r) => r.date > date);
  const lo = before.reduce((m, r) => (!m || r.miles > m.miles ? r : m), null);
  const hi = after.reduce((m, r) => (!m || r.miles < m.miles ? r : m), null);
  if (lo && value < lo.miles - SLACK) return { kind: 'low', reason: `lower than the ${lo.miles} recorded on ${lo.date}` };
  if (hi && value > hi.miles + SLACK) return { kind: 'high', reason: `higher than the ${hi.miles} recorded later, on ${hi.date}` };
  // Same-day readings only guard against a wild jump.
  const base = readings.filter((r) => r.date <= date).reduce((m, r) => (!m || r.miles > m.miles ? r : m), null);
  if (base) {
    const limit = Math.min(MAX_JUMP[unit], MAX_PER_DAY[unit] * (due.daysBetween(base.date, date) + 1));
    if (value - base.miles > limit) return { kind: 'jump', reason: `a jump of ${Math.round(value - base.miles)} since ${base.date}` };
  }
  return null;
}

/** Would it pass a readiness check? EPA guidance: at most one unfinished monitor, two for 1996-2000 cars. States differ. */
function emissions(mil, monitors, year) {
  if (!monitors) return null;
  const names = Object.keys(monitors);
  const not_ready = names.filter((k) => !monitors[k]);
  const allowed = year && year <= 2000 ? 2 : 1;
  const status = mil ? 'light_on' : !not_ready.length ? 'ready' : not_ready.length <= allowed ? 'probably' : 'not_ready';
  return { status, mil: !!mil, not_ready, total: names.length };
}

function createObd(ctx) {
  const { q, tx, vehicleFor, vehicleOfRow } = ctx;

  // ---- devices --------------------------------------------------------------

  const deviceFor = (token) => q('SELECT * FROM obd_devices WHERE token = ?').get(sha256(token)) || null;
  const ensureState = (vehicleId) => {
    q('INSERT OR IGNORE INTO obd_state (vehicle_id) VALUES (?)').run(vehicleId);
    return q('SELECT * FROM obd_state WHERE vehicle_id = ?').get(vehicleId);
  };

  /** The person's vehicle with this VIN. Their own comes before one shared with them. */
  // A dongle acts for its owner, so it reaches a shared vehicle only if they may add readings to it (the meter permission).
  const vehicleByVin = (userId, vin) => q(`SELECT v.*, m.role FROM vehicles v JOIN vehicle_members m ON m.vehicle_id = v.id AND m.user_id = ?
    WHERE v.vin = ? AND v.type != 'boat' AND (m.role = 'owner' OR ',' || m.perms || ',' LIKE '%,meter,%') ORDER BY m.role = 'owner' DESC, v.id LIMIT 1`).get(userId, vin) || null;

  // ---- meter ----------------------------------------------------------------

  /** One dongle reading per vehicle per day, and only if it fits. user_id stays empty, so nobody earns XP for it. */
  function saveMeter(v, km, date) {
    if (!MAX_PER_DAY[v.unit]) return; // tracked in hours: nothing here to compare with
    const value = Math.floor(fromKm(km, v.unit) + 0.01);
    const readings = q("SELECT date, miles FROM odometer_readings WHERE vehicle_id = ? AND NOT (source = 'obd' AND date = ?)").all(v.id, date);
    const wrong = checkReading(value, date, readings, v.unit);
    if (wrong) {
      q('UPDATE obd_state SET held = ? WHERE vehicle_id = ?').run(JSON.stringify({ value, date, ...wrong }), v.id);
      return;
    }
    storeMeter(v.id, value, date);
  }
  function storeMeter(vehicleId, value, date) {
    const mine = q("SELECT id, miles FROM odometer_readings WHERE vehicle_id = ? AND date = ? AND source = 'obd'").get(vehicleId, date);
    if (!mine) q("INSERT INTO odometer_readings (vehicle_id, date, miles, source) VALUES (?,?,?,'obd')").run(vehicleId, date, value);
    else if (value > mine.miles) q('UPDATE odometer_readings SET miles = ? WHERE id = ?').run(value, mine.id);
    q('UPDATE obd_state SET held = NULL WHERE vehicle_id = ?').run(vehicleId);
  }

  // ---- records --------------------------------------------------------------

  function codesOf(list) {
    if (list == null) return null; // not read this time, which is not the same as none
    if (!Array.isArray(list) || list.length > 64) throw bad('codes must be a list');
    const out = new Map();
    for (const c of list) {
      const code = str(c?.code, 'code', { max: 5, required: true }).toUpperCase();
      if (!CODE_RE.test(code)) throw bad('that is not a trouble code');
      if (!['stored', 'pending'].includes(c.state)) throw bad('code state must be stored or pending');
      let freeze = null;
      if (c.freeze != null) {
        if (typeof c.freeze !== 'object' || Array.isArray(c.freeze)) throw bad('freeze must be an object');
        freeze = {};
        for (const f of SAMPLE_FIELDS) if (c.freeze[f] != null) freeze[f] = real(c.freeze[f], f, -1000, 100000);
      }
      if (out.get(code)?.state !== 'stored') out.set(code, { code, state: c.state, freeze });
    }
    return [...out.values()];
  }

  /** The maker-specific part of a check. Returns only what was read. */
  function extraOf(x) {
    if (x == null) return {};
    if (typeof x !== 'object' || Array.isArray(x)) throw bad('extra must be an object');
    const list = (v, name, min, max, len) => {
      if (v == null) return null;
      if (!Array.isArray(v) || !v.length || v.length > len) throw bad(`${name} must be a list of at most ${len}`);
      const out = v.map((n) => real(n, name, min, max));
      return out.some((n) => n != null) ? out : null;
    };
    const out = {
      tank_l: real(x.tank_l, 'tank_l', 0, 300),
      since_oil_reset_km: real(x.since_oil_reset_km, 'since_oil_reset_km', 0, 100000),
      tires_bar: list(x.tires_bar, 'tires_bar', 0, 10, 6),
      misfires: list(x.misfires, 'misfires', 0, 65535, 12),
      misfires_ten: list(x.misfires_ten, 'misfires_ten', 0, 65535, 12),
      tires_c: list(x.tires_c, 'tires_c', -50, 210, 6),
      outside_c: real(x.outside_c, 'outside_c', -60, 100),
      cabin_c: real(x.cabin_c, 'cabin_c', -60, 100),
      ac_kpa: real(x.ac_kpa, 'ac_kpa', 0, 5000),
      light_km: real(x.light_km, 'light_km', 0, SINCE_CLEAR_MAX),
      permanent: null,
    };
    if (x.permanent != null) {
      if (!Array.isArray(x.permanent) || x.permanent.length > 64 || x.permanent.some((c) => typeof c !== 'string' || !CODE_RE.test(c))) throw bad('permanent must be a list of trouble codes');
      out.permanent = [...new Set(x.permanent)];
    }
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v != null));
  }

  /** End-of-trip health check: meter, codes, battery, readiness. Returns true if there is something new to tell people. */
  function saveCheck(v, rec, when) {
    const odometer = real(rec.odometer_km, 'odometer_km', 0, 5e6);
    const since = real(rec.since_clear_km, 'since_clear_km', 0, SINCE_CLEAR_MAX);
    const rest = real(rec.battery_rest_v, 'battery_rest_v', 0, 40), run = real(rec.battery_run_v, 'battery_run_v', 0, 40);
    const codes = codesOf(rec.codes), extra = extraOf(rec.extra);
    let mil = null, monitors = null;
    if (rec.readiness != null) {
      if (typeof rec.readiness.mil !== 'boolean' || !rec.readiness.monitors || typeof rec.readiness.monitors !== 'object') throw bad('readiness needs mil and monitors');
      mil = rec.readiness.mil ? 1 : 0;
      const entries = Object.entries(rec.readiness.monitors);
      if (entries.length > 16 || entries.some(([k, r]) => !/^[a-z0-9_]{1,24}$/.test(k) || typeof r !== 'boolean')) throw bad('bad readiness monitors');
      monitors = JSON.stringify(Object.fromEntries(entries));
    }

    const st = ensureState(v.id);
    const date = due.localDate(new Date(when.at));
    // A check that arrives after a newer one can still fill in that day's meter, but says nothing about now.
    const stale = !when.approx && st.checked_at && when.at < st.checked_at;

    if (odometer != null) {
      saveMeter(v, odometer, date);
      if (!stale) q("UPDATE obd_state SET meter_source = 'odometer' WHERE vehicle_id = ?").run(v.id);
    } else if (since != null && !stale && st.meter_source !== 'odometer') {
      // Fallback: distance since codes were cleared, counted from a meter value the owner typed in once.
      const broken = since >= SINCE_CLEAR_MAX || (st.since_clear_km != null && since < st.since_clear_km);
      if (broken) q('UPDATE obd_state SET anchor_km = NULL, anchor_since = NULL WHERE vehicle_id = ?').run(v.id);
      else if (st.anchor_km != null) saveMeter(v, st.anchor_km + since - st.anchor_since, date);
      q("UPDATE obd_state SET meter_source = 'distance', since_clear_km = ? WHERE vehicle_id = ?").run(since, v.id);
    }
    if (stale) return false;

    if (!when.approx) q('UPDATE obd_state SET checked_at = ? WHERE vehicle_id = ?').run(when.at, v.id);
    if (rest != null) q('UPDATE obd_state SET battery_prev = battery_rest, battery_rest = ? WHERE vehicle_id = ?').run(rest, v.id);
    if (run != null) q('UPDATE obd_state SET battery_run = ? WHERE vehicle_id = ?').run(run, v.id);
    if (Object.keys(extra).length) {
      // Each value keeps its own date: a short drive may end before the tires have reported.
      const all = parse(st.extra, {});
      for (const [k, value] of Object.entries(extra)) all[k] = { value, at: when.at };
      q('UPDATE obd_state SET extra = ? WHERE vehicle_id = ?').run(JSON.stringify(all), v.id);
    }
    if (monitors) q('UPDATE obd_state SET mil = ?, monitors = ? WHERE vehicle_id = ?').run(mil, monitors, v.id);
    if (codes) {
      for (const c of codes) {
        const old = q('SELECT * FROM obd_codes WHERE vehicle_id = ? AND code = ?').get(v.id, c.code);
        const freeze = c.freeze ? JSON.stringify(c.freeze) : null;
        if (!old) q('INSERT INTO obd_codes (vehicle_id, code, state, first_at, last_at, freeze) VALUES (?,?,?,?,?,?)').run(v.id, c.code, c.state, when.at, when.at, freeze);
        else {
          q('UPDATE obd_codes SET state = ?, first_at = ?, last_at = ?, cleared_at = NULL, freeze = ? WHERE vehicle_id = ? AND code = ?')
            .run(c.state, old.cleared_at ? when.at : old.first_at, when.at, freeze || (old.cleared_at ? null : old.freeze), v.id, c.code);
        }
      }
      const active = new Set(codes.map((c) => c.code));
      for (const o of q('SELECT code FROM obd_codes WHERE vehicle_id = ? AND cleared_at IS NULL').all(v.id)) {
        if (!active.has(o.code)) q('UPDATE obd_codes SET cleared_at = ? WHERE vehicle_id = ? AND code = ?').run(when.at, v.id, o.code);
      }
    }
    return true;
  }

  function saveTrip(v, rec, when) {
    const t = {
      duration: Math.round(real(rec.duration_s, 'duration_s', 1, 2 * 86400, true)),
      distance: real(rec.distance_km, 'distance_km', 0, 5000, true),
      idle: Math.round(real(rec.idle_s, 'idle_s', 0, 2 * 86400, true)),
      max: real(rec.max_kmh, 'max_kmh', 0, 255, true),
      fuel: real(rec.fuel_l, 'fuel_l', 0, 1000),
      coolant: real(rec.coolant_max_c, 'coolant_max_c', -40, 215),
      gearbox: real(rec.gearbox_max_c, 'gearbox_max_c', -40, 215),
      oil: real(rec.oil_max_c, 'oil_max_c', -40, 215),
      catalyst: real(rec.catalyst_max_c, 'catalyst_max_c', -40, 1300),
    };
    if (t.idle > t.duration) throw bad('idle_s is longer than the trip');
    if (t.distance > (t.max * t.duration) / 3600 + 0.5) throw bad('distance_km does not fit the speed and duration');
    if (!ensureState(v.id).trips_on) return false;
    q('INSERT INTO obd_trips (vehicle_id, end_at, approx, duration_s, distance_km, idle_s, max_kmh, fuel_l, coolant_max_c, gearbox_max_c, oil_max_c, catalyst_max_c) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(v.id, when.at, when.approx, t.duration, t.distance, t.idle, t.max, t.fuel, t.coolant, t.gearbox, t.oil, t.catalyst);
    return true;
  }

  function saveEvent(v, rec, when) {
    if (!Object.hasOwn(REASONS, rec.reason)) throw bad('unknown recording reason');
    const detail = str(rec.detail, 'detail', { max: 80 });
    let fields = rec.fields, rows = rec.rows;
    if (!Array.isArray(fields) || fields[0] !== 't' || new Set(fields).size !== fields.length || fields.some((f) => !SAMPLE_FIELDS.includes(f))) throw bad('bad recording fields');
    if (!Array.isArray(rows) || !rows.length || rows.length > MAX_SAMPLES) throw bad(`a recording is 1 to ${MAX_SAMPLES} samples`);
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== fields.length) throw bad('bad recording sample');
      row.forEach((x, i) => real(x, fields[i], -1000, 100000, i === 0));
    }
    // Trips are off, so how fast someone was going is not kept either.
    if (!ensureState(v.id).trips_on) {
      const keep = fields.map((f) => f !== 'speed_kmh');
      rows = rows.map((r) => r.filter((x, i) => keep[i]));
      fields = fields.filter((f, i) => keep[i]);
    }
    q('INSERT INTO obd_events (vehicle_id, at, approx, reason, detail, fields, samples) VALUES (?,?,?,?,?,?,?)')
      .run(v.id, when.at, when.approx, rec.reason, detail, JSON.stringify(fields), JSON.stringify(rows));
    q(`DELETE FROM obd_events WHERE vehicle_id = ? AND id NOT IN (SELECT id FROM obd_events WHERE vehicle_id = ? ORDER BY at DESC, id DESC LIMIT ${KEEP_EVENTS})`).run(v.id, v.id);
  }

  // ---- requests -------------------------------------------------------------

  const openRequests = (vehicleId, now) => q('SELECT * FROM obd_requests WHERE vehicle_id = ? AND finished_at IS NULL AND expires_at > ? ORDER BY id').all(vehicleId, now.toISOString());
  const finish = (id, result, now) => q('UPDATE obd_requests SET finished_at = ?, result = ? WHERE id = ?').run(now.toISOString(), result, id);

  /** What the dongle in this car is asked to do. It says which car it is in; an older one does not and gets nothing. */
  function commandsFor(device, vin, now) {
    const v = vin && vehicleByVin(device.user_id, vin);
    if (!v) return [];
    return openRequests(v.id, now).map((r) => {
      q('UPDATE obd_requests SET taken_at = COALESCE(taken_at, ?) WHERE id = ?').run(now.toISOString(), r.id);
      return { id: String(r.id), do: r.what };
    });
  }

  /** How clearing the codes went. Counts even if the request was cancelled or ran out meanwhile: it did happen. */
  function saveResult(v, rec, now) {
    const id = str(rec.command, 'command', { max: 20, required: true });
    if (!['cleared', 'refused'].includes(rec.result)) throw bad('result must be cleared or refused');
    const since = real(rec.since_clear_km, 'since_clear_km', 0, SINCE_CLEAR_MAX);
    const r = /^\d+$/.test(id) && q("SELECT * FROM obd_requests WHERE id = ? AND vehicle_id = ? AND what = 'clear'").get(id, v.id);
    if (!r) throw bad('nobody asked for that');
    finish(r.id, rec.result, now);
    // The car's distance counter starts over. We know where it stood, so the meter goes on from there.
    const st = ensureState(v.id);
    if (rec.result === 'cleared' && st.anchor_km != null && st.since_clear_km != null && since != null && since < st.since_clear_km) {
      q('UPDATE obd_state SET anchor_km = ?, anchor_since = ?, since_clear_km = ? WHERE vehicle_id = ?')
        .run(st.anchor_km + st.since_clear_km - st.anchor_since, since, since, v.id);
    }
  }

  /** The latest request of each kind, for a day after it ended. */
  function requestsOf(vehicleId, now = new Date()) {
    const out = {};
    for (const what of Object.keys(REQUEST_MS)) {
      const r = q('SELECT * FROM obd_requests WHERE vehicle_id = ? AND what = ? ORDER BY id DESC LIMIT 1').get(vehicleId, what);
      if (!r) continue;
      const at = r.finished_at || (r.expires_at <= now.toISOString() ? r.expires_at : null);
      if (at && now - Date.parse(at) > 864e5) continue;
      out[what] = { status: r.finished_at ? r.result : at ? 'expired' : r.taken_at ? 'taken' : 'waiting', at: at || r.created_at };
    }
    return out;
  }

  /** Files one record under its vehicle. Returns { status, news }. */
  function apply(v, rec, when, now) {
    let news = false, status = 'ok';
    if (rec.kind === 'check') {
      news = saveCheck(v, rec, when);
      // Any reading taken since the question answers it, an ordinary drive included.
      if (!when.approx) for (const r of openRequests(v.id, now)) if (r.what === 'read' && Date.parse(when.at) >= Date.parse(r.created_at) - CLOCK_SLACK_MS) finish(r.id, 'done', now);
    } else if (rec.kind === 'result') saveResult(v, rec, now);
    else if (rec.kind === 'trip') status = saveTrip(v, rec, when) ? 'ok' : 'ignored';
    else if (rec.kind === 'event') saveEvent(v, rec, when);
    else throw bad('unknown record kind');
    ensureState(v.id);
    q('UPDATE obd_state SET last_sync = ? WHERE vehicle_id = ?').run(now.toISOString(), v.id);
    return { status, news };
  }

  function report(device, body, now = new Date()) {
    if (body.v !== 1) throw bad('unsupported report version');
    if (!Array.isArray(body.records) || body.records.length > MAX_RECORDS) throw bad(`records must be a list of at most ${MAX_RECORDS}`);
    const fw = str(body.fw, 'fw', { max: 40 }), inCar = str(body.vin, 'vin', { max: 17 }).toUpperCase();
    const news = new Set();
    q('UPDATE obd_devices SET last_seen = ?, fw = ? WHERE id = ?').run(now.toISOString(), fw, device.id);
    q('DELETE FROM obd_seen WHERE received_at < ?').run(new Date(now.getTime() - SEEN_DAYS * 864e5).toISOString());
    // Each record stands alone: a bad one is refused without losing the rest of the batch.
    const results = body.records.map((rec) => {
      const id = typeof rec?.id === 'string' ? rec.id.slice(0, 64) : null;
      try {
        return tx(() => {
          if (!id || !/^[\w-]{8,64}$/.test(rec.id)) throw bad('record id must be 8 to 64 letters, digits, - or _');
          if (q('SELECT 1 FROM obd_seen WHERE user_id = ? AND record_id = ?').get(device.user_id, id)) return { id, status: 'duplicate' };
          const vin = str(rec.vin, 'vin', { max: 17, required: true }).toUpperCase();
          if (!VIN_RE.test(vin)) throw bad('that is not a VIN');
          const when = timeOf(rec, now);
          const v = vehicleByVin(device.user_id, vin);
          let status;
          if (v) {
            const out = apply(v, rec, when, now);
            status = out.status;
            if (out.news) news.add(v.id);
          } else if (rec.kind === 'trip') {
            status = 'ignored'; // trips are opt-in, and nobody has opted in for a car we do not know
          } else {
            status = 'unclaimed';
            q('INSERT INTO obd_pending (user_id, vin, payload, received_at) VALUES (?,?,?,?)').run(device.user_id, vin, JSON.stringify({ ...rec, vin }), now.toISOString());
            q(`DELETE FROM obd_pending WHERE user_id = ? AND id NOT IN (SELECT id FROM obd_pending WHERE user_id = ? ORDER BY id DESC LIMIT ${MAX_PENDING})`).run(device.user_id, device.user_id);
          }
          q('INSERT INTO obd_seen (user_id, record_id, received_at) VALUES (?,?,?)').run(device.user_id, id, now.toISOString());
          return { id, status };
        });
      } catch (e) {
        if (!(e instanceof HttpError)) throw e; // our fault: answer 500 so the dongle keeps its data
        return { id, status: 'rejected', error: e.message };
      }
    });
    for (const id of news) ctx.onNews(id);
    return { time: now.toISOString(), results, commands: commandsFor(device, inCar, now) };
  }

  /** Files whatever was waiting for a VIN this person's garage now has. Call inside a transaction. */
  function adopt(user) {
    for (const { vin } of q('SELECT DISTINCT vin FROM obd_pending WHERE user_id = ?').all(user.id)) {
      const v = vehicleByVin(user.id, vin);
      if (!v) continue;
      for (const p of q('SELECT * FROM obd_pending WHERE user_id = ? AND vin = ? ORDER BY id').all(user.id, vin)) {
        const rec = parse(p.payload, {}), got = new Date(p.received_at);
        try {
          apply(v, rec, timeOf(rec, got), got);
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          console.error(`waiting OBD record for vehicle ${v.id} dropped: ${e.message}`);
        }
      }
      q('DELETE FROM obd_pending WHERE user_id = ? AND vin = ?').run(user.id, vin);
    }
  }

  // ---- state ----------------------------------------------------------------

  /** Tires, tank and the like in the vehicle's own units, or null. Tires are in the order the car lists them, not by wheel. */
  function extras(json, metric) {
    const x = parse(json, null);
    if (!x) return null;
    const out = {};
    if (x.tires_bar) {
      const bars = x.tires_bar.value, top = Math.max(...bars.filter((b) => b != null));
      out.tires = {
        at: x.tires_bar.at, unit: metric ? 'BAR' : 'PSI',
        list: bars.map((b) => (b == null ? null : { pressure: metric ? r1(b) : Math.round(b * 14.50377), low: b < TIRE_LOW || b < top * TIRE_BEHIND })),
      };
      out.tires.low = out.tires.list.some((t) => t?.low);
    }
    if (x.tank_l) out.tank = { at: x.tank_l.at, amount: r1(metric ? x.tank_l.value : x.tank_l.value / L_PER_GAL) };
    if (x.since_oil_reset_km) out.since_oil_reset = { at: x.since_oil_reset_km.at, distance: Math.round(fromKm(x.since_oil_reset_km.value, metric ? 'km' : 'mi')) };
    if (x.misfires) out.misfires = { at: x.misfires.at, counts: x.misfires.value, ten: x.misfires_ten?.value || null };
    const temp = (v) => (v == null ? null : Math.round(metric ? v : v * 1.8 + 32));
    if (out.tires && x.tires_c?.value.length === out.tires.list.length) out.tires.temps = x.tires_c.value.map(temp);
    if (x.outside_c || x.cabin_c || x.ac_kpa) {
      out.climate = {
        at: (x.outside_c || x.cabin_c || x.ac_kpa).at, outside: temp(x.outside_c?.value), cabin: temp(x.cabin_c?.value),
        ac: x.ac_kpa ? (metric ? Math.round(x.ac_kpa.value) : Math.round(x.ac_kpa.value / 6.894757)) : null,
      };
    }
    if (x.light_km?.value) out.light_on = { at: x.light_km.at, distance: Math.round(fromKm(x.light_km.value, metric ? 'km' : 'mi')) };
    if (x.permanent) out.permanent = { at: x.permanent.at, codes: x.permanent.value.map((code) => ({ code, text: CODE_TEXT[code] || '' })) };
    return out;
  }

  /** Everything known about a vehicle from its dongle, in the vehicle's own units. Null if there never was one. */
  function vehicleObd(v) {
    const st = q('SELECT * FROM obd_state WHERE vehicle_id = ?').get(v.id);
    if (!st) return null;
    const metric = v.unit === 'km';
    const codes = q('SELECT code, state, first_at, last_at, cleared_at, freeze FROM obd_codes WHERE vehicle_id = ? ORDER BY state = \'stored\' DESC, last_at DESC, code').all(v.id)
      .map((c) => ({ ...c, text: CODE_TEXT[c.code] || '', freeze: parse(c.freeze, null) }));
    const temp = (c) => (c == null ? null : Math.round(metric ? c : c * 1.8 + 32));
    const trip = (t) => {
      const distance = fromKm(t.distance_km, metric ? 'km' : 'mi');
      return {
        id: t.id, start_at: new Date(Date.parse(t.end_at) - t.duration_s * 1000).toISOString(), end_at: t.end_at, approx: !!t.approx,
        duration_s: t.duration_s, idle_s: t.idle_s, distance: r1(distance), max_speed: Math.round(fromKm(t.max_kmh, metric ? 'km' : 'mi')),
        avg_speed: Math.round(distance / (t.duration_s / 3600)), fuel: t.fuel_l == null ? null : r2(metric ? t.fuel_l : t.fuel_l / L_PER_GAL),
        gearbox_max: temp(t.gearbox_max_c), oil_max: temp(t.oil_max_c), catalyst_max: temp(t.catalyst_max_c),
      };
    };
    const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString();
    const month = q('SELECT COUNT(*) AS trips, COALESCE(SUM(distance_km), 0) AS km, COALESCE(SUM(duration_s), 0) AS s FROM obd_trips WHERE vehicle_id = ? AND end_at >= ?').get(v.id, monthAgo);
    return {
      last_sync: st.last_sync,
      checked_at: st.checked_at,
      codes: codes.filter((c) => !c.cleared_at),
      cleared: codes.filter((c) => c.cleared_at).slice(0, 10),
      battery: st.battery_rest == null && st.battery_run == null ? null : {
        rest: st.battery_rest, running: st.battery_run,
        low: st.battery_rest != null && st.battery_prev != null && st.battery_rest < BATTERY_LOW && st.battery_prev < BATTERY_LOW,
      },
      extra: extras(st.extra, metric),
      emissions: emissions(st.mil, parse(st.monitors, null), v.year),
      meter_source: st.meter_source,
      needs_start: st.meter_source === 'distance' && st.anchor_km == null && v.unit !== 'hr' && st.since_clear_km < SINCE_CLEAR_MAX,
      held: parse(st.held, null),
      trips_on: !!st.trips_on,
      requests: requestsOf(v.id),
      trips: q('SELECT * FROM obd_trips WHERE vehicle_id = ? ORDER BY end_at DESC, id DESC LIMIT 50').all(v.id).map(trip),
      trip_count: q('SELECT COUNT(*) AS n FROM obd_trips WHERE vehicle_id = ?').get(v.id).n,
      month: { trips: month.trips, distance: r1(fromKm(month.km, metric ? 'km' : 'mi')), duration_s: month.s },
      events: q('SELECT id, at, approx, reason, detail FROM obd_events WHERE vehicle_id = ? ORDER BY at DESC, id DESC').all(v.id).map((e) => ({ ...e, approx: !!e.approx, title: REASONS[e.reason] })),
    };
  }

  const userObd = (user) => ({
    devices: q('SELECT id, name, fw, created_at, last_seen FROM obd_devices WHERE user_id = ? ORDER BY id').all(user.id),
    unclaimed: q('SELECT vin, COUNT(*) AS records, MAX(received_at) AS last FROM obd_pending WHERE user_id = ? GROUP BY vin ORDER BY last DESC').all(user.id),
  });

  /** For reminders. Pending codes are left out: many clear themselves. */
  function attention(v) {
    if (!v.obd) return [];
    const out = v.obd.codes.filter((c) => c.state === 'stored')
      .map((c) => ({ key: `obd:code:${v.id}:${c.code}`, status: 'code', text: `${v.name}: trouble code ${c.code}${c.text ? ` (${c.text})` : ''}` }));
    if (v.obd.battery?.low) out.push({ key: `obd:battery:${v.id}`, status: 'battery', text: `${v.name}: battery is weak (${r1(v.obd.battery.rest)} V at rest)` });
    const tires = v.obd.extra?.tires;
    if (tires?.low) out.push({ key: `obd:tires:${v.id}`, status: 'tires', text: `${v.name}: a tire is low (${Math.min(...tires.list.filter(Boolean).map((t) => t.pressure))} ${tires.unit === 'PSI' ? 'psi' : 'bar'})` });
    return out;
  }

  // ---- routes: handler(match, body, user) -----------------------------------

  const routes = [
    ['POST', /^\/api\/obd\/devices$/, (m, b, user) => {
      const name = str(b.name, 'name', { max: 30, required: true });
      if (q('SELECT COUNT(*) AS n FROM obd_devices WHERE user_id = ?').get(user.id).n >= MAX_DEVICES) throw bad('that is plenty of dongles');
      const token = 'gbd_' + crypto.randomBytes(24).toString('base64url');
      const r = q('INSERT INTO obd_devices (token, user_id, name, created_at) VALUES (?,?,?,?)').run(sha256(token), user.id, name, due.today());
      return { id: Number(r.lastInsertRowid), token }; // shown once; only its hash is kept
    }],
    ['DELETE', /^\/api\/obd\/devices\/(\d+)$/, (m, b, user) => {
      if (!q('DELETE FROM obd_devices WHERE id = ? AND user_id = ?').run(m[1], user.id).changes) throw new HttpError(404, 'dongle not found');
      return { ok: true };
    }],
    // "This VIN is that car": fills in the vehicle's VIN and files what was waiting.
    ['POST', /^\/api\/obd\/claim$/, (m, b, user) => tx(() => {
      const vin = str(b.vin, 'VIN', { max: 17, required: true }).toUpperCase();
      if (!q('SELECT 1 FROM obd_pending WHERE user_id = ? AND vin = ?').get(user.id, vin)) throw new HttpError(404, 'nothing is waiting for that VIN');
      const v = vehicleFor(user, num(b.vehicle_id, 'vehicle', { required: true }), true);
      if (v.type === 'boat') throw bad('a boat does not have a VIN');
      if (v.vin && v.vin !== vin) throw bad(`${v.name} already has a different VIN (${v.vin})`);
      q('UPDATE vehicles SET vin = ? WHERE id = ?').run(vin, v.id);
      adopt(user);
      return { ok: true };
    })],
    ['DELETE', /^\/api\/obd\/unclaimed\/([A-Z0-9]{17})$/, (m, b, user) => {
      q('DELETE FROM obd_pending WHERE user_id = ? AND vin = ?').run(user.id, m[1]);
      return { ok: true };
    }],

    // Everyone the vehicle is shared with sees its trips, so only the owner can switch them on.
    ['PUT', /^\/api\/vehicles\/(\d+)\/obd$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], true);
      if (typeof b.trips !== 'boolean') throw bad('trips must be true or false');
      ensureState(v.id);
      q('UPDATE obd_state SET trips_on = ? WHERE vehicle_id = ?').run(b.trips ? 1 : 0, v.id);
      return { ok: true };
    }],
    // Clearing changes the car, so that one is the owner's.
    ['POST', /^\/api\/vehicles\/(\d+)\/obd\/requests$/, (m, b, user) => tx(() => {
      if (!Object.hasOwn(REQUEST_MS, b.do)) throw bad('do must be read or clear');
      const v = vehicleFor(user, m[1], b.do === 'clear' ? true : 'meter'), now = new Date();
      if (!v.vin || !q('SELECT 1 FROM obd_state WHERE vehicle_id = ? AND last_sync IS NOT NULL').get(v.id)) throw bad('no dongle has reported for this vehicle yet');
      if (b.do === 'clear' && !q('SELECT 1 FROM obd_codes WHERE vehicle_id = ? AND cleared_at IS NULL').get(v.id)) throw bad('there are no codes to clear');
      if (openRequests(v.id, now).some((r) => r.what === b.do)) throw bad('already asked');
      q('DELETE FROM obd_requests WHERE vehicle_id = ? AND created_at < ?').run(v.id, new Date(now - SEEN_DAYS * 864e5).toISOString());
      q('INSERT INTO obd_requests (vehicle_id, what, created_at, expires_at) VALUES (?,?,?,?)').run(v.id, b.do, now.toISOString(), new Date(+now + REQUEST_MS[b.do]).toISOString());
      return { ok: true };
    })],
    ['DELETE', /^\/api\/vehicles\/(\d+)\/obd\/requests\/(read|clear)$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], m[2] === 'clear' ? true : 'meter'), now = new Date();
      const r = openRequests(v.id, now).find((x) => x.what === m[2]);
      if (!r) throw new HttpError(404, 'nothing to cancel');
      finish(r.id, 'cancelled', now);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/vehicles\/(\d+)\/trips$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], true);
      return { deleted: Number(q('DELETE FROM obd_trips WHERE vehicle_id = ?').run(v.id).changes) };
    }],
    // Starting point for cars that report distance but not the odometer. It is a meter reading like any other.
    ['POST', /^\/api\/vehicles\/(\d+)\/obd\/start$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'meter');
      const miles = num(b.miles, 'odometer', { required: true });
      const st = q('SELECT * FROM obd_state WHERE vehicle_id = ?').get(v.id);
      if (st?.meter_source !== 'distance' || st.since_clear_km == null || v.unit === 'hr') throw bad('this vehicle does not need a starting point');
      q('UPDATE obd_state SET anchor_km = ?, anchor_since = ?, held = NULL WHERE vehicle_id = ?').run(toKm(miles, v.unit), st.since_clear_km, v.id);
      q('INSERT INTO odometer_readings (vehicle_id, date, miles, user_id) VALUES (?,?,?,?)').run(v.id, due.today(), miles, user.id);
      return { ok: true };
    })],
    // A reading that looked wrong: use it anyway, or drop it.
    ['POST', /^\/api\/vehicles\/(\d+)\/obd\/held$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'meter');
      const held = parse(q('SELECT held FROM obd_state WHERE vehicle_id = ?').get(v.id)?.held, null);
      if (!held) throw new HttpError(404, 'no reading is waiting');
      if (b.accept === true) {
        if (held.kind !== 'jump') throw bad('fix or delete the reading it disagrees with first');
        storeMeter(v.id, held.value, held.date);
      } else q('UPDATE obd_state SET held = NULL WHERE vehicle_id = ?').run(v.id);
      return { ok: true };
    })],

    ['GET', /^\/api\/obd\/events\/(\d+)\.csv$/, (m, b, user) => {
      const { row } = vehicleOfRow(user, 'obd_events', m[1], 'recording');
      const lines = [parse(row.fields, []), ...parse(row.samples, [])].map((r) => r.map((x) => x ?? '').join(','));
      return { raw: lines.join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8', filename: `recording-${row.at.slice(0, 19).replace(/[T:]/g, '-')}.csv` };
    }],
    ['DELETE', /^\/api\/obd\/events\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'obd_events', m[1], 'recording', 'meter');
      q('DELETE FROM obd_events WHERE id = ?').run(m[1]);
      return { ok: true };
    }],
  ];

  return { routes, deviceFor, report, adopt, vehicleObd, userObd, attention };
}

module.exports = { createObd, CODE_RE, CODE_TEXT, MIGRATE_V7, MIGRATE_V11, MIGRATE_V12, MIGRATE_V13, checkReading, emissions };
