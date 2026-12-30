'use strict';
// GarageBoy: car maintenance tracker. Zero npm dependencies (node:http + node:sqlite).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const due = require('./lib/due');
const { STANDARD_SCHEDULE, demoVehicle } = require('./lib/templates');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 5 * 1024 * 1024;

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

const TABLES = ['vehicles', 'schedule_items', 'service_logs', 'service_log_items', 'odometer_readings'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (msg) => new HttpError(400, msg);

// ---- input validation -------------------------------------------------------

function str(v, name, { max = 200, required = false } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw bad(`${name} must be text`);
  v = v.trim();
  if (required && !v) throw bad(`${name} is required`);
  if (v.length > max) throw bad(`${name} is too long (max ${max})`);
  return v;
}

function int(v, name, { min = 0, max = 9999999, required = false } = {}) {
  if (v === '' || v == null) {
    if (required) throw bad(`${name} is required`);
    return null;
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

function dateStr(v, name, fallback) {
  if ((v === '' || v == null) && fallback) return fallback;
  if (!due.isDate(v)) throw bad(`${name} must be a date (YYYY-MM-DD)`);
  return v;
}

function cents(v) {
  if (v === '' || v == null) return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1e7) throw bad('cost must be a dollar amount');
  return Math.round(n * 100);
}

const COLORS = ['red', 'blue', 'green', 'silver', 'white', 'black', 'gold'];

// ---- app --------------------------------------------------------------------

function createApp(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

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

  const vehicleOr404 = (id) => {
    const v = q('SELECT * FROM vehicles WHERE id = ?').get(id);
    if (!v) throw new HttpError(404, 'vehicle not found');
    return v;
  };

  function buildState() {
    const today = due.today();
    let xp = 0;
    const vehicles = q('SELECT * FROM vehicles ORDER BY id').all().map((v) => {
      const readings = q('SELECT id, date, miles, log_id FROM odometer_readings WHERE vehicle_id = ? ORDER BY date DESC, miles DESC').all(v.id);
      const logs = q('SELECT id, date, odometer, title, cost_cents, shop, notes FROM service_logs WHERE vehicle_id = ? ORDER BY date DESC, odometer DESC, id DESC').all(v.id);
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
        return { ...item, last, ...due.itemStatus(item, last, odometer, today) };
      });

      xp += logs.length * 40 + links.length * 15 + readings.filter((r) => !r.log_id).length * 5;

      return {
        ...v,
        odometer,
        odometer_date,
        odometer_age_days: odometer_date ? due.daysBetween(odometer_date, today) : null,
        estimate: due.estimateOdometer(readings, today),
        hp: due.health(schedule),
        schedule,
        logs,
        readings,
      };
    });
    const level = due.levelFor(xp);
    return { today, vehicles, xp, level, level_xp: due.xpForLevel(level), next_level_xp: due.xpForLevel(level + 1) };
  }

  function vehicleFields(b) {
    const color = str(b.color, 'color') || 'red';
    if (!COLORS.includes(color)) throw bad('unknown color');
    return {
      name: str(b.name, 'name', { max: 24, required: true }),
      year: int(b.year, 'year', { min: 1900, max: 2100 }),
      make: str(b.make, 'make', { max: 40 }),
      model: str(b.model, 'model', { max: 40 }),
      trim: str(b.trim, 'trim', { max: 40 }),
      vin: str(b.vin, 'VIN', { max: 17 }).toUpperCase(),
      plate: str(b.plate, 'plate', { max: 12 }).toUpperCase(),
      color,
    };
  }

  function scheduleFields(b) {
    return {
      name: str(b.name, 'name', { max: 40, required: true }),
      interval_miles: int(b.interval_miles, 'miles interval', { min: 1, max: 1000000 }),
      interval_months: int(b.interval_months, 'months interval', { min: 1, max: 600 }),
      notes: str(b.notes, 'notes', { max: 500 }),
    };
  }

  function logFields(vehicleId, b) {
    const itemIds = Array.isArray(b.item_ids) ? [...new Set(b.item_ids.map((x) => int(x, 'item', { min: 1, required: true })))] : [];
    const names = [];
    for (const id of itemIds) {
      const it = q('SELECT name FROM schedule_items WHERE id = ? AND vehicle_id = ?').get(id, vehicleId);
      if (!it) throw bad('schedule item does not belong to this vehicle');
      names.push(it.name);
    }
    const title = str(b.title, 'title', { max: 120 }) || names.join(' + ');
    if (!title) throw bad('pick at least one service or type what was done');
    const date = dateStr(b.date, 'date', due.today());
    if (date > due.addDays(due.today(), 1)) throw bad('date is in the future');
    return {
      date,
      odometer: int(b.odometer, 'odometer', { required: true }),
      title,
      cost_cents: cents(b.cost),
      shop: str(b.shop, 'shop', { max: 60 }),
      notes: str(b.notes, 'notes', { max: 2000 }),
      itemIds,
    };
  }

  function insertLog(vehicleId, f) {
    const { lastInsertRowid: id } = q('INSERT INTO service_logs (vehicle_id, date, odometer, title, cost_cents, shop, notes) VALUES (?,?,?,?,?,?,?)')
      .run(vehicleId, f.date, f.odometer, f.title, f.cost_cents, f.shop, f.notes);
    for (const itemId of f.itemIds) q('INSERT INTO service_log_items (log_id, schedule_item_id) VALUES (?,?)').run(id, itemId);
    q('INSERT INTO odometer_readings (vehicle_id, date, miles, log_id) VALUES (?,?,?,?)').run(vehicleId, f.date, f.odometer, id);
    return Number(id);
  }

  function insertVehicle(f, odometer, withSchedule) {
    const { lastInsertRowid } = q('INSERT INTO vehicles (name, year, make, model, trim, vin, plate, color, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(f.name, f.year, f.make, f.model, f.trim, f.vin, f.plate, f.color, due.today());
    const id = Number(lastInsertRowid);
    if (odometer != null) q('INSERT INTO odometer_readings (vehicle_id, date, miles) VALUES (?,?,?)').run(id, due.today(), odometer);
    const itemIds = {};
    if (withSchedule) {
      STANDARD_SCHEDULE.forEach((s, i) => {
        const r = q('INSERT INTO schedule_items (vehicle_id, name, interval_miles, interval_months, notes, sort) VALUES (?,?,?,?,?,?)')
          .run(id, s.name, s.interval_miles, s.interval_months, s.notes, i);
        itemIds[s.key] = Number(r.lastInsertRowid);
      });
    }
    return { id, itemIds };
  }

  const csvCell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // keep spreadsheets from treating notes as formulas
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  // ---- routes ---------------------------------------------------------------

  const routes = [
    ['GET', /^\/healthz$/, () => ({ ok: true })],
    ['GET', /^\/api\/state$/, () => buildState()],

    ['POST', /^\/api\/vehicles$/, (m, b) => tx(() => {
      const f = vehicleFields(b);
      const odo = int(b.odometer, 'odometer');
      return { id: insertVehicle(f, odo, b.template !== 'none').id };
    })],
    ['PUT', /^\/api\/vehicles\/(\d+)$/, (m, b) => {
      vehicleOr404(m[1]);
      const f = vehicleFields(b);
      q('UPDATE vehicles SET name=?, year=?, make=?, model=?, trim=?, vin=?, plate=?, color=? WHERE id=?')
        .run(f.name, f.year, f.make, f.model, f.trim, f.vin, f.plate, f.color, m[1]);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/vehicles\/(\d+)$/, (m) => {
      vehicleOr404(m[1]);
      q('DELETE FROM vehicles WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    ['POST', /^\/api\/demo$/, () => tx(() => {
      const today = due.today();
      const demo = demoVehicle();
      const { id, itemIds } = insertVehicle(vehicleFields(demo.vehicle), null, true);
      for (const r of demo.readings) {
        q('INSERT INTO odometer_readings (vehicle_id, date, miles) VALUES (?,?,?)').run(id, due.addDays(today, -r.daysAgo), r.miles);
      }
      for (const l of demo.logs) {
        insertLog(id, {
          date: due.addDays(today, -l.daysAgo), odometer: l.odometer,
          title: l.title || l.items.map((k) => STANDARD_SCHEDULE.find((s) => s.key === k).name).join(' + '), cost_cents: l.cost * 100,
          shop: l.shop, notes: l.notes || '', itemIds: l.items.map((k) => itemIds[k]),
        });
      }
      return { id };
    })],

    ['POST', /^\/api\/vehicles\/(\d+)\/odometer$/, (m, b) => {
      vehicleOr404(m[1]);
      const miles = int(b.miles, 'odometer', { required: true });
      const date = dateStr(b.date, 'date', due.today());
      q('INSERT INTO odometer_readings (vehicle_id, date, miles) VALUES (?,?,?)').run(m[1], date, miles);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/readings\/(\d+)$/, (m) => {
      const r = q('SELECT log_id FROM odometer_readings WHERE id = ?').get(m[1]);
      if (!r) throw new HttpError(404, 'reading not found');
      if (r.log_id) throw bad('this reading belongs to a service record; edit or delete that record instead');
      q('DELETE FROM odometer_readings WHERE id = ?').run(m[1]);
      return { ok: true };
    }],

    ['POST', /^\/api\/vehicles\/(\d+)\/schedule$/, (m, b) => {
      vehicleOr404(m[1]);
      const f = scheduleFields(b);
      const sort = q('SELECT COALESCE(MAX(sort), -1) + 1 AS n FROM schedule_items WHERE vehicle_id = ?').get(m[1]).n;
      const r = q('INSERT INTO schedule_items (vehicle_id, name, interval_miles, interval_months, notes, sort) VALUES (?,?,?,?,?,?)')
        .run(m[1], f.name, f.interval_miles, f.interval_months, f.notes, sort);
      return { id: Number(r.lastInsertRowid) };
    }],
    ['PUT', /^\/api\/schedule\/(\d+)$/, (m, b) => {
      const f = scheduleFields(b);
      const r = q('UPDATE schedule_items SET name=?, interval_miles=?, interval_months=?, notes=? WHERE id=?')
        .run(f.name, f.interval_miles, f.interval_months, f.notes, m[1]);
      if (!r.changes) throw new HttpError(404, 'schedule item not found');
      return { ok: true };
    }],
    // "No clue when this was last done": start counting from today's date and mileage.
    ['POST', /^\/api\/schedule\/(\d+)\/baseline$/, (m) => {
      const it = q('SELECT vehicle_id FROM schedule_items WHERE id = ?').get(m[1]);
      if (!it) throw new HttpError(404, 'schedule item not found');
      const odo = q('SELECT COALESCE(MAX(miles), 0) AS n FROM odometer_readings WHERE vehicle_id = ?').get(it.vehicle_id).n;
      q('UPDATE schedule_items SET baseline_date = ?, baseline_odometer = ? WHERE id = ?').run(due.today(), odo, m[1]);
      return { ok: true };
    }],
    ['DELETE', /^\/api\/schedule\/(\d+)$/, (m) => {
      const r = q('DELETE FROM schedule_items WHERE id = ?').run(m[1]);
      if (!r.changes) throw new HttpError(404, 'schedule item not found');
      return { ok: true };
    }],

    ['POST', /^\/api\/vehicles\/(\d+)\/logs$/, (m, b) => tx(() => {
      vehicleOr404(m[1]);
      return { id: insertLog(Number(m[1]), logFields(Number(m[1]), b)) };
    })],
    ['PUT', /^\/api\/logs\/(\d+)$/, (m, b) => tx(() => {
      const log = q('SELECT vehicle_id FROM service_logs WHERE id = ?').get(m[1]);
      if (!log) throw new HttpError(404, 'record not found');
      const f = logFields(log.vehicle_id, b);
      q('UPDATE service_logs SET date=?, odometer=?, title=?, cost_cents=?, shop=?, notes=? WHERE id=?')
        .run(f.date, f.odometer, f.title, f.cost_cents, f.shop, f.notes, m[1]);
      q('DELETE FROM service_log_items WHERE log_id = ?').run(m[1]);
      for (const itemId of f.itemIds) q('INSERT INTO service_log_items (log_id, schedule_item_id) VALUES (?,?)').run(m[1], itemId);
      q('UPDATE odometer_readings SET date = ?, miles = ? WHERE log_id = ?').run(f.date, f.odometer, m[1]);
      return { ok: true };
    })],
    ['DELETE', /^\/api\/logs\/(\d+)$/, (m) => {
      const r = q('DELETE FROM service_logs WHERE id = ?').run(m[1]);
      if (!r.changes) throw new HttpError(404, 'record not found');
      return { ok: true };
    }],

    ['GET', /^\/api\/vehicles\/(\d+)\/logs\.csv$/, (m) => {
      const v = vehicleOr404(m[1]);
      const rows = q('SELECT date, odometer, title, cost_cents, shop, notes FROM service_logs WHERE vehicle_id = ? ORDER BY date, odometer').all(m[1]);
      const lines = ['date,odometer,service,cost,shop,notes'];
      for (const r of rows) lines.push([r.date, r.odometer, r.title, (r.cost_cents / 100).toFixed(2), r.shop, r.notes].map(csvCell).join(','));
      const file = `${v.name.replace(/[^\w-]+/g, '_') || 'vehicle'}-service-history.csv`;
      return { raw: lines.join('\r\n') + '\r\n', type: 'text/csv; charset=utf-8', filename: file };
    }],

    ['GET', /^\/api\/export$/, () => {
      const data = { app: 'garageboy', version: 1, exported_at: new Date().toISOString() };
      for (const t of TABLES) data[t] = q(`SELECT * FROM ${t}`).all();
      return { raw: JSON.stringify(data, null, 2), type: 'application/json; charset=utf-8', filename: `garageboy-backup-${due.today()}.json` };
    }],
    // Replaces everything with the contents of a backup file.
    ['POST', /^\/api\/import$/, (m, b) => tx(() => {
      if (!b || b.app !== 'garageboy' || !TABLES.every((t) => Array.isArray(b[t]))) throw bad('that is not a GarageBoy backup file');
      for (const t of [...TABLES].reverse()) db.exec(`DELETE FROM ${t}`);
      for (const t of TABLES) {
        const cols = q(`SELECT name FROM pragma_table_info('${t}')`).all().map((c) => c.name);
        const stmt = q(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
        for (const row of b[t]) {
          if (!row || typeof row !== 'object') throw bad(`bad row in ${t}`);
          stmt.run(...cols.map((c) => {
            const v = row[c] ?? null;
            if (v !== null && typeof v !== 'string' && typeof v !== 'number') throw bad(`bad value in ${t}.${c}`);
            return v;
          }));
        }
      }
      return { ok: true };
    })],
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

  function sendJson(res, status, obj) {
    res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  function serveStatic(req, res, pathname) {
    let rel;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      rel = '/';
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(PUBLIC_DIR, path.normalize(rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 404, { error: 'not found' });
    fs.readFile(file, (err, buf) => {
      if (err) return sendJson(res, 404, { error: 'not found' });
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': file.includes(`${path.sep}fonts${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    const { pathname } = new URL(req.url, 'http://x');
    try {
      const isApi = pathname.startsWith('/api/') || pathname === '/healthz';
      if (!isApi) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method not allowed');
        return serveStatic(req, res, pathname);
      }
      for (const [method, re, handler] of routes) {
        const m = req.method === method && re.exec(pathname);
        if (!m) continue;
        let body = {};
        if (method !== 'GET' && method !== 'DELETE') {
          // JSON-only writes: a cross-site form post cannot set this header without a CORS preflight.
          if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'content-type must be application/json');
          body = await readBody(req);
        }
        const out = handler(m, body);
        if (out && out.raw != null) {
          res.writeHead(200, { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="${out.filename}"`, 'Cache-Control': 'no-store' });
          return res.end(out.raw);
        }
        return sendJson(res, 200, out);
      }
      throw new HttpError(404, 'not found');
    } catch (e) {
      if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
      console.error(e);
      sendJson(res, 500, { error: 'internal error' });
    }
  });

  server.on('close', () => db.close());
  return server;
}

module.exports = { createApp };

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const server = createApp(path.join(dataDir, 'garageboy.db'));
  server.listen(port, '0.0.0.0', () => console.log(`GarageBoy listening on :${port} (data in ${dataDir})`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}
