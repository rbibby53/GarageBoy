'use strict';
// GarageBoy: vehicle maintenance tracker. Zero npm dependencies (node:http + node:sqlite).

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const due = require('./lib/due');
const { TYPES, scheduleFor, demoVehicle } = require('./lib/templates');
const { createOidc } = require('./lib/oidc');
const { HttpError, bad, str, num, dateStr, cents } = require('./lib/validate');
const { createExtras, MIGRATE_V3 } = require('./lib/extras');
const { createDirectory, MIGRATE_V5 } = require('./lib/directory');
const { createObd, MIGRATE_V7, MIGRATE_V11, MIGRATE_V12, MIGRATE_V13 } = require('./lib/obd');
const { createMore, partsFor } = require('./lib/more');
const { createClaude } = require('./lib/claude');
const { createReceipt } = require('./lib/receipt');
const { createManual } = require('./lib/manual');
const { createCodes } = require('./lib/codes');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 5 * 1024 * 1024;
const MAX_LOGOUT_BODY = 64 * 1024;
const SESSION_DAYS = 30;
const SCHEMA_VERSION = 14;
const VERSION = require('./package.json').version;
const ADMIN_EDIT_PERMS = 'meter,log,schedule,glovebox'; // what an admin in edit mode may change on someone else's vehicle
const ENTRY_ROUTE = /^\/api\/vehicles\/\d+\/(odometer|logs|fuel)$/; // what the page can save offline and send later
const DEFAULT_PORT = 7284; // R-A-V-4 on a phone keypad

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// Note: the "miles" / "odometer" columns hold the vehicle's meter reading in
// its own unit (vehicles.unit: 'mi' or 'hr').
const SCHEMA = `
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  year INTEGER,
  make TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  trim TEXT NOT NULL DEFAULT '',
  vin TEXT NOT NULL DEFAULT '',
  plate TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'red',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS schedule_items (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  interval_miles INTEGER,
  interval_months INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  baseline_date TEXT,
  baseline_odometer INTEGER,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS service_logs (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  odometer INTEGER NOT NULL,
  title TEXT NOT NULL,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  shop TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS service_log_items (
  log_id INTEGER NOT NULL REFERENCES service_logs(id) ON DELETE CASCADE,
  schedule_item_id INTEGER NOT NULL REFERENCES schedule_items(id) ON DELETE CASCADE,
  PRIMARY KEY (log_id, schedule_item_id)
);
CREATE TABLE IF NOT EXISTS odometer_readings (
  id INTEGER PRIMARY KEY,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  miles INTEGER NOT NULL,
  log_id INTEGER REFERENCES service_logs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_logs_vehicle ON service_logs(vehicle_id, date);
CREATE INDEX IF NOT EXISTS idx_readings_vehicle ON odometer_readings(vehicle_id, date);
`;

