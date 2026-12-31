'use strict';
// Calendar feed, history import from a spreadsheet, and the parts a service calls for.

const crypto = require('node:crypto');
const due = require('./due');
const { HttpError, bad } = require('./validate');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ---- parts: which spec sheet rows a service needs ---------------------------
// Each rule: [the service name matches, the spec label matches].
const PART_RULES = [
  [/\boil\b(?!.*\b(gear|diff|transfer|transmission)\b)/i, /^(ENGINE )?OIL (TYPE|CAPACITY|FILTER)$/],
  [/\b(gear (lube|oil)|lower unit|differential|diff)\b/i, /^GEAR (LUBE|OIL)$/],
  [/\bcabin\b/i, /^CABIN AIR FILTER$/],
  [/\b(engine )?air filter\b/i, /^(ENGINE )?AIR FILTER$/],
  [/\bfuel filter\b/i, /^FUEL FILTER$/],
  [/\bwiper/i, /^WIPER\b/],
  [/\b(tires?|tyres?|rotat\w*)\b/i, /^(TIRE (SIZE|PRESSURE)\b.*|LUG NUT TORQUE)$/],
  [/\btrailer\b/i, /^(TRAILER TIRE\b.*|HITCH BALL SIZE)$/],
  [/\bbrake/i, /^LUG NUT TORQUE$/],
  [/\bspark/i, /^SPARK PLUG$/],
  [/\bcoolant\b/i, /^COOLANT TYPE$/],
  [/\bbattery\b/i, /^BATTERY( GROUP)?$/],
  [/\bimpeller\b/i, /^IMPELLER KIT$/],
  [/\banodes?\b/i, /^ANODE KIT$/],
  [/\bbelt\b/i, /^DRIVE BELT$/],
  [/\bprop/i, /^PROP SIZE$/],
];
// The air filter rule must not pull the engine filter into a cabin filter job.
function partsFor(name, specs) {
  const cabin = /\bcabin\b/i.test(name);
  return specs.filter((s) => s.value && (
    name.toUpperCase().includes(s.label)
    || PART_RULES.some(([job, label]) => job.test(name) && label.test(s.label) && !(cabin && /^(ENGINE )?AIR FILTER$/.test(s.label)))
  )).map((s) => ({ label: s.label, value: s.value }));
}

// ---- calendar (iCalendar, RFC 5545) -----------------------------------------
const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
// Lines are folded at 75 bytes; a continuation starts with a space.
function fold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const icsDate = (d) => d.replace(/-/g, '');
const unitWord = { mi: 'mi', km: 'km', hr: 'hours' };
const fmt = (n) => Number(n).toLocaleString('en-US');

/** Every dated thing across the vehicles: services (by date, or by meter turned into a date from the driving rate) and renewals. */
function calendarEvents(vehicles, today) {
  const events = [];
  for (const v of vehicles) {
    const u = unitWord[v.unit] || 'mi';
    for (const s of v.schedule) {
      if (s.status === 'unknown') continue;
      const dates = [];
      if (s.due_date) dates.push({ date: s.due_date, how: 'date' });
      if (s.miles_left != null && v.estimate && v.estimate.per_day > 0) {
        dates.push({ date: due.addDays(today, Math.max(0, Math.ceil(s.miles_left / v.estimate.per_day))), how: 'meter' });
      }
      if (!dates.length) continue;
      const first = dates.sort((a, b) => (a.date < b.date ? -1 : 1))[0];
      const overdue = s.status === 'overdue';
      const date = overdue || first.date < today ? today : first.date;
      if (due.daysBetween(today, date) > 730) continue;
      const lines = [];
      if (s.due_miles != null) lines.push(`Due at ${fmt(s.due_miles)} ${u} (${s.miles_left <= 0 ? `${fmt(-s.miles_left)} ${u} over` : `${fmt(s.miles_left)} ${u} to go`}).`);
      if (s.due_date) lines.push(`Due by ${s.due_date}.`);
      if (first.how === 'meter' && !overdue) lines.push(`This date is a guess from your driving, about ${v.estimate.per_day} ${u} a day. It moves as you log readings.`);
      if (s.parts && s.parts.length) lines.push('You will need: ' + s.parts.map((p) => `${p.label} ${p.value}`).join('; ') + '.');
      if (s.notes) lines.push(s.notes);
      events.push({ uid: `service-${s.id}`, date, summary: `${overdue ? 'OVERDUE: ' : ''}${v.name}: ${s.name}`, description: lines.join('\n') });
    }
    for (const d of v.dates) {
      const overdue = d.due_date < today;
      if (due.daysBetween(today, d.due_date) > 730) continue;
      events.push({
        uid: `date-${d.id}`, date: overdue ? today : d.due_date, summary: `${overdue ? 'OVERDUE: ' : ''}${v.name}: ${d.name}`,
        description: [overdue ? `Was due ${d.due_date}.` : '', d.notes || ''].filter(Boolean).join('\n'),
      });
    }
  }
  return events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.summary < b.summary ? -1 : 1));
}