// Version 2: users, sessions, sharing, vehicle types and meter units.
const MIGRATE_V2 = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE vehicle_members (
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  PRIMARY KEY (vehicle_id, user_id)
);
CREATE TABLE vehicle_invites (
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  PRIMARY KEY (vehicle_id, email)
);
ALTER TABLE vehicles ADD COLUMN type TEXT NOT NULL DEFAULT 'car';
ALTER TABLE vehicles ADD COLUMN unit TEXT NOT NULL DEFAULT 'mi';
ALTER TABLE service_logs ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE odometer_readings ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
PRAGMA user_version = 2;
`;

const COLORS = ['red', 'blue', 'green', 'silver', 'white', 'black', 'gold', 'charcoal', 'iceblue', 'burgundy', 'wrblue'];
// Which sprite a vehicle is drawn with. The first of each list is the default.
const STYLES = {
  car: ['suv', 'sedan', 'hatch', 'coupe', 'wagon', 'van', 'truck', 'jeep', 'rv', 'moto', 'convertible', 'sportbike', 'scooter', 'trailer', 'rav4', 'qx60', 'enclave', 'mustang68', 'silverado', 'sonata', 'ram', 'k5', 'wrx', 'impala67', 'delorean', 'transam', 'beetle', 'db5', 'caddy59'],
  boat: ['runabout', 'pontoon', 'sail', 'jetski', 'fishing', 'bowrider'],
  offroad: ['atv', 'utv', 'dirtbike', 'snowmobile'],
};
const styleFor = (type, style) => (STYLES[type].includes(style) ? style : STYLES[type][0]);
// What someone a vehicle is shared with may do, beyond looking. The owner can do all of it,
// plus delete the vehicle and hand it to someone else.
const PERMS = ['meter', 'log', 'schedule', 'glovebox', 'edit', 'share'];
const DEFAULT_PERMS = 'meter,log,schedule,glovebox'; // what a member could do before permissions existed
const NEEDS = {
  meter: 'add readings and fuel', log: 'change service records', schedule: 'change the schedule',
  glovebox: 'change the glovebox', edit: 'edit this vehicle', share: 'manage sharing',
};
const permsOf = (text) => PERMS.filter((p) => String(text || '').split(',').includes(p));

// The character creator: how many choices each part of a player's sprite has (see public/sprites.js).
const AVATAR = { skin: 5, hair: 7, hair_color: 7, shirt: 8, extra: 5 };
function avatarOf(row) {
  try {
    const a = JSON.parse(row.avatar);
    return a && typeof a === 'object' ? Object.fromEntries(Object.keys(AVATAR).map((k) => [k, Number.isInteger(a[k]) && a[k] >= 0 && a[k] < AVATAR[k] ? a[k] : 0])) : null;
  } catch {
    return null;
  }
}
const meterDecimals = (unit) => (unit === 'hr' ? 1 : 0);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

// ---- app --------------------------------------------------------------------

/**
 * config.oidc: { issuer, clientId, clientSecret, scopes } turns on sign-in; without it
 * the app runs as a single local user with no login. config.baseUrl is the public URL.
 */
function createApp(dbPath, config = {}) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA temp_store = MEMORY;'); // no temp files: the container's root is read-only

  // ---- backups: whole-database snapshots next to the database ---------------
  const backupDir = dbPath === ':memory:' ? null : path.join(path.dirname(dbPath), 'backups');
  function snapshot(label, { keepExisting = false } = {}) {
    if (!backupDir) return null;
    fs.mkdirSync(backupDir, { recursive: true });
    const file = path.join(backupDir, `garageboy-${label}.db`);
    if (keepExisting && fs.existsSync(file)) return file; // an upgrade that failed half way must not replace the copy made before it
    fs.rmSync(file, { force: true });
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); // a consistent copy, safe while the app is running
    return file;
  }
  /** One snapshot a day, keeping the newest `backupKeep` (default 14, 0 turns it off). Returns the new file or null. */
  function dailyBackup() {
    const keep = config.backupKeep ?? 14;
    if (!backupDir || keep <= 0) return null;
    const dated = /^garageboy-\d{4}-\d{2}-\d{2}\.db$/;
    const name = `garageboy-${due.today()}.db`;
    const have = fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((f) => dated.test(f)) : [];
    if (have.includes(name)) return null;
    const file = snapshot(due.today());
    for (const old of [...have, name].sort().reverse().slice(keep)) fs.rmSync(path.join(backupDir, old), { force: true });
    return file;
  }

  // An existing database gets a snapshot before its schema is changed.
  const before = db.prepare('PRAGMA user_version').get().user_version;
  const existing = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vehicles'").get();
  if (before > SCHEMA_VERSION) {
    // An older GarageBoy on a newer database would run without the tables and rules the newer one relies on.
    db.close();
    throw new Error(`this database was last opened by a newer GarageBoy (schema v${before}; this is ${VERSION}, schema v${SCHEMA_VERSION}). `
      + `Run the newer version, or restore the snapshot it made before upgrading: ${backupDir ? path.join(backupDir, `garageboy-before-v${before}.db`) : 'backups/garageboy-before-v' + before + '.db'}`);
  }
  if (existing && before < SCHEMA_VERSION) {
    const file = snapshot(`before-v${SCHEMA_VERSION}`, { keepExisting: true });
    if (file) console.log(`Database upgrade v${before || 1} -> v${SCHEMA_VERSION}. Snapshot of the old one: ${file}`);
  }
  db.exec(SCHEMA);
  if (db.prepare('PRAGMA user_version').get().user_version < 2) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V2);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 3) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V3);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 4) {
    db.exec('BEGIN');
    db.exec(`ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
             ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 4;`);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 5) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V5);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 6) {
    db.exec('BEGIN');
    // The identity provider's session id, so it can end one session from its side (back-channel logout).
    db.exec("ALTER TABLE sessions ADD COLUMN sid TEXT NOT NULL DEFAULT ''; PRAGMA user_version = 6;");
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 7) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V7);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 8) {
    db.exec('BEGIN');
    // Existing members and invites keep exactly what they could do before.
    db.exec(`ALTER TABLE vehicle_members ADD COLUMN perms TEXT NOT NULL DEFAULT '${DEFAULT_PERMS}';
             ALTER TABLE vehicle_invites ADD COLUMN perms TEXT NOT NULL DEFAULT '${DEFAULT_PERMS}';
             PRAGMA user_version = 8;`);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 9) {
    db.exec('BEGIN');
    db.exec('ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 9;');
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 10) {
    db.exec('BEGIN');
    // What admins did: every change made in someone else's garage, and every admin action.
    db.exec('CREATE TABLE admin_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL); PRAGMA user_version = 10;');
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 11) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V11);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 12) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V12);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 13) {
    db.exec('BEGIN');
    db.exec(MIGRATE_V13);
    db.exec('COMMIT');
  }
  if (db.prepare('PRAGMA user_version').get().user_version < 14) {
    db.exec('BEGIN');
    // An invite made by picking someone from the directory is for that account, whatever email it reports later.
    // A renewal remembers its day of the month, so one on the 31st does not settle on the 28th.
    // Entries a browser saved without a signal carry an id, so one that is sent twice is kept once.
    db.exec(`ALTER TABLE vehicle_invites ADD COLUMN dir_uid TEXT NOT NULL DEFAULT '';
             ALTER TABLE vehicle_dates ADD COLUMN day INTEGER;
             CREATE TABLE seen_entries (
               user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
               entry_id TEXT NOT NULL,
               at TEXT NOT NULL,
               PRIMARY KEY (user_id, entry_id)
             );
             PRAGMA user_version = 14;`);
    db.exec('COMMIT');
  }

  const q = (sql) => db.prepare(sql);
  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };

  const oidc = config.oidc ? createOidc({ ...config.oidc, baseUrl: config.baseUrl }) : null;
  const secureCookies = /^https:/i.test(config.baseUrl || '');
  const cookie = (name, value, maxAge) =>
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookies ? '; Secure' : ''}`;

  // ---- users ----------------------------------------------------------------

  // The built-in user for no-login mode. It also holds any data created before sign-in was turned on.
  function localUser() {
    let u = q("SELECT * FROM users WHERE sub = 'local'").get();
    if (!u) {
      q("INSERT INTO users (sub, name, created_at) VALUES ('local', 'PLAYER 1', ?)").run(due.today());
      u = q("SELECT * FROM users WHERE sub = 'local'").get();
    }
    return u;
  }

  function adoptOrphans(userId) {
    q(`INSERT INTO vehicle_members (vehicle_id, user_id, role)
       SELECT id, ?, 'owner' FROM vehicles WHERE id NOT IN (SELECT vehicle_id FROM vehicle_members)`).run(userId);
  }

  if (!oidc) tx(() => adoptOrphans(localUser().id));

  function userFromClaims(claims) {
    return tx(() => {
      const sub = 'oidc:' + claims.sub;
      const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase().slice(0, 200) : '';
      const name = String(claims.name || claims.preferred_username || email || 'PLAYER').trim().slice(0, 40);
      // Real first name for labels ("RYAN'S RAV4"), nickname for what Gus calls you.
      const word = (x) => (typeof x === 'string' ? x.trim().split(/\s+/)[0].slice(0, 24) : '');
      const firstName = word(claims.given_name) || (claims.name ? word(claims.name) : '');
      const custom = config.oidc.nicknameClaim;
      let nickname = typeof claims[custom || 'nickname'] === 'string' ? claims[custom || 'nickname'].trim().slice(0, 24) : '';
      // Many providers fill `nickname` with the login name by default. That is not a nickname.
      if (!custom && nickname.toLowerCase() === String(claims.preferred_username || '').trim().toLowerCase()) nickname = '';
      let u = q('SELECT * FROM users WHERE sub = ?').get(sub);
      if (u) {
        q('UPDATE users SET email = ?, name = ?, first_name = ?, nickname = ? WHERE id = ?').run(email, name, firstName, nickname, u.id);
      } else {
        const first = !q("SELECT 1 FROM users WHERE sub != 'local'").get();
        const id = Number(q('INSERT INTO users (sub, email, name, first_name, nickname, created_at) VALUES (?,?,?,?,?,?)').run(sub, email, name, firstName, nickname, due.today()).lastInsertRowid);
        if (first) {
          // First person to sign in inherits whatever was created before sign-in was turned on.
          const local = q("SELECT id FROM users WHERE sub = 'local'").get();
          if (local) {
            q('UPDATE vehicle_members SET user_id = ? WHERE user_id = ?').run(id, local.id);
            q('UPDATE service_logs SET user_id = ? WHERE user_id = ?').run(id, local.id);
            q('UPDATE odometer_readings SET user_id = ? WHERE user_id = ?').run(id, local.id);
            q('UPDATE users SET settings = (SELECT settings FROM users WHERE id = ?) WHERE id = ?').run(local.id, id);
          }
          adoptOrphans(id);
        }
        u = { id };
      }
      // Invites waiting for this person. One made by typing an email address goes to whoever the identity provider
      // says has that address. One made by picking a person from the directory is for that account: someone the
      // directory knows as a different account does not get it by reporting the same address. (Where the token
      // subject is not the directory's id, accounts cannot be told apart this way and the address decides, as before.)
      const subject = String(claims.sub);
      const known = q('SELECT 1 FROM directory_users WHERE uid = ?').get(subject) ? 1 : 0;
      const mine = "dir_uid = ? OR (email != '' AND email = ? AND (dir_uid = '' OR ? = 0))";
      q(`INSERT OR IGNORE INTO vehicle_members (vehicle_id, user_id, role, perms) SELECT vehicle_id, ?, 'member', perms FROM vehicle_invites WHERE ${mine}`).run(u.id, subject, email, known);
      q(`DELETE FROM vehicle_invites WHERE ${mine}`).run(subject, email, known);
      return q('SELECT * FROM users WHERE id = ?').get(u.id);
    });
  }

  function currentUser(req) {
    if (!oidc) return localUser();
    const token = parseCookies(req).gb_session;
    if (!token) return null;
    return q('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?')
      .get(sha256(token), Math.floor(Date.now() / 1000)) || null;
  }

  // Settings for the whole instance, set by admins.
  const instance = () => {
    let s = {};
    try { s = JSON.parse(q("SELECT value FROM meta WHERE key = 'instance'").get()?.value || '{}') || {}; } catch { /* keep defaults */ }
    return {
      unit: s.unit === 'km' ? 'km' : 'mi',
      packs: { boats: s.packs?.boats !== false, offroad: s.packs?.offroad !== false },
      share_perms: Array.isArray(s.share_perms) ? PERMS.filter((p) => s.share_perms.includes(p)) : permsOf(DEFAULT_PERMS),
    };
  };
  const adminLog = (user, action) => {
    q('INSERT INTO admin_log (at, who, action) VALUES (?,?,?)').run(new Date().toISOString(), user.email || user.name, action);
    q('DELETE FROM admin_log WHERE id <= (SELECT MAX(id) FROM admin_log) - 500').run();
    if (!config.quiet) console.log(`admin: ${user.email || user.name}: ${action}`);
  };
  const adminOnly = (user) => { if (!user.admin) throw new HttpError(403, 'admins only'); };

  // Which handheld the app looks like: GarageBoy Color (the original), Advance or Classic.
  const CONSOLES = ['color', 'advance', 'classic'];
  // Who keeps your books. Empty until you have picked, so a new player is asked once.
  const MECHANICS = ['gus', 'rosie', 'abayomi'];
  // Things for the shop, bought with XP you have earned. Spending does not lower your level: points are XP minus what you spent.
  const DECOR = [
    ['plant', 'POTTED PLANT', 60], ['clock', 'WALL CLOCK', 80], ['poster', 'RACE POSTER', 100], ['checker', 'CHEQUERED FLOOR', 200],
    ['dog', 'SHOP DOG', 250], ['pump', 'VINTAGE GAS PUMP', 300], ['arcade', 'ARCADE CABINET', 400],
  ];
  const decorOf = (s) => {
    const ids = DECOR.map((d) => d[0]);
    const owned = Array.isArray(s.decor?.owned) ? ids.filter((id) => s.decor.owned.includes(id)) : [];
    return { owned, on: Array.isArray(s.decor?.on) ? owned.filter((id) => s.decor.on.includes(id)) : [] };
  };
  const settingsOf = (user) => {
    const packs = instance().packs;
    let s = {};
    try { s = JSON.parse(user.settings) || {}; } catch { /* keep defaults */ }
    const topic = typeof s.notify?.topic === 'string' ? s.notify.topic : '';
    return { call_me: typeof s.call_me === 'string' ? s.call_me : '', console: CONSOLES.includes(s.console) ? s.console : 'color', mechanic: MECHANICS.includes(s.mechanic) ? s.mechanic : '', decor: decorOf(s), dlc: { boats: !!s.dlc?.boats && packs.boats, offroad: !!s.dlc?.offroad && packs.offroad }, notify: { topic, enabled: !!s.notify?.enabled && !!topic } };
  };

  // ---- access control -------------------------------------------------------

  const can = (v, perm) => v.role === 'owner' || permsOf(v.perms).includes(perm);
  // Returns the vehicle (with the caller's role and permissions) or throws. Unknown and not-shared look the same.
  // need: nothing to just look, true for owner only, or the name of a permission.
  function vehicleFor(user, id, need) {
    let v = q('SELECT v.*, m.role, m.perms FROM vehicles v JOIN vehicle_members m ON m.vehicle_id = v.id AND m.user_id = ? WHERE v.id = ?').get(user.id, id);
    // An admin may look at any vehicle, and change none they have not been given.
    if (!v && user.admin) {
      v = q('SELECT * FROM vehicles WHERE id = ?').get(id);
      if (v) Object.assign(v, { role: 'admin', perms: user.adminEdit ? ADMIN_EDIT_PERMS : '' });
      if (v) user.adminOn = v; // so a change made here can be logged
    }
    if (!v) throw new HttpError(404, 'vehicle not found');
    if (need === true && v.role !== 'owner') throw new HttpError(403, 'only the owner can do that');
    if (typeof need === 'string' && !can(v, need)) throw new HttpError(403, `you do not have permission to ${NEEDS[need]} on ${v.name}`);
    return v;
  }
  // What an admin's edit-mode request did, in words, for the admin log.
  function editWords(method, pathname) {
    const verb = { POST: 'added', PUT: 'changed', PATCH: 'changed', DELETE: 'deleted' }[method] || method;
    const parts = pathname.split('/').filter((p) => p && p !== 'api' && p !== 'vehicles' && !/^\d+$/.test(p));
    const NOUN = { odometer: 'a reading', readings: 'a reading', logs: 'a service record', fuel: 'a fill-up', items: 'a schedule item', specs: 'a spec', dates: 'a renewal date', attachments: 'an attachment', obd: 'a dongle request', codes: 'a trouble code question', recalls: 'a recall' };
    return `${verb} ${NOUN[parts[0]] || parts.join(' ') || 'the vehicle'}`;
  }
  function vehicleOfRow(user, table, id, what, need) {
    const row = q(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!row) throw new HttpError(404, `${what} not found`);
    let vehicle;
    try {
      vehicle = vehicleFor(user, row.vehicle_id);
    } catch {
      throw new HttpError(404, `${what} not found`);
    }
    if (need && !can(vehicle, need)) throw new HttpError(403, `you do not have permission to ${NEEDS[need]} on ${vehicle.name}`);
    return { row, vehicle };
  }
  // The permissions in a request, never more than the person granting them holds.
  function grantable(v, list, fallback) {
    if (list == null) return permsOf(fallback).filter((p) => can(v, p)).join(',');
    if (!Array.isArray(list) || list.some((p) => !PERMS.includes(p))) throw bad(`permissions must be a list of: ${PERMS.join(', ')}`);
    const over = list.find((p) => !can(v, p));
    if (over) throw new HttpError(403, `you cannot give out "${over}" because you do not have it yourself`);
    return PERMS.filter((p) => list.includes(p)).join(',');
  }

  const extras = createExtras({
    q, tx, config, vehicleFor, vehicleOfRow, settingsOf,
    obd: () => obd,
    vehiclesFor: (user) => vehiclesFor(user),
    // Uploaded files sit next to the database.
    filesDir: config.filesDir || (dbPath === ':memory:' ? fs.mkdtempSync(path.join(os.tmpdir(), 'garageboy-files-')) : path.join(path.dirname(dbPath), 'files')),
  });

  // Optional, both off without ANTHROPIC_API_KEY: a receipt fills the LOG SERVICE form; trouble codes are explained.
  const claude = createClaude(config.claude || null);
  const receipt = createReceipt({ q, claude, vehicleFor });
  const codes = createCodes({ q, claude, vehicleFor });
  const manual = createManual({ q, claude, vehicleFor }); // the owner's manual's schedule, read into items to review

  const more = createMore({
    q, tx, config, vehicleFor, can,
    vehiclesFor: (user) => vehiclesFor(user),
    insertLog: (...a) => insertLog(...a),
    insertFuel: (...a) => extras.insertFuel(...a),
  });

  const obd = createObd({
    q, tx, vehicleFor, vehicleOfRow,
    onNews: (vehicleId) => { extras.pushObd(vehicleId).catch((e) => console.error('OBD alert failed:', e.message)); },
  });

  const directory = createDirectory({ q, tx, config, avatarOf, dropCalendar: more.dropCalendar });

  // ---- state ----------------------------------------------------------------

  function vehicleState(v, today) {
    const readings = q('SELECT id, date, miles, log_id, fuel_id, source FROM odometer_readings WHERE vehicle_id = ? ORDER BY date DESC, miles DESC').all(v.id);
    const logs = q(`SELECT l.id, l.date, l.odometer, l.title, l.cost_cents, l.shop, l.notes, u.name AS by, l.user_id AS by_id
                    FROM service_logs l LEFT JOIN users u ON u.id = l.user_id
                    WHERE l.vehicle_id = ? ORDER BY l.date DESC, l.odometer DESC, l.id DESC`).all(v.id);
    const links = q('SELECT i.log_id, i.schedule_item_id FROM service_log_items i JOIN service_logs l ON l.id = i.log_id WHERE l.vehicle_id = ?').all(v.id);
    const byLog = new Map();
    for (const l of links) {
      if (!byLog.has(l.log_id)) byLog.set(l.log_id, []);
      byLog.get(l.log_id).push(l.schedule_item_id);
    }
    for (const l of logs) l.item_ids = byLog.get(l.id) || [];

    const odometer = readings.reduce((m, r) => Math.max(m, r.miles), 0);
    const odometer_date = readings.length ? readings[0].date : null;

    const schedule = q('SELECT * FROM schedule_items WHERE vehicle_id = ? ORDER BY sort, id').all(v.id).map((item) => {
      // logs are newest first, so the first match is the latest service
      const log = logs.find((l) => l.item_ids.includes(item.id));
      let last = log ? { date: log.date, odometer: log.odometer, source: 'log' } : null;
      if (item.baseline_date && (!last || item.baseline_date > last.date)) {
        last = { date: item.baseline_date, odometer: item.baseline_odometer, source: 'baseline' };
      }
      return { ...item, last, ...due.itemStatus(item, last, odometer, today, v.unit) };
    });

    const members = q(`SELECT u.id, u.name, u.first_name AS first, u.email, u.avatar, m.role, m.perms FROM vehicle_members m JOIN users u ON u.id = m.user_id
                       WHERE m.vehicle_id = ? ORDER BY m.role = 'owner' DESC, u.name`).all(v.id)
      .map((m) => ({ ...m, avatar: avatarOf(m), perms: m.role === 'owner' ? PERMS : permsOf(m.perms) }));
    const invites = can(v, 'share') ? q('SELECT email, perms, dir_uid FROM vehicle_invites WHERE vehicle_id = ? ORDER BY email').all(v.id) : [];
    const extra = extras.vehicleExtra(v, logs, today);
    for (const s of schedule) s.parts = partsFor(s.name, extra.specs); // spec sheet rows this job calls for
    return {
      ...v,
      odometer,
      odometer_date,
      odometer_age_days: odometer_date ? due.daysBetween(odometer_date, today) : null,
      estimate: due.estimateOdometer(readings, today, v.unit),
      hp: due.health(schedule),
      schedule,
      logs,
      readings,
      members,
      perms: v.role === 'owner' ? PERMS : permsOf(v.perms), // what you may do here
      invites: invites.map((r) => r.email),
      invite_perms: Object.fromEntries(invites.map((r) => [r.email, permsOf(r.perms)])),
      invites_by_email: invites.filter((r) => !r.dir_uid).map((r) => r.email), // not tied to an account: whoever reports the address gets it
      ...extra,
      obd: obd.vehicleObd(v),
      recalls: undefined, recalls_done: undefined, // raw columns; see `recall`
    };
  }

  function vehiclesFor(user) {
    const today = due.today();
    return q('SELECT v.*, m.role, m.perms FROM vehicles v JOIN vehicle_members m ON m.vehicle_id = v.id AND m.user_id = ? ORDER BY v.id')
      .all(user.id).map((v) => vehicleState(v, today));
  }

  // XP is personal: you earn it for what you logged yourself.
  function xpOf(user) {
    const n = (sql) => q(sql).get(user.id).n;
    return n('SELECT COUNT(*) AS n FROM service_logs WHERE user_id = ?') * 40
      + n('SELECT COUNT(*) AS n FROM service_log_items i JOIN service_logs l ON l.id = i.log_id WHERE l.user_id = ?') * 15
      + n('SELECT COUNT(*) AS n FROM odometer_readings WHERE user_id = ? AND log_id IS NULL AND fuel_id IS NULL') * 5
      + n('SELECT COUNT(*) AS n FROM fuel_logs WHERE user_id = ?') * 10;
  }
  const spentOn = (owned) => DECOR.reduce((t, [id, , price]) => t + (owned.includes(id) ? price : 0), 0);

  function buildState(user) {
    const today = due.today();
    const vehicles = vehiclesFor(user);
    const xp = xpOf(user);
    const decor = settingsOf(user).decor;
    const level = due.levelFor(xp);
    return {
      today, vehicles, xp, level, level_xp: due.xpForLevel(level), next_level_xp: due.xpForLevel(level + 1),
      // call_me: what Gus says. Your own choice wins, then the provider's nickname, then your first name.
      me: { id: user.id, name: user.name, email: user.email, first: user.first_name || '', nickname: user.nickname || '', call_me: settingsOf(user).call_me || user.nickname || user.first_name || '', avatar: avatarOf(user), admin: !!user.admin },
      auth: { mode: oidc ? 'oidc' : 'none' },
      settings: settingsOf(user),
      instance: instance(),
      trophies: extras.achievements(user, vehicles),
      shop: { points: xp - spentOn(decor.owned), items: DECOR.map(([id, name, price]) => ({ id, name, price, owned: decor.owned.includes(id), on: decor.on.includes(id) })) },
      obd: obd.userObd(user),
      features: { receipt: receipt.enabled, codes: codes.enabled, manual: manual.enabled, reminders: extras.ntfyOn, api_token: extras.hasToken(user), calendar: more.hasCalendar(user), directory: directory.enabled },
      types: Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, { label: t.label, unit: t.unit, units: t.units, dlc: t.dlc }])),
    };
  }

  // ---- field parsing --------------------------------------------------------

  function vehicleFields(b) {
    const color = str(b.color, 'color') || 'red';
    if (!COLORS.includes(color)) throw bad('unknown color');
    return {
      name: str(b.name, 'name', { max: 24, required: true }),
      year: num(b.year, 'year', { min: 1900, max: 2100 }),
      make: str(b.make, 'make', { max: 40 }),
      model: str(b.model, 'model', { max: 40 }),
      trim: str(b.trim, 'trim', { max: 40 }),
      vin: str(b.vin, 'VIN / hull ID', { max: 17 }).toUpperCase(),
      plate: str(b.plate, 'plate', { max: 12 }).toUpperCase(),
      color,
      style: typeof b.style === 'string' ? b.style : '', // checked against the vehicle's type when saved
    };
  }

  // Type and meter unit are fixed when the vehicle is created.
  function kindFields(b) {
    const type = str(b.type, 'type') || 'car';
    if (!TYPES[type]) throw bad('unknown vehicle type');
    const unit = str(b.unit, 'meter') || (TYPES[type].units.includes(instance().unit) ? instance().unit : TYPES[type].unit);
    if (!TYPES[type].units.includes(unit)) throw bad(`a ${TYPES[type].label.toLowerCase()} cannot be tracked that way`);
    return { type, unit };
  }

  function scheduleFields(b, unit) {
    return {
      name: str(b.name, 'name', { max: 40, required: true }),
      interval_miles: num(b.interval_miles, 'interval', { min: unit === 'hr' ? 0.1 : 1, max: 1000000, decimals: meterDecimals(unit) }),
      interval_months: num(b.interval_months, 'months interval', { min: 1, max: 600 }),
      notes: str(b.notes, 'notes', { max: 500 }),
    };
  }

  function logFields(vehicle, b) {
    const itemIds = Array.isArray(b.item_ids) ? [...new Set(b.item_ids.map((x) => num(x, 'item', { min: 1, required: true })))] : [];
    const names = [];
    for (const id of itemIds) {
      const it = q('SELECT name FROM schedule_items WHERE id = ? AND vehicle_id = ?').get(id, vehicle.id);
      if (!it) throw bad('schedule item does not belong to this vehicle');
      names.push(it.name);
    }
    const title = str(b.title, 'title', { max: 120 }) || names.join(' + ');
    if (!title) throw bad('pick at least one service or type what was done');
    const date = dateStr(b.date, 'date', due.today());
    if (date > due.addDays(due.today(), 1)) throw bad('date is in the future');
    return {
      date,
      odometer: num(b.odometer, vehicle.unit === 'hr' ? 'hours' : 'odometer', { required: true, decimals: meterDecimals(vehicle.unit) }),
      title,
      cost_cents: cents(b.cost),
      shop: str(b.shop, 'shop', { max: 60 }),
      notes: str(b.notes, 'notes', { max: 2000 }),
      itemIds,
    };
  }

  // ---- writes ---------------------------------------------------------------

  function insertLog(vehicleId, f, userId) {
    const { lastInsertRowid: id } = q('INSERT INTO service_logs (vehicle_id, date, odometer, title, cost_cents, shop, notes, user_id) VALUES (?,?,?,?,?,?,?,?)')
      .run(vehicleId, f.date, f.odometer, f.title, f.cost_cents, f.shop, f.notes, userId);
    for (const itemId of f.itemIds) q('INSERT INTO service_log_items (log_id, schedule_item_id) VALUES (?,?)').run(id, itemId);
    q('INSERT INTO odometer_readings (vehicle_id, date, miles, log_id, user_id) VALUES (?,?,?,?,?)').run(vehicleId, f.date, f.odometer, id, userId);
    return Number(id);
  }

  function insertVehicle(f, kind, userId) {
    const { lastInsertRowid } = q('INSERT INTO vehicles (name, year, make, model, trim, vin, plate, color, style, type, unit, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(f.name, f.year, f.make, f.model, f.trim, f.vin, f.plate, f.color, styleFor(kind.type, f.style), kind.type, kind.unit, due.today());
    const id = Number(lastInsertRowid);
    q("INSERT INTO vehicle_members (vehicle_id, user_id, role) VALUES (?, ?, 'owner')").run(id, userId);
    return id;
  }

  function insertTemplate(vehicleId, kind) {
    const itemIds = {};
    scheduleFor(kind.type, kind.unit).forEach((s, i) => {
      const r = q('INSERT INTO schedule_items (vehicle_id, name, interval_miles, interval_months, notes, sort) VALUES (?,?,?,?,?,?)')
        .run(vehicleId, s.name, s.interval, s.interval_months, s.notes, i);
      itemIds[s.key] = Number(r.lastInsertRowid);
    });
    return itemIds;
  }

  const csvCell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from treating notes as formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  // ---- routes: handler(match, body, user) -----------------------------------

  const routes = [
    ['GET', /^\/api\/state$/, (m, b, user) => buildState(user)],

    // Your sprite: one whole number per part.
    ['PUT', /^\/api\/me\/avatar$/, (m, b, user) => {
      const a = {};
      for (const [k, n] of Object.entries(AVATAR)) a[k] = num(b[k], k.replace('_', ' '), { max: n - 1, required: true });
      q('UPDATE users SET avatar = ? WHERE id = ?').run(JSON.stringify(a), user.id);
      return { avatar: a };
    }],
    ['PUT', /^\/api\/me\/settings$/, (m, b, user) => {
      const s = settingsOf(user);
      for (const k of Object.keys(s.dlc)) {
        if (b.dlc?.[k] === true && !instance().packs[k]) throw bad('that DLC pack is switched off on this server');
        if (typeof b.dlc?.[k] === 'boolean') s.dlc[k] = b.dlc[k];
      }
      if (b.call_me != null) s.call_me = str(b.call_me, 'name', { max: 24 });
      if (b.mechanic != null) {
        if (!MECHANICS.includes(b.mechanic)) throw bad('mechanic is gus, rosie or abayomi');
        s.mechanic = b.mechanic;
      }
      if (b.decor_buy != null) {
        const item = DECOR.find((d) => d[0] === b.decor_buy);
        if (!item) throw bad('the shop does not stock that');
        if (s.decor.owned.includes(item[0])) throw bad('you already own that');
        if (xpOf(user) - spentOn(s.decor.owned) < item[2]) throw bad('not enough points yet: log some work first');
        s.decor.owned.push(item[0]); s.decor.on.push(item[0]);
      }
      if (b.decor_on != null) {
        if (!Array.isArray(b.decor_on)) throw bad('decor is a list');
        s.decor.on = s.decor.owned.filter((id) => b.decor_on.includes(id));
      }
      if (b.console != null) {
        if (!CONSOLES.includes(b.console)) throw bad('console is color, advance or classic');
        s.console = b.console;
      }
      if (b.notify && typeof b.notify === 'object') {
        if (b.notify.topic != null) {
          const topic = str(b.notify.topic, 'topic', { max: 64 });
          if (topic && !/^[A-Za-z0-9_-]+$/.test(topic)) throw bad('a topic is letters, digits, dashes and underscores');
          const prefix = config.ntfy?.topicPrefix;
          if (topic && prefix && !topic.startsWith(prefix)) throw bad(`on this server a topic has to start with "${prefix}"`);
          s.notify.topic = topic;
        }
        if (typeof b.notify.enabled === 'boolean') s.notify.enabled = b.notify.enabled;
        s.notify.enabled = s.notify.enabled && !!s.notify.topic;
      }
      q('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(s), user.id);
      return s;
    }],

    ['POST', /^\/api\/vehicles$/, (m, b, user) => tx(() => {
      const f = vehicleFields(b), kind = kindFields(b);
      const pack = TYPES[kind.type].dlc;
      if (pack && !settingsOf(user).dlc[pack]) throw bad('turn that DLC pack on under OPTIONS first');
      const odo = num(b.odometer, kind.unit === 'hr' ? 'hours' : 'odometer', { decimals: meterDecimals(kind.unit) });
      const id = insertVehicle(f, kind, user.id);
      if (odo != null) q('INSERT INTO odometer_readings (vehicle_id, date, miles, user_id) VALUES (?,?,?,?)').run(id, due.today(), odo, user.id);
      if (b.template !== 'none') insertTemplate(id, kind);
      obd.adopt(user);
      return { id };
    })],
    ['PUT', /^\/api\/vehicles\/(\d+)$/, (m, b, user) => {
      vehicleFor(user, m[1], 'edit');
      const f = vehicleFields(b);
      q('UPDATE vehicles SET name=?, year=?, make=?, model=?, trim=?, vin=?, plate=?, color=?, style=? WHERE id=?')
        .run(f.name, f.year, f.make, f.model, f.trim, f.vin, f.plate, f.color, styleFor(vehicleFor(user, m[1]).type, f.style), m[1]);
      tx(() => obd.adopt(user)); // a dongle may already be waiting for this VIN
      return { ok: true };
    }],
    ['DELETE', /^\/api\/vehicles\/(\d+)$/, (m, b, user) => {
      vehicleFor(user, m[1], true);
      const files = extras.attachmentIds('vehicle_id', m[1]);
      q('DELETE FROM vehicles WHERE id = ?').run(m[1]);
      extras.removeFiles(files);
      return { ok: true };
    }],

    ['POST', /^\/api\/demo$/, (m, b, user) => tx(() => {
      const today = due.today();
      const demo = demoVehicle();
      const id = insertVehicle(vehicleFields(demo.vehicle), demo.vehicle, user.id);
      const itemIds = insertTemplate(id, demo.vehicle);
      const names = Object.fromEntries(scheduleFor('car', 'mi').map((s) => [s.key, s.name]));
      for (const r of demo.readings) {
        q('INSERT INTO odometer_readings (vehicle_id, date, miles, user_id) VALUES (?,?,?,?)').run(id, due.addDays(today, -r.daysAgo), r.miles, user.id);
      }
      for (const l of demo.logs) {
        insertLog(id, {
          date: due.addDays(today, -l.daysAgo), odometer: l.odometer,
          title: l.title || l.items.map((k) => names[k]).join(' + '), cost_cents: l.cost * 100,
          shop: l.shop, notes: l.notes || '', itemIds: l.items.map((k) => itemIds[k]),
        }, user.id);
      }
      return { id };
    })],

    // ---- sharing ----
    ['POST', /^\/api\/vehicles\/(\d+)\/share$/, (m, b, user) => tx(() => {
      if (!oidc) throw bad('sharing needs sign-in (SSO) to be turned on');
      const v = vehicleFor(user, m[1], 'share');
      const perms = grantable(v, b.perms, instance().share_perms.join(','));
      // With the directory connected, people are picked from it (uid) and an address cannot be typed: an invite
      // then belongs to one account, not to whoever reports an address. Without it, a typed address is the only way.
      if (directory.enabled && b.uid == null) throw bad('pick the person from the list; with the directory connected, sharing is not done by email address');
      const picked = b.uid != null ? directory.resolve(b.uid) : null;
      const email = picked ? picked.email : str(b.email, 'email', { max: 200, required: true }).toLowerCase();
      if (!picked && !/^[^\s@]+@[^\s@]+$/.test(email)) throw bad('that does not look like an email address');
      const other = picked?.userId ? { id: picked.userId } : q('SELECT id FROM users WHERE email = ?').get(email);
      if (other) {
        q("INSERT OR IGNORE INTO vehicle_members (vehicle_id, user_id, role, perms) VALUES (?, ?, 'member', ?)").run(m[1], other.id, perms);
        return { status: 'added' };
      }
      q('INSERT OR IGNORE INTO vehicle_invites (vehicle_id, email, perms) VALUES (?, ?, ?)').run(m[1], email, perms);
      if (picked?.uid) q('UPDATE vehicle_invites SET dir_uid = ? WHERE vehicle_id = ? AND email = ?').run(picked.uid, m[1], email);
      return { status: 'invited' }; // joins automatically the first time they sign in
    })],
    // Change what a member, or someone still invited, may do.
    ['PUT', /^\/api\/vehicles\/(\d+)\/perms$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'share');
      const perms = grantable(v, Array.isArray(b.perms) ? b.perms : [], '');
      if (b.email != null) {
        const email = str(b.email, 'email').toLowerCase();
        const inv = q('SELECT perms FROM vehicle_invites WHERE vehicle_id = ? AND email = ?').get(m[1], email);
        if (!inv) throw new HttpError(404, 'no such invite');
        // The same rule as for a member: what you could not have given, you cannot take away.
        const gone = permsOf(inv.perms).find((p) => !permsOf(perms).includes(p) && !can(v, p));
        if (gone) throw new HttpError(403, `you cannot take away "${gone}" because you do not have it yourself`);
        q('UPDATE vehicle_invites SET perms = ? WHERE vehicle_id = ? AND email = ?').run(perms, m[1], email);
        return { perms: permsOf(perms) };
      }
      const target = num(b.user_id, 'user', { required: true });
      if (target === user.id) throw bad('you cannot change your own permissions');
      const row = q('SELECT role, perms FROM vehicle_members WHERE vehicle_id = ? AND user_id = ?').get(m[1], target);
      if (!row) throw new HttpError(404, 'they are not on this vehicle');
      if (row.role === 'owner') throw new HttpError(403, 'the owner always has every permission');
      // Someone who is not the owner cannot take away what they could not have given.
      const lost = permsOf(row.perms).find((p) => !permsOf(perms).includes(p) && !can(v, p));
      if (lost) throw new HttpError(403, `you cannot take away "${lost}" because you do not have it yourself`);
      q('UPDATE vehicle_members SET perms = ? WHERE vehicle_id = ? AND user_id = ?').run(perms, m[1], target);
      return { perms: permsOf(perms) };
    })],
    // The owner, or anyone who may manage sharing, removes a member or a pending invite; a member can remove themselves (leave).
    ['POST', /^\/api\/vehicles\/(\d+)\/unshare$/, (m, b, user) => {
      const v = vehicleFor(user, m[1]);
      if (b.email != null) {
        if (!can(v, 'share')) throw new HttpError(403, `you do not have permission to ${NEEDS.share} on ${v.name}`);
        const email = str(b.email, 'email').toLowerCase();
        const inv = q('SELECT perms FROM vehicle_invites WHERE vehicle_id = ? AND email = ?').get(m[1], email);
        if (inv && permsOf(inv.perms).some((p) => !can(v, p))) throw new HttpError(403, 'you cannot remove an invite that has permissions you do not');
        q('DELETE FROM vehicle_invites WHERE vehicle_id = ? AND email = ?').run(m[1], email);
        return { ok: true };
      }
      const target = num(b.user_id, 'user', { required: true });
      if (!can(v, 'share') && target !== user.id) throw new HttpError(403, `you do not have permission to ${NEEDS.share} on ${v.name}`);
      if (target !== user.id && v.role !== 'owner') {
        // Someone who manages sharing cannot remove a person who holds more than they do.
        const them = q('SELECT perms FROM vehicle_members WHERE vehicle_id = ? AND user_id = ?').get(m[1], target);
        if (them && permsOf(them.perms).some((p) => !can(v, p))) throw new HttpError(403, 'you cannot remove someone who has permissions you do not');
      }
      q("DELETE FROM vehicle_members WHERE vehicle_id = ? AND user_id = ? AND role != 'owner'").run(m[1], target);
      return { ok: true };
    }],

    // ---- meter readings ----
    ['POST', /^\/api\/vehicles\/(\d+)\/odometer$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], 'meter');
      const miles = num(b.miles, v.unit === 'hr' ? 'hours' : 'odometer', { required: true, decimals: meterDecimals(v.unit) });
      const date = dateStr(b.date, 'date', due.today());
      if (date > due.addDays(due.today(), 1)) throw bad('date is in the future');
      q('INSERT INTO odometer_readings (vehicle_id, date, miles, user_id) VALUES (?,?,?,?)').run(m[1], date, miles, user.id);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/readings\/(\d+)$/, (m, b, user) => {
      const { row } = vehicleOfRow(user, 'odometer_readings', m[1], 'reading', 'meter');
      if (row.log_id) throw bad('this reading belongs to a service record; edit or delete that record instead');
      q('DELETE FROM odometer_readings WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    // ---- schedule ----
    ['POST', /^\/api\/vehicles\/(\d+)\/schedule$/, (m, b, user) => {
      const v = vehicleFor(user, m[1], 'schedule');
      const f = scheduleFields(b, v.unit);
      const sort = q('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM schedule_items WHERE vehicle_id = ?').get(m[1]).n;
      const r = q('INSERT INTO schedule_items (vehicle_id, name, interval_miles, interval_months, notes, sort) VALUES (?,?,?,?,?,?)')
        .run(m[1], f.name, f.interval_miles, f.interval_months, f.notes, sort);
      return { id: Number(r.lastInsertRowid) };
    }],
    ['PUT', /^\/api\/schedule\/(\d+)$/, (m, b, user) => {
      const { vehicle } = vehicleOfRow(user, 'schedule_items', m[1], 'schedule item', 'schedule');
      const f = scheduleFields(b, vehicle.unit);
      q('UPDATE schedule_items SET name=?, interval_miles=?, interval_months=?, notes=? WHERE id=?')
        .run(f.name, f.interval_miles, f.interval_months, f.notes, m[1]);
      return { ok: true };
    }],
    // "No clue when this was last done": start counting from today's date and meter reading.
    ['POST', /^\/api\/schedule\/(\d+)\/baseline$/, (m, b, user) => {
      const { vehicle } = vehicleOfRow(user, 'schedule_items', m[1], 'schedule item', 'schedule');
      const odo = q('SELECT COALESCE(MAX(miles), 0) AS n FROM odometer_readings WHERE vehicle_id = ?').get(vehicle.id).n;
      q('UPDATE schedule_items SET baseline_date = ?, baseline_odometer = ? WHERE id = ?').run(due.today(), odo, m[1]);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/schedule\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'schedule_items', m[1], 'schedule item', 'schedule');
      q('DELETE FROM schedule_items WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    // ---- service records ----
    ['POST', /^\/api\/vehicles\/(\d+)\/logs$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'log');
      return { id: insertLog(v.id, logFields(v, b), user.id) };
    })],
    ['PUT', /^\/api\/logs\/(\d+)$/, (m, b, user) => tx(() => {
      const { vehicle } = vehicleOfRow(user, 'service_logs', m[1], 'record', 'log');
      const f = logFields(vehicle, b);
      q('UPDATE service_logs SET date=?, odometer=?, title=?, cost_cents=?, shop=?, notes=? WHERE id=?')
        .run(f.date, f.odometer, f.title, f.cost_cents, f.shop, f.notes, m[1]);
      q('DELETE FROM service_log_items WHERE log_id = ?').run(m[1]);
      for (const itemId of f.itemIds) q('INSERT INTO service_log_items (log_id, schedule_item_id) VALUES (?,?)').run(m[1], itemId);
      q('UPDATE odometer_readings SET date = ?, miles = ? WHERE log_id = ?').run(f.date, f.odometer, m[1]);
      return { ok: true };
    })],
    ['DELETE', /^\/api\/logs\/(\d+)$/, (m, b, user) => {
      vehicleOfRow(user, 'service_logs', m[1], 'record', 'log');
      const files = extras.attachmentIds('log_id', m[1]);
      q('DELETE FROM service_logs WHERE id = ?').run(m[1]);
      extras.removeFiles(files);
      return { ok: true };
    }],

    ['GET', /^\/api\/vehicles\/(\d+)\/logs\.csv$/, (m, b, user) => {
      const v = vehicleFor(user, m[1]);
      const rows = q(`SELECT l.date, l.odometer, l.title, l.cost_cents, l.shop, l.notes, u.name AS by FROM service_logs l
                      LEFT JOIN users u ON u.id = l.user_id WHERE l.vehicle_id = ? ORDER BY l.date, l.odometer`).all(m[1]);
      const lines = [`date,${v.unit === 'hr' ? 'hours' : 'odometer'},service,cost,shop,notes,logged_by`];
      for (const r of rows) lines.push([r.date, r.odometer, r.title, (r.cost_cents / 100).toFixed(2), r.shop, r.notes, r.by].map(csvCell).join(','));
      const file = `${v.name.replace(/[^\w-]+/g, '_') || 'vehicle'}-service-history.csv`;
      return { raw: lines.join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8', filename: file };
    }],

    // ---- backup: every vehicle you can see, as one JSON file ----
    ['GET', /^\/api\/export$/, (m, b, user) => {
      const today = due.today();
      const vehicles = buildState(user).vehicles.map((v) => ({
        name: v.name, year: v.year, make: v.make, model: v.model, trim: v.trim, vin: v.vin, plate: v.plate,
        color: v.color, type: v.type, unit: v.unit,
        schedule: v.schedule.map((s) => ({
          id: s.id, name: s.name, interval_miles: s.interval_miles, interval_months: s.interval_months, notes: s.notes,
          baseline_date: s.baseline_date, baseline_odometer: s.baseline_odometer,
        })),
        logs: v.logs.map((l) => ({ date: l.date, odometer: l.odometer, title: l.title, cost_cents: l.cost_cents, shop: l.shop, notes: l.notes, item_ids: l.item_ids })),
        readings: v.readings.filter((r) => !r.log_id && !r.fuel_id).map((r) => ({ date: r.date, miles: r.miles, ...(r.source ? { source: r.source } : {}) })),
        ...extras.exportExtra(v),
      }));
      const data = { app: 'garageboy', version: 2, exported_at: new Date().toISOString(), vehicles };
      return { raw: JSON.stringify(data, null, 2), type: 'application/json; charset=utf-8', filename: `garageboy-backup-${today}.json` };
    }],
    // Restore adds the vehicles in the file as new vehicles owned by you. Nothing existing is touched.
    ['POST', /^\/api\/import$/, (m, b, user) => tx(() => {
      if (!b || b.app !== 'garageboy' || b.version !== 2 || !Array.isArray(b.vehicles)) throw bad('that is not a GarageBoy backup file');
      const list = (x) => (Array.isArray(x) ? x : []);
      for (const bv of b.vehicles) {
        if (!bv || typeof bv !== 'object') throw bad('bad vehicle in backup');
        const kind = kindFields(bv), dec = meterDecimals(kind.unit);
        const vid = insertVehicle(vehicleFields(bv), kind, user.id);
        const idMap = new Map();
        list(bv.schedule).forEach((s, i) => {
          const f = scheduleFields(s || {}, kind.unit);
          const r = q('INSERT INTO schedule_items (vehicle_id, name, interval_miles, interval_months, notes, baseline_date, baseline_odometer, sort) VALUES (?,?,?,?,?,?,?,?)')
            .run(vid, f.name, f.interval_miles, f.interval_months, f.notes,
              s.baseline_date ? dateStr(s.baseline_date, 'baseline date') : null, num(s.baseline_odometer, 'baseline', { decimals: dec }), i);
          idMap.set(s.id, Number(r.lastInsertRowid));
        });
        for (const l of list(bv.logs)) {
          if (!l || typeof l !== 'object') throw bad('bad record in backup');
          insertLog(vid, {
            date: dateStr(l.date, 'date'), odometer: num(l.odometer, 'odometer', { required: true, decimals: dec }),
            title: str(l.title, 'title', { max: 120, required: true }), cost_cents: num(l.cost_cents, 'cost', { max: 1e9 }) || 0,
            shop: str(l.shop, 'shop', { max: 60 }), notes: str(l.notes, 'notes', { max: 2000 }),
            itemIds: [...new Set(list(l.item_ids).map((id) => idMap.get(id)).filter(Boolean))],
          }, user.id);
        }
        for (const r of list(bv.readings)) {
          const auto = r?.source === 'obd'; // from a dongle, so nobody's XP
          q('INSERT INTO odometer_readings (vehicle_id, date, miles, user_id, source) VALUES (?,?,?,?,?)')
            .run(vid, dateStr(r?.date, 'date'), num(r?.miles, 'reading', { required: true, decimals: dec }), auto ? null : user.id, auto ? 'obd' : '');
        }
        extras.importExtra({ id: vid, unit: kind.unit }, bv, user.id);
      }
      return { ok: true, vehicles: b.vehicles.length };
    })],
    // ---- admin: look at everyone's garage, change nothing ----
    ['GET', /^\/api\/admin\/garages$/, (m, b, user) => {
      adminOnly(user);
      const today = due.today();
      const people = q("SELECT u.*, d.active AS d_active, d.in_group AS d_in FROM users u LEFT JOIN directory_users d ON d.uid = u.dir_uid AND u.dir_uid != '' WHERE u.sub != 'local' ORDER BY u.name COLLATE NOCASE, u.id").all().map((u) => ({
        locked: u.d_active === 0 || u.d_in === 0, // authentik says they can no longer sign in
        has_token: extras.hasToken(u),
        id: u.id, name: u.name, email: u.email, avatar: avatarOf(u), admin: !!u.admin, signed_in: !!q('SELECT 1 FROM sessions WHERE user_id = ? AND expires_at > ?').get(u.id, Math.floor(Date.now() / 1000)),
        vehicles: q("SELECT v.* FROM vehicles v JOIN vehicle_members m ON m.vehicle_id = v.id AND m.user_id = ? AND m.role = 'owner' ORDER BY v.id").all(u.id).map((row) => {
          const v = vehicleState({ ...row, role: 'admin', perms: '' }, today);
          return {
            id: v.id, name: v.name, year: v.year, make: v.make, model: v.model, trim: v.trim, type: v.type, style: v.style, color: v.color, unit: v.unit,
            odometer: v.odometer, hp: v.hp, overdue: v.schedule.filter((s) => s.status === 'overdue').length, soon: v.schedule.filter((s) => s.status === 'soon').length,
            last_log: v.logs[0]?.date || null, shared_with: v.members.filter((x) => x.role !== 'owner').map((x) => x.name),
          };
        }),
      }));
      return { people };
    }],
    ['GET', /^\/api\/admin\/vehicles\/(\d+)$/, (m, b, user) => {
      adminOnly(user);
      const row = q('SELECT * FROM vehicles WHERE id = ?').get(m[1]);
      if (!row) throw new HttpError(404, 'vehicle not found');
      if (!config.quiet) console.log(`admin view: ${user.email || user.name} opened vehicle ${row.id} (${row.name})`);
      return { vehicle: vehicleState({ ...row, role: 'admin', perms: user.adminEdit ? ADMIN_EDIT_PERMS : '' }, due.today()) };
    }],
    // Hand a vehicle to someone else, for when its owner has gone. The old owner stays on it as a member.
    ['POST', /^\/api\/admin\/vehicles\/(\d+)\/owner$/, (m, b, user) => tx(() => {
      adminOnly(user);
      const v = q('SELECT * FROM vehicles WHERE id = ?').get(m[1]);
      if (!v) throw new HttpError(404, 'vehicle not found');
      const to = q("SELECT * FROM users WHERE id = ? AND sub != 'local'").get(num(b.user_id, 'user', { required: true }));
      if (!to) throw new HttpError(404, 'no such person');
      const old = q("SELECT u.* FROM vehicle_members m JOIN users u ON u.id = m.user_id WHERE m.vehicle_id = ? AND m.role = 'owner'").get(v.id);
      if (old?.id === to.id) throw bad('they already own it');
      q("UPDATE vehicle_members SET role = 'member', perms = ? WHERE vehicle_id = ? AND role = 'owner'").run(DEFAULT_PERMS, v.id);
      q("INSERT INTO vehicle_members (vehicle_id, user_id, role) VALUES (?, ?, 'owner') ON CONFLICT (vehicle_id, user_id) DO UPDATE SET role = 'owner'").run(v.id, to.id);
      adminLog(user, `gave vehicle ${v.id} (${v.name}) to ${to.email || to.name}, from ${old ? old.email || old.name : 'nobody'}`);
      return { ok: true };
    })],
    ['DELETE', /^\/api\/admin\/vehicles\/(\d+)$/, (m, b, user) => {
      adminOnly(user);
      const v = q('SELECT * FROM vehicles WHERE id = ?').get(m[1]);
      if (!v) throw new HttpError(404, 'vehicle not found');
      const files = extras.attachmentIds('vehicle_id', v.id);
      q('DELETE FROM vehicles WHERE id = ?').run(v.id);
      extras.removeFiles(files);
      adminLog(user, `deleted vehicle ${v.id} (${v.name})`);
      return { ok: true };
    }],
    // Sign someone out everywhere and cancel their API token.
    ['POST', /^\/api\/admin\/users\/(\d+)\/revoke$/, (m, b, user) => {
      adminOnly(user);
      const u = q("SELECT * FROM users WHERE id = ? AND sub != 'local'").get(m[1]);
      if (!u) throw new HttpError(404, 'no such person');
      const sessions = q('DELETE FROM sessions WHERE user_id = ?').run(u.id).changes;
      const tokens = q('DELETE FROM api_tokens WHERE user_id = ?').run(u.id).changes;
      adminLog(user, `signed out ${u.email || u.name} (${sessions} sessions, ${tokens} API tokens)`);
      return { sessions: Number(sessions), tokens: Number(tokens) };
    }],
    // Remove a person. Their vehicles must be given away or deleted first, so nothing is lost by accident.
    ['DELETE', /^\/api\/admin\/users\/(\d+)$/, (m, b, user) => {
      adminOnly(user);
      const u = q("SELECT * FROM users WHERE id = ? AND sub != 'local'").get(m[1]);
      if (!u) throw new HttpError(404, 'no such person');
      if (u.id === user.id) throw bad('you cannot delete yourself');
      const owned = q("SELECT COUNT(*) AS n FROM vehicle_members WHERE user_id = ? AND role = 'owner'").get(u.id).n;
      if (owned) throw bad(`give away or delete their ${owned === 1 ? 'vehicle' : owned + ' vehicles'} first`);
      more.dropCalendar(u.id);
      q('DELETE FROM users WHERE id = ?').run(u.id);
      adminLog(user, `deleted ${u.email || u.name}`);
      return { ok: true };
    }],
    ['GET', /^\/api\/admin\/system$/, (m, b, user) => {
      adminOnly(user);
      const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
      const backups = backupDir && fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((f) => f.endsWith('.db')).map((f) => ({ name: f, at: fs.statSync(path.join(backupDir, f)).mtime.toISOString(), size: size(path.join(backupDir, f)) })).sort((a, z) => (a.at < z.at ? 1 : -1)) : [];
      const meta = (k) => q('SELECT value FROM meta WHERE key = ?').get(k)?.value || null;
      const count = (sql) => q(sql).get().n;
      return {
        version: VERSION, schema: SCHEMA_VERSION, node: process.version, uptime_s: Math.round(process.uptime()),
        db_bytes: dbPath === ':memory:' ? 0 : size(dbPath), files_bytes: count('SELECT COALESCE(SUM(size), 0) AS n FROM attachments'),
        people: count("SELECT COUNT(*) AS n FROM users WHERE sub != 'local'"), vehicles: count('SELECT COUNT(*) AS n FROM vehicles'), records: count('SELECT COUNT(*) AS n FROM service_logs'),
        backups: { on: !!backupDir, keep: config.backupKeep ?? 14, count: backups.length, last: backups[0] || null },
        directory: { enabled: directory.enabled, synced_at: meta('directory_synced'), error: directory.enabled ? meta('directory_error') : null },
        reminders: extras.ntfyOn, admin_group: config.oidc?.adminGroup || null, allowed_group: config.oidc?.allowedGroup || null,
        instance: instance(),
        log: q('SELECT at, who, action FROM admin_log ORDER BY id DESC LIMIT 50').all(),
      };
    }],
    ['POST', /^\/api\/admin\/backup$/, (m, b, user) => {
      adminOnly(user);
      if (!backupDir) throw bad('this database is in memory, so there is nothing to back up to');
      const file = snapshot(due.today());
      adminLog(user, `took a backup: ${path.basename(file)}`);
      return { file: path.basename(file) };
    }],
    ['POST', /^\/api\/admin\/sync$/, async (m, b, user) => {
      adminOnly(user);
      if (!directory.enabled) throw bad('the authentik directory is not set up (AUTHENTIK_TOKEN)');
      let r;
      try { r = await directory.sync(); } catch (e) { throw new HttpError(502, e.message); }
      adminLog(user, 'ran a directory sync');
      return r || { ok: true };
    }],
    // Defaults for everyone on this server.
    ['PUT', /^\/api\/admin\/settings$/, (m, b, user) => {
      adminOnly(user);
      const s = instance();
      if (b.unit != null) { if (!['mi', 'km'].includes(b.unit)) throw bad('unit must be mi or km'); s.unit = b.unit; }
      for (const k of Object.keys(s.packs)) if (typeof b.packs?.[k] === 'boolean') s.packs[k] = b.packs[k];
      if (b.share_perms != null) {
        if (!Array.isArray(b.share_perms) || b.share_perms.some((p) => !PERMS.includes(p))) throw bad(`permissions must be a list of: ${PERMS.join(', ')}`);
        s.share_perms = PERMS.filter((p) => b.share_perms.includes(p));
      }
      q("INSERT OR REPLACE INTO meta (key, value) VALUES ('instance', ?)").run(JSON.stringify(s));
      adminLog(user, `changed server defaults: ${JSON.stringify(s)}`);
      return s;
    }],
    ...extras.routes,
    ...more.routes,
    ...obd.routes,
    ...directory.routes,
    ...receipt.routes,
    ...codes.routes,
    ...manual.routes,
  ];

  // ---- http plumbing --------------------------------------------------------

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new HttpError(413, 'request too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        if (!size) return resolve({});
        try {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
          resolve(parsed);
        } catch {
          reject(bad('invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  function readRaw(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          reject(new HttpError(413, `that file is too big (max ${Math.round(limit / 1048576)} MB)`));
          req.resume(); // let the rest drain so the browser gets the answer
          req.removeAllListeners('data');
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  function sendJson(res, status, obj) {
    res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }
  const redirect = (res, to, cookies = []) => {
    res.writeHead(302, { Location: to, 'Set-Cookie': cookies, 'Cache-Control': 'no-store' });
    res.end();
  };

  // Where this site is reached from outside: BASE_URL if set, otherwise what the request says, checked strictly
  // because it ends up inside the page.
  function originOf(req) {
    if (config.baseUrl) return config.baseUrl.replace(/\/+$/, '');
    const host = String(req.headers.host || '');
    if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:]+\](:\d{1,5})?$/.test(host)) return '';
    const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  }
  function serveStatic(req, res, pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      rel = '/';
    }
    if (rel.includes('\0')) return sendJson(res, 404, { error: 'not found' });
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(PUBLIC_DIR, path.normalize(rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 404, { error: 'not found' });
    fs.readFile(file, (err, buf) => {
      if (err) return sendJson(res, 404, { error: 'not found' });
      // Link previews need full addresses for the card image, so the page is told where it lives.
      if (file === path.join(PUBLIC_DIR, 'index.html')) buf = Buffer.from(buf.toString('utf8').replaceAll('__ORIGIN__', originOf(req)));
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': file.includes(`${path.sep}fonts${path.sep}`) ? 'public, max-age=31536000, immutable' : /\.png$/.test(file) ? 'public, max-age=86400' : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  // JSON-only writes: a cross-site form post cannot set this header without a CORS preflight.
  const requireJson = (req) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'content-type must be application/json');
  };

  /** Ends the sessions a verified logout token is about. Returns how many. */
  function endSessions({ sub, sid }) {
    const mine = 'user_id IN (SELECT id FROM users WHERE sub = ?)';
    if (!sid) return q(`DELETE FROM sessions WHERE ${mine}`).run('oidc:' + sub).changes;
    // One session at the provider. Sessions from before its id was recorded cannot be told apart, so they end too.
    return q(`DELETE FROM sessions WHERE (sid = ? AND (? = '' OR ${mine})) OR (sid = '' AND ${mine})`).run(sid, sub, 'oidc:' + sub, 'oidc:' + sub).changes;
  }

  async function handleAuth(req, res, url) {
    if (!oidc) throw new HttpError(404, 'sign-in is not turned on');
    if (req.method === 'GET' && url.pathname === '/auth/login') {
      const { url: to, flow } = await oidc.begin();
      return redirect(res, to, [cookie('gb_flow', flow, 600)]);
    }
    if (req.method === 'GET' && url.pathname === '/auth/callback') {
      const state = url.searchParams.get('state') || '';
      const code = url.searchParams.get('code');
      // The state must come back to the same browser that started the login.
      const flow = parseCookies(req).gb_flow;
      if (!code || !state || !oidc.readFlow(flow, state)) {
        throw new HttpError(400, url.searchParams.get('error_description') || url.searchParams.get('error') || 'sign-in did not complete');
      }
      let claims;
      try {
        claims = await oidc.finish({ code, state, flow });
      } catch (e) {
        console.error('sign-in failed:', e.message);
        throw new HttpError(400, 'sign-in failed: ' + e.message);
      }
      // The token's groups claim usually lists direct groups only, so the directory is asked about nested ones.
      const group = config.oidc.allowedGroup, groups = claims[config.oidc.groupsClaim || 'groups'];
      const has = (name) => Array.isArray(groups) && groups.includes(name);
      const viaNested = directory.nested(String(claims.sub));
      if (group && !has(group) && !viaNested.allowed) {
        if (!config.quiet) console.log(`sign-in refused, not in group "${group}": ${claims.email || claims.sub}`);
        throw new HttpError(403, `your account is not in the "${group}" group`);
      }
      const user = userFromClaims(claims);
      // Admin status follows the admin group, and is looked at again at every sign-in.
      const admin = config.oidc.adminGroup && (has(config.oidc.adminGroup) || viaNested.admin) ? 1 : 0;
      if (admin !== user.admin) q('UPDATE users SET admin = ? WHERE id = ?').run(admin, user.id);
      directory.link(user);
      const token = crypto.randomBytes(32).toString('base64url');
      const now = Math.floor(Date.now() / 1000), life = (config.sessionDays || SESSION_DAYS) * 86400;
      q('DELETE FROM sessions WHERE expires_at <= ?').run(now);
      q('INSERT INTO sessions (id, user_id, expires_at, sid) VALUES (?,?,?,?)').run(sha256(token), user.id, now + life, typeof claims.sid === 'string' ? claims.sid : '');
      if (!config.quiet) console.log(`signed in: ${user.email || user.name} (user ${user.id})`);
      return redirect(res, '/', [cookie('gb_session', token, life), cookie('gb_flow', '', 0)]);
    }
    if (req.method === 'POST' && url.pathname === '/auth/logout') {
      requireJson(req);
      const token = parseCookies(req).gb_session;
      if (token) q('DELETE FROM sessions WHERE id = ?').run(sha256(token));
      res.setHeader('Set-Cookie', cookie('gb_session', '', 0));
      return sendJson(res, 200, { ok: true });
    }
    // The identity provider calls this, server to server, when a session there ends. The signed token is the authentication.
    if (req.method === 'POST' && url.pathname === '/auth/backchannel-logout') {
      let who;
      try {
        who = await oidc.verifyLogoutToken(new URLSearchParams((await readRaw(req, MAX_LOGOUT_BODY)).toString('utf8')).get('logout_token'));
      } catch (e) {
        if (!config.quiet) console.log('back-channel logout refused:', JSON.stringify(String(e.message).slice(0, 200))); // may quote the token
        return sendJson(res, 400, { error: 'invalid_request', error_description: 'the logout_token was not accepted' });
      }
      const n = endSessions(who);
      if (n && !config.quiet) console.log(`signed out by the identity provider: ${n} session${n === 1 ? '' : 's'}`);
      return sendJson(res, 200, {});
    }
    throw new HttpError(404, 'not found');
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000'); // BASE_URL is https, so the browser should never try plain http
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    const url = new URL(req.url, 'http://x');
    const { pathname } = url;
    const isAuth = pathname.startsWith('/auth/');
    try {
      if (pathname === '/healthz') { q('SELECT 1').get(); return sendJson(res, 200, { ok: true }); } // fails if the database does
      if (isAuth) return await handleAuth(req, res, url);
      if (!pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        // Calendar apps cannot sign in, so the feed's address carries its own key.
        const cal = /^\/calendar\/([\w-]+)\.ics$/.exec(pathname);
        if (cal) {
          const ics = more.calendar(cal[1]);
          if (!ics) throw new HttpError(404, 'not found');
          res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline; filename="garageboy.ics"' });
          return res.end(req.method === 'HEAD' ? undefined : ics);
        }
        return serveStatic(req, res, pathname);
      }
      // A dongle's token can post reports, and be told in the answer what its owner asks of it, and nothing else, and reports need one even when sign-in is off.
      const deviceToken = /^Bearer\s+(gbd_[\w-]+)$/.exec(req.headers.authorization || '');
      if (pathname === '/api/obd/report') {
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        const device = deviceToken && obd.deviceFor(deviceToken[1]);
        if (!device) throw new HttpError(401, 'unknown dongle token');
        requireJson(req);
        return sendJson(res, 200, obd.report(device, await readBody(req)));
      }
      if (deviceToken) throw new HttpError(403, 'dongle tokens can only post to /api/obd/report');
      // A read-only API token (for dashboards) is good for the summary and nothing else.
      const bearer = /^Bearer\s+(gb_[\w-]+)$/.exec(req.headers.authorization || '');
      if (bearer && !(req.method === 'GET' && pathname === '/api/summary')) throw new HttpError(403, 'API tokens can only read /api/summary');
      const user = bearer ? extras.userForToken(bearer[1]) : currentUser(req);
      if (!user) throw new HttpError(401, bearer ? 'unknown API token' : 'sign in first');
      for (const [method, re, handler, opts] of routes) {
        const m = req.method === method && re.exec(pathname);
        if (!m) continue;
        let body = {};
        if (opts?.rawBody) {
          // File upload. The custom header means a cross-site page cannot send this without a CORS preflight.
          if (!req.headers['x-filename']) throw bad('missing X-Filename header');
          body = await readRaw(req, opts.rawBody);
        } else if (method !== 'GET' && method !== 'DELETE') {
          requireJson(req);
          body = await readBody(req);
        }
        if (user.admin && req.headers['x-admin-edit'] === '1') user.adminEdit = true;
        // A reading, record or fill-up a browser kept while it had no signal carries its own id. If the answer to the
        // first attempt was lost, or two tabs send the same list, the second copy is recognised here and not saved.
        const entry = ENTRY_ROUTE.test(pathname) && method === 'POST' && /^[\w-]{8,64}$/.test(req.headers['x-entry-id'] || '') ? req.headers['x-entry-id'] : null;
        if (entry && q('SELECT 1 FROM seen_entries WHERE user_id = ? AND entry_id = ?').get(user.id, entry)) return sendJson(res, 200, { ok: true, duplicate: true });
        const out = await handler(m, body, user, req);
        if (entry) {
          q('INSERT OR IGNORE INTO seen_entries (user_id, entry_id, at) VALUES (?,?,?)').run(user.id, entry, new Date().toISOString());
          q('DELETE FROM seen_entries WHERE at < ?').run(new Date(Date.now() - 90 * 864e5).toISOString());
        }
        if (user.adminOn && user.adminEdit && method !== 'GET' && !pathname.startsWith('/api/admin/')) adminLog(user, `${editWords(method, pathname)} on ${user.adminOn.name} (vehicle ${user.adminOn.id}, edit mode)`);
        if (out && out.raw != null) {
          const safeName = out.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
          res.writeHead(200, {
            'Content-Type': out.type,
            'Content-Disposition': `${out.inline ? 'inline' : 'attachment'}; filename="${safeName}"`,
            'Cache-Control': out.inline ? 'private, max-age=3600' : 'no-store',
            ...(out.inline ? { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } : {}),
          });
          return res.end(out.raw);
        }
        return sendJson(res, 200, out);
      }
      throw new HttpError(404, 'not found');
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      // Anyone can reach the sign-in pages, so a provider that is down gets one line each time, not a stack trace.
      if (status === 500) console.error(isAuth ? `sign-in failed: ${e.message}` : e);
      const message = status === 500 ? 'internal error' : e.message;
      if (isAuth && req.method === 'GET') {
        // Browser navigation: show a plain page instead of JSON.
        res.writeHead(status === 500 ? 502 : status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(`GarageBoy could not sign you in.\n\n${status === 500 ? 'The identity provider could not be reached. Check the server log.' : message}\n\nGo back to ${config.baseUrl || '/'} and try again.\n`);
      }
      sendJson(res, status, { error: message });
    }
  });

  server.on('close', () => db.close());
  server.reminders = { tick: extras.tick, run: extras.runNotifications };
  server.backup = dailyBackup;
  server.directory = { enabled: directory.enabled, sync: directory.sync, tick: directory.tick };
  return server;
}

function configFromEnv(env = process.env) {
  const config = { baseUrl: (env.BASE_URL || '').replace(/\/+$/, '') };
  if (env.OIDC_ISSUER) {
    for (const k of ['OIDC_CLIENT_ID', 'OIDC_CLIENT_SECRET', 'BASE_URL']) {
      if (!env[k]) throw new Error(`OIDC_ISSUER is set, so ${k} is required too`);
    }
    config.oidc = {
      issuer: env.OIDC_ISSUER, clientId: env.OIDC_CLIENT_ID, clientSecret: env.OIDC_CLIENT_SECRET,
      scopes: env.OIDC_SCOPES || undefined, allowedGroup: env.OIDC_ALLOWED_GROUP || undefined, adminGroup: env.OIDC_ADMIN_GROUP || undefined,
      groupsClaim: env.OIDC_GROUPS_CLAIM || undefined, nicknameClaim: env.OIDC_NICKNAME_CLAIM || undefined,
    };
  }
  if (env.AUTHENTIK_TOKEN) {
    if (!config.oidc) throw new Error('AUTHENTIK_TOKEN is set, so OIDC_ISSUER is required too');
    // The authentik API lives at the root of the same host as the issuer unless told otherwise.
    const url = (env.AUTHENTIK_URL || new URL(env.OIDC_ISSUER).origin).replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(url)) throw new Error('AUTHENTIK_URL must start with http:// or https://');
    config.directory = { url, token: env.AUTHENTIK_TOKEN };
  }
  if (env.NTFY_URL) {
    if (!/^https?:\/\//i.test(env.NTFY_URL)) throw new Error('NTFY_URL must start with http:// or https://');
    if (env.NTFY_TOPIC_PREFIX && !/^[A-Za-z0-9_-]+$/.test(env.NTFY_TOPIC_PREFIX)) throw new Error('NTFY_TOPIC_PREFIX may hold letters, digits, dashes and underscores');
    config.ntfy = { url: env.NTFY_URL, token: env.NTFY_TOKEN || undefined, topicPrefix: env.NTFY_TOPIC_PREFIX || undefined };
    const hour = Number(env.NOTIFY_HOUR ?? 8);
    config.notifyHour = Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 8;
  }
  const whole = (v, name, min) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be a whole number, ${min} or more`);
    return n;
  };
  if (env.ANTHROPIC_API_KEY) {
    // Optional: READ A RECEIPT on the LOG SERVICE form and the trouble code explainer in the GLOVEBOX, both
    // answered by Claude (lib/receipt.js and lib/codes.js say what each sends).
    try { require.resolve('@anthropic-ai/sdk'); } catch { throw new Error('ANTHROPIC_API_KEY is set, but the @anthropic-ai/sdk package is not installed. Run "npm install", or unset the key.'); }
    if (env.ANTHROPIC_BASE_URL && !/^https?:\/\//i.test(env.ANTHROPIC_BASE_URL)) throw new Error('ANTHROPIC_BASE_URL must start with http:// or https://');
    config.claude = { apiKey: env.ANTHROPIC_API_KEY, baseUrl: (env.ANTHROPIC_BASE_URL || '').replace(/\/+$/, '') || undefined, model: env.CLAUDE_MODEL || undefined };
    if (env.CLAUDE_TIMEOUT != null && env.CLAUDE_TIMEOUT !== '') config.claude.timeout = whole(env.CLAUDE_TIMEOUT, 'CLAUDE_TIMEOUT', 5);
    if (env.CLAUDE_DAILY_LIMIT != null && env.CLAUDE_DAILY_LIMIT !== '') config.claude.dailyLimit = whole(env.CLAUDE_DAILY_LIMIT, 'CLAUDE_DAILY_LIMIT', 0);
  }
  if (env.BACKUP_KEEP != null && env.BACKUP_KEEP !== '') config.backupKeep = whole(env.BACKUP_KEEP, 'BACKUP_KEEP', 0);
  if (env.SESSION_DAYS != null && env.SESSION_DAYS !== '') config.sessionDays = whole(env.SESSION_DAYS, 'SESSION_DAYS', 1);
  return config;
}

module.exports = { createApp, configFromEnv, DEFAULT_PORT, PERMS };

if (require.main === module) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const config = configFromEnv();
  const server = createApp(path.join(dataDir, 'garageboy.db'), config);
  server.listen(port, '0.0.0.0', () => {
    console.log(`GarageBoy listening on :${port} (data in ${dataDir})`);
    console.log(config.ntfy ? `Reminders: ntfy at ${config.ntfy.url}, checked daily from ${config.notifyHour}:00` : 'Reminders: off. Set NTFY_URL to turn them on.');
    console.log((config.backupKeep ?? 14) > 0 ? `Backups: daily snapshot in ${path.join(dataDir, 'backups')}, newest ${config.backupKeep ?? 14} kept` : 'Backups: off (BACKUP_KEEP=0)');
    if (config.oidc) console.log(config.directory ? `Directory: authentik at ${config.directory.url}, read hourly` : 'Directory: off. Set AUTHENTIK_TOKEN to list people from authentik.');
    console.log(config.oidc ? `Sign-in: OIDC via ${config.oidc.issuer} (redirect URI ${config.baseUrl}/auth/callback)` : 'Sign-in: off (single local user). Set OIDC_* to turn it on.');
  });
  const tick = () => {
    try {
      const file = server.backup();
      if (file) console.log(`Daily backup written: ${file}`);
    } catch (e) {
      console.error('BACKUP FAILED:', e.message);
    }
    server.reminders.tick().catch((e) => console.error('reminder run failed:', e.message));
    server.directory.tick().then((r) => {
      if (!r) return;
      console.log(`Directory: ${r.people} people${r.revoked.length ? `, access ended for ${r.revoked.join(', ')}` : ''}`);
      if (!r.nested) console.log(`Directory: AUTHENTIK_TOKEN may not view groups, so only direct members of "${config.oidc.allowedGroup}" count. Nested groups need that permission.`);
      if (!r.nested && config.oidc.adminGroup) console.log(`Directory: for the same reason, only direct members of "${config.oidc.adminGroup}" are admins unless OIDC_GROUPS_CLAIM carries nested groups.`);
    }).catch((e) => console.error('directory sync failed:', e.message));
  };
  setInterval(tick, 10 * 60 * 1000).unref();
  setTimeout(tick, 15 * 1000).unref();
  // Stop cleanly: finish requests in flight, drop idle keep-alive connections, close the database.
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections();
      setTimeout(() => server.closeAllConnections(), 3000).unref();
    });
  }
}