function toIcs(events, { name = 'GarageBoy', url = '', now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GarageBoy//Maintenance//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
  ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@garageboy`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(e.date)}`, `DTEND;VALUE=DATE:${icsDate(due.addDays(e.date, 1))}`,
      `SUMMARY:${icsText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`);
    if (url) lines.push(`URL:${url}`);
    lines.push('TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

// ---- CSV --------------------------------------------------------------------
function csvSeparator(text) {
  const firstLine = String(text).replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  const count = (ch) => firstLine.split(ch).length - 1;
  return [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
}
function parseCsv(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const sep = csvSeparator(text);
  const rows = [];
  let row = [], cell = '', quoted = false, line = 1, startLine = 1;
  const endRow = () => {
    row.push(cell); cell = '';
    if (row.some((c) => c.trim() !== '')) rows.push({ line: startLine, cells: row });
    row = []; startLine = line;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n') { line++; endRow(); }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { line++; endRow(); }
  return rows;
}

// Column names seen in spreadsheets and other trackers, squashed to letters and digits.
const COLUMNS = {
  date: ['date', 'servicedate', 'day', 'datetime', 'when', 'dateofservice', 'fuelupdate'],
  odometer: ['odometer', 'odo', 'mileage', 'miles', 'km', 'kilometers', 'kilometres', 'hours', 'enginehours', 'meter', 'odometerreading', 'reading'],
  title: ['service', 'description', 'title', 'name', 'servicetype', 'type', 'work', 'workdone', 'item', 'details', 'task', 'what'],
  cost: ['cost', 'price', 'total', 'amount', 'totalcost', 'totalprice', 'paid'],
  shop: ['shop', 'vendor', 'location', 'place', 'mechanic', 'garage', 'station', 'where', 'doneby'],
  notes: ['notes', 'note', 'comment', 'comments', 'memo', 'remarks'],
  volume: ['volume', 'gallons', 'gal', 'liters', 'litres', 'fuel', 'fuelconsumed', 'quantity', 'qty', 'fuelamount'],
  full: ['full', 'isfilltofull', 'fulltank', 'filled', 'fillup', 'filltofull'],
  partial: ['partial', 'partialfill', 'partialfuelup'],
};
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
// `comma` is true for a sheet that writes 1.234,50 (decimal comma, dots between thousands).
// A number with both marks says so itself: the later one is the decimal mark.
// Even in such a sheet, a single number can say otherwise: 89.99 has a dot before its last one or two digits, which
// is never a thousands mark, and in a column of whole numbers (`whole`: an odometer) 47,500 is forty-seven thousand.
const numberIn = (s, comma = false, whole = false) => {
  s = String(s).replace(/[\s'\u00a0]/g, '');
  const dot = s.lastIndexOf('.'), com = s.lastIndexOf(',');
  if (dot >= 0 && com >= 0) comma = com > dot;
  else if (comma && com < 0 && /\.\d{1,2}$/.test(s)) comma = false;
  else if (comma && whole && /^-?\d{1,3}(,\d{3})+$/.test(s)) comma = false;
  s = comma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const m = s.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const truthy = (s) => /^(1|y|yes|true|x|full)$/i.test(String(s).trim());

/** Reads a date in the shapes spreadsheets write. `dayFirst` settles 3/4/2021. Returns YYYY-MM-DD or null. */
function readDate(s, dayFirst) {
  s = String(s).trim();
  let y, m, d;
  let r = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?![\d])/.exec(s);
  if (r) [, y, m, d] = r;
  else if ((r = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d])/.exec(s))) {
    const first = dayFirst || r[2] === '.';
    d = first ? r[1] : r[3]; m = first ? r[3] : r[1]; y = r[4].length === 2 ? (Number(r[4]) > 69 ? '19' : '20') + r[4] : r[4];
  } else {
    const t = Date.parse(s); // "Mar 4, 2021" and the like
    if (Number.isNaN(t) || !/[a-z]/i.test(s)) return null;
    const dt = new Date(t);
    y = dt.getFullYear(); m = dt.getMonth() + 1; d = dt.getDate();
  }
  const out = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return due.isDate(out) ? out : null;
}

/**
 * Turns a sheet into service records and fill-ups for one vehicle. Nothing is written here.
 * existing: { logs: [{date, odometer, title}], fuel: [{date, odometer}] } so a second import adds nothing twice.
 */
function readHistory(csv, vehicle, schedule, existing, today) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw bad('that file has no rows under its heading line');
  if (rows.length > 5001) throw bad('that file has more than 5,000 rows; split it up');
  const header = rows[0].cells.map((c) => c.trim());
  const col = {};
  for (const [field, names] of Object.entries(COLUMNS)) {
    // The earliest name in the list that the sheet has wins, so "service" beats "type".
    const hits = header.map((hname, i) => [names.indexOf(squash(hname)), i]).filter(([rank]) => rank >= 0).sort((a, b) => a[0] - b[0]);
    if (hits.length) col[field] = hits[0][1];
  }
  if (col.date == null) throw bad('no date column found; the heading line needs one called "date"');
  if (col.odometer == null) throw bad(`no ${vehicle.unit === 'hr' ? 'hours' : 'odometer'} column found; the heading line needs one called "odometer", "mileage" or "hours"`);
  if (col.title == null && col.volume == null) throw bad('no column says what was done; the heading line needs one called "service" or "description"');

  const get = (r, f) => (col[f] == null ? '' : (r.cells[col[f]] || '').trim());
  // 13/4/2021 can only be day first. If any row is like that, read them all that way.
  const dayFirst = rows.slice(1).some((r) => { const m = /^(\d{1,2})[/-](\d{1,2})[/-]\d{2,4}/.exec(get(r, 'date')); return m && Number(m[1]) > 12 && Number(m[2]) <= 12; });
  // A sheet split by semicolons comes from a spreadsheet set to a decimal comma, unless its own numbers say otherwise
  // (a comma never appears in them, and a dot is followed by one or two digits: 45.5, 12.99).
  const numbers = rows.slice(1).flatMap((r) => ['odometer', 'cost', 'volume'].map((f) => get(r, f))).filter(Boolean);
  const comma = csvSeparator(csv) === ';' && (numbers.some((n) => n.includes(',')) || !numbers.some((n) => /\.\d{1,2}$/.test(n)));
  const decimals = vehicle.unit === 'hr' ? 1 : 0;
  const items = schedule.map((s) => ({ id: s.id, key: s.name.trim().toLowerCase() }));
  const seenLog = new Set(existing.logs.map((l) => `${l.date}|${l.odometer}|${l.title.toLowerCase()}`));
  const seenFuel = new Set(existing.fuel.map((f) => `${f.date}|${f.odometer}`));
  const services = [], fuel = [], skipped = [];
  const skip = (r, reason) => skipped.push({ line: r.line, reason });

  for (const r of rows.slice(1)) {
    const date = readDate(get(r, 'date'), dayFirst);
    if (!date) { skip(r, `could not read the date "${get(r, 'date').slice(0, 30)}"`); continue; }
    if (date > today) { skip(r, 'date is in the future'); continue; }
    const rawOdo = numberIn(get(r, 'odometer'), comma, decimals === 0);
    if (rawOdo == null || rawOdo < 0 || rawOdo > 9999999) { skip(r, `no ${vehicle.unit === 'hr' ? 'hours' : 'odometer'} reading`); continue; }
    const odometer = Math.round(rawOdo * 10 ** decimals) / 10 ** decimals;
    const costN = numberIn(get(r, 'cost'), comma);
    const cost_cents = costN != null && costN > 0 && costN <= 1e7 ? Math.round(costN * 100) : 0;
    const vol = numberIn(get(r, 'volume'), comma);
    let title = get(r, 'title').replace(/^'(?=[=+\-@])/, ''); // our own export guards formulas with a quote
    const notes = get(r, 'notes').replace(/^'(?=[=+\-@])/, '').slice(0, 2000);

    if (vol != null && vol > 0 && (!title || col.title == null)) {
      if (vol > 9999) { skip(r, 'fuel amount is too large'); continue; }
      const key = `${date}|${odometer}`;
      if (seenFuel.has(key)) { skip(r, 'already in the fuel log'); continue; }
      seenFuel.add(key);
      const full = col.partial != null && truthy(get(r, 'partial')) ? false : col.full == null || get(r, 'full') === '' ? true : truthy(get(r, 'full'));
      fuel.push({ date, odometer, volume: Math.round(vol * 1000) / 1000, cost_cents, full, line: r.line });
      continue;
    }
    if (!title) { skip(r, 'nothing says what was done'); continue; }
    title = title.slice(0, 120);
    const key = `${date}|${odometer}|${title.toLowerCase()}`;
    if (seenLog.has(key)) { skip(r, 'already in the history'); continue; }
    seenLog.add(key);
    // "Oil + filter + Tire rotation" ticks both jobs off the schedule: a job matches when its whole name
    // sits in the title between joiners (+ , ; & and).
    const low = title.toLowerCase();
    const itemIds = items.filter((it) => {
      for (let i = low.indexOf(it.key); it.key && i >= 0; i = low.indexOf(it.key, i + 1)) {
        const before = low.slice(0, i), after = low.slice(i + it.key.length);
        if ((before === '' || /([+;,&]|\sand)\s*$/.test(before)) && (after === '' || /^\s*([+;,&]|and\s)/.test(after))) return true;
      }
      return false;
    }).map((it) => it.id);
    services.push({ date, odometer, title, cost_cents, shop: get(r, 'shop').slice(0, 60), notes, itemIds, line: r.line });
  }
  // Rows that will be imported but look wrong, so the preview can point at them: a reading far below the one
  // before it by date (a decimal mark read as thousands, or the reverse), or a cost that is hard to believe.
  const check = [];
  const byDate = services.concat(fuel).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.line - b.line));
  let top = 0;
  for (const e of byDate) {
    if (top >= 1000 && e.odometer < top * 0.5) check.push({ line: e.line, reason: `${e.odometer} is far below the ${top} before it` });
    else top = Math.max(top, e.odometer);
    if (e.cost_cents > 500000) check.push({ line: e.line, reason: `a cost of ${(e.cost_cents / 100).toFixed(2)} looks high` });
  }
  check.sort((a, b) => a.line - b.line);
  const used = Object.fromEntries(Object.entries(col).map(([f, i]) => [f, header[i]]));
  return { services, fuel, skipped, check, columns: used, day_first: dayFirst, decimal_comma: comma };
}

function createMore(ctx) {
  const { q, tx, config, vehicleFor, vehiclesFor } = ctx;

  // The calendar key lives in `meta` as cal:<hash of key> -> user id. Only the hash is kept.
  const calKey = (token) => 'cal:' + sha256(token);
  const dropCalendar = (userId) => q("DELETE FROM meta WHERE key LIKE 'cal:%' AND value = ?").run(String(userId));
  const hasCalendar = (user) => !!q("SELECT 1 FROM meta WHERE key LIKE 'cal:%' AND value = ?").get(String(user.id));

  /** The feed for a calendar address, or null when the key is not known. */
  function calendar(token) {
    const row = /^gbc_[\w-]{20,}$/.test(token) && q('SELECT value FROM meta WHERE key = ?').get(calKey(token));
    const user = row && q('SELECT * FROM users WHERE id = ?').get(Number(row.value));
    if (!user) return null;
    return toIcs(calendarEvents(vehiclesFor(user), due.today()), { url: config.baseUrl || '' });
  }

  const routes = [
    ['POST', /^\/api\/me\/calendar$/, (m, b, user) => tx(() => {
      const token = 'gbc_' + crypto.randomBytes(24).toString('base64url');
      dropCalendar(user.id);
      q('INSERT INTO meta (key, value) VALUES (?, ?)').run(calKey(token), String(user.id));
      return { path: `/calendar/${token}.ics` }; // shown once
    })],
    ['DELETE', /^\/api\/me\/calendar$/, (m, b, user) => { dropCalendar(user.id); return { ok: true }; }],

    // History from a spreadsheet. Without `commit` it only reports what it would do.
    ['POST', /^\/api\/vehicles\/(\d+)\/import-csv$/, (m, b, user) => tx(() => {
      const v = vehicleFor(user, m[1], 'log');
      if (typeof b.csv !== 'string' || !b.csv.trim()) throw bad('no file contents');
      const schedule = q('SELECT id, name FROM schedule_items WHERE vehicle_id = ?').all(v.id);
      const existing = {
        logs: q('SELECT date, odometer, title FROM service_logs WHERE vehicle_id = ?').all(v.id),
        fuel: q('SELECT date, odometer FROM fuel_logs WHERE vehicle_id = ?').all(v.id),
      };
      const out = readHistory(b.csv, v, schedule, existing, due.addDays(due.today(), 1));
      if (out.fuel.length && !ctx.can(v, 'meter')) throw new HttpError(403, 'that file has fill-ups, and you cannot add those to this vehicle');
      if (b.commit === true) {
        for (const s of out.services) ctx.insertLog(v.id, s, user.id);
        for (const f of out.fuel) ctx.insertFuel(v, f, user.id);
      }
      return {
        committed: b.commit === true, services: out.services.length, fuel: out.fuel.length,
        matched: out.services.filter((s) => s.itemIds.length).length,
        skipped: out.skipped.length, skipped_rows: out.skipped.slice(0, 25), check: out.check.slice(0, 25), columns: out.columns, day_first: out.day_first, decimal_comma: out.decimal_comma,
        sample: out.services.concat(out.fuel).slice(0, 5).map((r) => ({ date: r.date, odometer: r.odometer, title: r.title || '', volume: r.volume, cost_cents: r.cost_cents })),
        from: out.services.concat(out.fuel).map((r) => r.date).sort()[0] || null,
        to: out.services.concat(out.fuel).map((r) => r.date).sort().pop() || null,
      };
    })],
  ];

  return { routes, calendar, hasCalendar, dropCalendar };
}

module.exports = { createMore, partsFor, calendarEvents, toIcs, parseCsv, readDate, readHistory };
