'use strict';
// A pretend car and a pretend OBD dongle, for testing GarageBoy without hardware.
//
//   node dev/sim-dongle.js --token gbd_... [--url http://localhost:7284] [--vin ...]
//     --trips 3            how many drives, one a day, ending today
//     --odometer 58300     the car's odometer in miles before the first drive
//     --fault misfire      misfire | overheat | voltage, on the last drive
//     --weak-battery       battery rests at 11.9 V
//     --rav4               a 2013 RAV4: Toyota's own readings as well, and no PID A6
//     --low-tire           with --rav4, one tire is losing air
//     --no-odometer        the car does not answer PID A6 (distance since codes cleared only)
//     --no-clock           the dongle lost its clock
//     --obey               then do what was asked on the website: read again, clear the codes
//     --lost-ack           the first answer from the server gets lost, so everything is sent twice
//
// SimCar answers requests with the raw bytes a real car would (SAE J1979 over CAN, after
// ISO-TP reassembly). SimDongle does what the firmware has to do: ask which PIDs exist,
// decode, sample once a second, keep two minutes of history, record around a fault, queue
// everything, and forget a record only once the server has answered for it.
// Time is simulated, so an hour's drive takes milliseconds.

const crypto = require('node:crypto');

const KM_PER_MI = 1.609344;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const u16 = (n) => { const x = clamp(Math.round(n), 0, 0xffff); return [x >> 8, x & 0xff]; };

// ---- the car ----------------------------------------------------------------

class SimCar {
  constructor({ vin = 'JTMS1M00000000001', odometerKm = 93800, sinceClearKm = 4200, hasOdometer = true, restVolts = 12.6, rav4 = false, lowTire = false } = {}) {
    if (rav4) { vin = '2T3DFREV0DW000001'; hasOdometer = false; }
    Object.assign(this, { vin, odometerKm, sinceClearKm, hasOdometer, restVolts, rav4, lowTire });
    this.running = false;
    this.speed = 0; this.rpm = 0; this.coolant = 15; this.volts = restVolts; this.fuel = 70;
    this.stored = []; this.pending = []; this.permanent = []; this.freeze = null; this.misfires = 0;
    this.incomplete = 0b00000100; // EVAP still running, as is common
  }

  ignition() { this.running = true; this.speed = 0; this.rpm = 0; } // on, engine off
  start() { this.running = true; this.volts = 14.2; }
  stop() { this.running = false; this.speed = 0; this.rpm = 0; this.volts = this.restVolts; }

  /** One second of driving. */
  step(speed) {
    this.speed = speed;
    this.rpm = speed ? 1100 + speed * 14 : 750;
    this.coolant += ((this.overheating ? 125 : 90) - this.coolant) / (this.overheating ? 60 : 240);
    this.volts = this.chargingFault ? Math.max(11.2, this.volts - 0.05) : 14.2;
    this.odometerKm += speed / 3600;
    this.sinceClearKm += speed / 3600;
    this.fuel -= 0.0005;
  }

  setCode(code) {
    if (this.stored.includes(code)) return;
    this.stored.push(code);
    this.permanent.push(code); // outlives clearing
    if (code === 'P0301') this.misfires = 240;
    this.freeze = { code, pids: Object.fromEntries([0x04, 0x05, 0x0c, 0x0d].map((p) => [p, this.live(p)])) };
  }
  clearCodes() { this.stored = []; this.pending = []; this.freeze = null; this.sinceClearKm = 0; this.incomplete = 0b11100101; }

  live(pid) {
    const load = this.speed ? 35 : 18;
    switch (pid) {
      case 0x01: return [(this.stored.length ? 0x80 : 0) | this.stored.length, 0b00000111, 0b11100101, this.incomplete];
      case 0x04: return [Math.round((load * 255) / 100)];
      case 0x05: return [clamp(Math.round(this.coolant) + 40, 0, 255)];
      case 0x06: return [128 + 3];
      case 0x07: return [128 + 5];
      case 0x0c: return u16(this.rpm * 4);
      case 0x0d: return [clamp(Math.round(this.speed), 0, 255)];
      case 0x0f: return [25 + 40];
      case 0x10: return u16((this.speed ? 4 + this.speed * 0.13 : 2.5) * 100);
      case 0x11: return [Math.round(((this.speed ? 22 : 14) * 255) / 100)];
      case 0x21: return u16(this.stored.length ? 64 : 0);
      case 0x3c: return u16((this.speed ? 620 : 450) * 10 + 400);
      case 0x2f: return [Math.round((this.fuel * 255) / 100)];
      case 0x31: return u16(Math.min(65535, Math.floor(this.sinceClearKm)));
      case 0xa6: { const b = Buffer.alloc(4); b.writeUInt32BE(Math.floor(this.odometerKm * 10)); return this.hasOdometer ? [...b] : null; }
      default: return null;
    }
  }

  /** Bitmap of supported PIDs base+1 .. base+32; the last bit says whether the next block exists. */
  supported(base) {
    let bits = 0;
    for (let i = 1; i <= 32; i++) {
      const pid = base + i;
      const has = i === 32 ? pid <= 0xa0 && (this.hasOdometer || pid <= 0x20) : this.live(pid) != null;
      if (has) bits |= 1 << (32 - i);
    }
    const b = Buffer.alloc(4);
    b.writeUInt32BE(bits >>> 0);
    return [...b];
  }

  /** Service 21 as the firmware uses it. Which control unit answers is left out here. */
  toyota(id) {
    const km = Math.floor(this.odometerKm);
    const data = {
      0x28: [km >> 16, (km >> 8) & 255, km & 255],
      0x29: [Math.round(this.fuel * 1.2)],
      0x30: [0xad, 0xab, 0xa9, this.lowTire ? 0x80 : 0xaf, 0],
      0x45: [1, 0, 0, this.stored.includes('P0301') ? 23 : 0, 0, 0, 0, 0, 0, 0, 0x76],
      0x21: [0x74], 0x22: [0x5b], 0x53: [0x43], // cabin, outside, refrigerant
      0x51: [0, 0, 0, 0, 0, 0, 0, 0, 0, clamp(Math.round(this.coolant) + 37, 0, 255)],
      0x82: u16((this.coolant - 8 + 40) * 256),
    }[id];
    return data ? [0x61, id, ...data] : null;
  }

  /** [mode, pid] in, reply bytes out, or null when nothing answers. */
  request(mode, pid) {
    if (!this.running) return null;
    if (mode === 0x21) return this.rav4 ? this.toyota(pid) : null;
    const dtc = (code) => [('PCBU'.indexOf(code[0]) << 6) | (Number(code[1]) << 4) | parseInt(code[2], 16), parseInt(code.slice(3), 16)];
    if (mode === 0x01) {
      const data = pid % 0x20 === 0 ? this.supported(pid) : this.live(pid);
      return data && [0x41, pid, ...data];
    }
    if (mode === 0x02) {
      if (pid === 0x02) return [0x42, 0x02, 0x00, ...(this.freeze ? dtc(this.freeze.code) : [0, 0])];
      const data = this.freeze?.pids[pid];
      return data ? [0x42, pid, 0x00, ...data] : null;
    }
    if (mode === 0x03) return [0x43, this.stored.length, ...this.stored.flatMap(dtc)];
    if (mode === 0x0a) return [0x4a, this.permanent.length, ...this.permanent.flatMap(dtc)];
    if (mode === 0x06 && pid >= 0xa2 && pid <= 0xa5) {
      const n = pid === 0xa2 ? this.misfires : 0;
      return [0x46, pid, 0x0b, 0x24, ...u16(n / 10), 0, 0, 0xff, 0xff, pid, 0x0c, 0x24, ...u16(n), 0, 0, 0xff, 0xff];
    }
    if (mode === 0x07) return [0x47, this.pending.length, ...this.pending.flatMap(dtc)];
    if (mode === 0x04) { if (this.rpm) return [0x7f, 0x04, 0x22]; this.clearCodes(); return [0x44]; } // not with the engine running
    if (mode === 0x09 && pid === 0x02) return [0x49, 0x02, 0x01, ...Buffer.from(this.vin, 'ascii')];
    return null;
  }
}

// ---- decoding (SAE J1979) ---------------------------------------------------

const DECODE = {
  0x04: ['load', (d) => (d[0] * 100) / 255],
  0x05: ['coolant_c', (d) => d[0] - 40],
  0x06: ['stft', (d) => ((d[0] - 128) * 100) / 128],
  0x07: ['ltft', (d) => ((d[0] - 128) * 100) / 128],
  0x0c: ['rpm', (d) => (d[0] * 256 + d[1]) / 4],
  0x0d: ['speed_kmh', (d) => d[0]],
  0x0f: ['intake_c', (d) => d[0] - 40],
  0x10: ['maf', (d) => (d[0] * 256 + d[1]) / 100],
  0x11: ['throttle', (d) => (d[0] * 100) / 255],
  0x2f: ['fuel_level', (d) => (d[0] * 100) / 255],
};
const EVERY_SECOND = [0x0d, 0x0c, 0x04, 0x11, 0x10];
const EVERY_10S = [0x05, 0x0f, 0x06, 0x07];
const FIELDS = ['t', 'speed_kmh', 'rpm', 'load', 'throttle', 'maf', 'coolant_c', 'intake_c', 'stft', 'ltft', 'volts', 'fuel_level'];

const SPARK = ['catalyst', 'heated_catalyst', 'evap', 'secondary_air', null, 'o2_sensor', 'o2_heater', 'egr'];
const DIESEL = ['nmhc_catalyst', 'nox', null, 'boost', null, 'exhaust_sensor', 'pm_filter', 'egr'];

/** PID 01 -> { mil, monitors: { name: true when finished } }, listing only the monitors this car has. */
function decodeReadiness([a, b, c, d]) {
  const monitors = {};
  ['misfire', 'fuel_system', 'components'].forEach((name, i) => { if (b & (1 << i)) monitors[name] = !(b & (1 << (i + 4))); });
  (b & 0x08 ? DIESEL : SPARK).forEach((name, i) => { if (name && c & (1 << i)) monitors[name] = !(d & (1 << i)); });
  return { mil: !!(a & 0x80), monitors };
}
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const decodeDtc = (hi, lo) => 'PCBU'[hi >> 6] + ((hi >> 4) & 3) + (hi & 15).toString(16).toUpperCase() + hex2(lo);

// ---- the dongle -------------------------------------------------------------

const PRE_S = 120, POST_S = 60, BATCH = 20;
const OVERHEAT_C = 115, LOW_RUNNING_V = 11.8;
// Grams of air to litres of petrol: 14.7:1 by mass, 745 g per litre.
const MAF_TO_LPS = 1 / (14.7 * 745);
const r1 = (n) => Math.round(n * 10) / 10;

class SimDongle {
  constructor({ car, url = '', token = '', fetch: doFetch = fetch, now = Date.now(), clock = true }) {
    Object.assign(this, { car, url, token, fetch: doFetch, now, clock });
    this.queue = [];
    this.commands = [];
    this.pids = null;
  }

  stamp() { return this.clock ? new Date(this.now).toISOString() : null; }
  add(kind, body) { this.queue.push({ id: crypto.randomUUID(), kind, vin: this.vin, at: this.stamp(), ...body }); }

  read(pid) {
    if (this.pids && !this.pids.has(pid)) return null;
    const r = this.car.request(0x01, pid);
    return r && r[0] === 0x41 && r[1] === pid ? r.slice(2) : null;
  }
  discover() {
    this.pids = null;
    const found = new Set([0x00]);
    for (let base = 0; base <= 0xe0; base += 0x20) {
      const map = this.read(base);
      if (!map) break;
      const bits = Buffer.from(map).readUInt32BE(0);
      for (let i = 1; i <= 32; i++) if (bits & (1 << (32 - i))) found.add(base + i);
      if (!(bits & 1)) break;
    }
    this.pids = found;
  }
  readCodes(mode) {
    const r = this.car.request(mode);
    if (!r) return [];
    return Array.from({ length: r[1] }, (x, i) => decodeDtc(r[2 + i * 2], r[3 + i * 2]));
  }
  readFreeze() {
    const r = this.car.request(0x02, 0x02);
    if (!r || !(r[3] || r[4])) return null;
    const values = {};
    for (const [pid, [name, fn]] of Object.entries(DECODE)) {
      const f = this.car.request(0x02, Number(pid));
      if (f) values[name] = r1(fn(f.slice(3)));
    }
    return { code: decodeDtc(r[3], r[4]), values };
  }

  /**
   * One drive. speeds: km/h for each second. onSecond(i, car) can break things on the way.
   */
  drive(speeds, onSecond = () => {}) {
    const { car } = this;
    const rest = car.volts; // measured before the engine starts
    car.start();
    this.discover();
    const v = car.request(0x09, 0x02);
    this.vin = v ? Buffer.from(v.slice(3)).toString('ascii') : null;
    this.live = {};
    this.ring = [];
    this.recording = null;
    this.known = new Set(this.readCodes(0x03)); // codes from before are not news
    this.fired = new Set();
    const trip = { duration: 0, distance: 0, idle: 0, max: 0, fuel: 0, coolant: null };
    let run = null;

    speeds.forEach((speed, i) => {
      this.now += 1000;
      car.step(speed);
      onSecond(i, car);
      this.sample(i);
      const s = this.live;
      trip.duration++;
      trip.distance += (s.speed_kmh || 0) / 3600;
      if (!s.speed_kmh) trip.idle++;
      trip.max = Math.max(trip.max, s.speed_kmh || 0);
      trip.fuel += (s.maf || 0) * MAF_TO_LPS;
      if (s.coolant_c != null) trip.coolant = Math.max(trip.coolant ?? -40, s.coolant_c);
      const cat = this.read(0x3c);
      if (cat) trip.catalyst = Math.max(trip.catalyst ?? -40, (cat[0] * 256 + cat[1]) / 10 - 40);
      const atf = car.request(0x21, 0x82), oil = car.request(0x21, 0x51);
      if (atf) trip.gearbox = Math.max(trip.gearbox ?? -40, Math.round(atf[2] + atf[3] / 256 - 40));
      if (oil) trip.oil = Math.max(trip.oil ?? -40, oil[11] - 40);
      run = s.volts;
    });

    this.endRecording();
    const tank = this.check(rest, run);
    this.add('trip', {
      duration_s: trip.duration, distance_km: Math.round(trip.distance * 100) / 100, idle_s: trip.idle, max_kmh: trip.max,
      fuel_l: this.pids.has(0x10) ? Math.round(trip.fuel * 100) / 100 : null, coolant_max_c: trip.coolant, catalyst_max_c: trip.catalyst ?? null,
      ...(tank ? { gearbox_max_c: trip.gearbox, oil_max_c: trip.oil } : {}),
    });
    car.stop();
  }

  /** What newer cars offer by the standard: misfire counts, permanent codes, distance with the light on. */
  standardExtra() {
    const out = {}, light = this.read(0x21), permanent = this.car.request(0x0a);
    const tests = [0xa2, 0xa3, 0xa4, 0xa5].map((m) => this.car.request(0x06, m));
    const count = (r, tid) => { for (let i = 1; i + 9 <= r.length; i += 9) if (r[i + 1] === tid && r[i + 2] === 0x24) return r[i + 3] * 256 + r[i + 4]; return null; };
    if (tests.every(Boolean)) { out.misfires = tests.map((r) => count(r, 0x0c)); out.misfires_ten = tests.map((r) => count(r, 0x0b)); }
    if (light) out.light_km = light[0] * 256 + light[1];
    if (permanent) out.permanent = Array.from({ length: permanent[1] }, (x, i) => decodeDtc(permanent[2 + i * 2], permanent[3 + i * 2]));
    return out;
  }

  /** Reads the state of the car into a record. */
  check(rest, run) {
    const { car } = this;
    const odo = this.read(0xa6), since = this.read(0x31), ready = this.read(0x01);
    const own = (id) => car.request(0x21, id)?.slice(2);
    const km = own(0x28), tank = own(0x29), tires = own(0x30);
    const freeze = this.readFreeze();
    const stored = this.readCodes(0x03), pending = this.readCodes(0x07).filter((c) => !stored.includes(c));
    this.add('check', {
      odometer_km: odo ? Buffer.from(odo).readUInt32BE(0) / 10 : km ? km[0] * 65536 + km[1] * 256 + km[2] : null,
      since_clear_km: since ? since[0] * 256 + since[1] : null,
      battery_rest_v: rest == null ? null : r1(rest), battery_run_v: run == null ? null : r1(run),
      readiness: ready ? decodeReadiness(ready) : null,
      codes: [
        ...stored.map((code) => ({ code, state: 'stored', freeze: freeze?.code === code ? freeze.values : null })),
        ...pending.map((code) => ({ code, state: 'pending' })),
      ],
      extra: {
        ...this.standardExtra(),
        ...(tank ? { tank_l: tank[0] / 2, tires_bar: tires.slice(0, 4).map((b) => Math.round((b / 58 - 0.5) * 100) / 100), outside_c: r1(own(0x22)[0] * 0.35 - 23.3), cabin_c: own(0x21)[0] * 0.25 - 6.5, ac_kpa: Math.round(own(0x53)[0] * 14.71 - 456.68) } : {}),
      },
    });
    return tank;
  }

  /** Does what the last answer asked for, parked, with the ignition on and the engine off. */
  obey() {
    const { car } = this;
    car.ignition();
    for (const c of this.commands) {
      this.check(null, null); // for a clear: nothing is lost with the codes
      if (c.do !== 'clear') continue;
      const cleared = car.request(0x04)?.[0] === 0x44, since = this.read(0x31);
      this.add('result', { command: c.id, result: cleared ? 'cleared' : 'refused', since_clear_km: since ? since[0] * 256 + since[1] : null });
      this.check(null, null);
    }
    this.commands = [];
    car.stop();
  }

  sample(i) {
    const poll = (pids) => { for (const p of pids) { const d = this.read(p); if (d) this.live[DECODE[p][0]] = r1(DECODE[p][1](d)); } };
    poll(EVERY_SECOND);
    if (i % 10 === 0) poll(EVERY_10S);
    if (i % 60 === 0) poll([0x2f]);
    this.live.volts = Math.round(this.car.volts * 100) / 100; // the dongle's own measurement, not a PID
    const row = { i, ...this.live };
    this.ring.push(row);
    if (this.ring.length > PRE_S + 1) this.ring.shift();
    if (this.recording) {
      this.recording.rows.push(row);
      if (i - this.recording.zero >= POST_S) this.endRecording();
    }
    if (i % 60 === 0) for (const c of this.readCodes(0x03)) if (!this.known.has(c)) { this.known.add(c); this.trigger('code', c, i); }
    if (this.live.coolant_c >= OVERHEAT_C) this.trigger('overheat', `${this.live.coolant_c} C`, i, true);
    if (this.live.volts < LOW_RUNNING_V) this.trigger('voltage', `${this.live.volts} V`, i, true);
  }
  trigger(reason, detail, i, once = false) {
    if (this.recording || (once && this.fired.has(reason))) return;
    this.fired.add(reason);
    this.recording = { reason, detail, zero: i, at: this.stamp(), rows: [...this.ring] };
  }
  endRecording() {
    const r = this.recording;
    if (!r) return;
    this.recording = null;
    this.add('event', { at: r.at, reason: r.reason, detail: r.detail, fields: FIELDS, rows: r.rows.map((x) => FIELDS.map((f) => (f === 't' ? x.i - r.zero : x[f] ?? null))) });
  }

  /**
   * Home again: send the queue, oldest first. A record leaves the queue only when the server
   * has answered for it by id. No answer, or a 4xx/5xx for the whole request, keeps everything.
   */
  async upload({ loseAnswer = false } = {}) {
    const results = [];
    do {
      const batch = this.queue.slice(0, BATCH);
      const res = await this.fetch(`${this.url}/api/obd/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ v: 1, fw: 'sim-1', vin: this.vin, records: batch }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`server answered ${res.status}: ${body.error || ''}`);
      if (loseAnswer) throw new Error('the answer got lost');
      this.commands = body.commands;
      const done = new Set(body.results.map((r) => r.id));
      const left = this.queue.filter((r) => !done.has(r.id));
      if (batch.length && left.length === this.queue.length) throw new Error('the server did not answer for any record');
      this.queue = left;
      results.push(...body.results);
    } while (this.queue.length);
    return results;
  }
}

/** A plausible drive: pull away, cruise, stop at lights now and then, park. */
function commute(minutes = 20, cruise = 65) {
  return Array.from({ length: minutes * 60 }, (x, i) => {
    const t = i % 300, left = minutes * 60 - i;
    if (i < 20 || left < 20 || t > 270) return 0;
    return Math.round(Math.min(cruise, (t - (i < 300 ? 20 : 0)) * 3, (left - 20) * 3, (271 - t) * 4));
  });
}

const FAULTS = {
  misfire: (i, car) => { if (i === 600) car.setCode('P0301'); },
  overheat: (i, car) => { if (i === 600) car.overheating = true; },
  voltage: (i, car) => { if (i === 600) car.chargingFault = true; },
};

module.exports = { SimCar, SimDongle, commute, FAULTS, decodeReadiness, decodeDtc };

if (require.main === module) {
  const { values: o } = require('node:util').parseArgs({
    options: {
      url: { type: 'string', default: 'http://localhost:7284' }, token: { type: 'string' }, vin: { type: 'string' },
      trips: { type: 'string', default: '3' }, odometer: { type: 'string', default: '58300' }, fault: { type: 'string' },
      'weak-battery': { type: 'boolean' }, 'no-odometer': { type: 'boolean' }, rav4: { type: 'boolean' }, 'low-tire': { type: 'boolean' }, 'no-clock': { type: 'boolean' }, 'lost-ack': { type: 'boolean' }, obey: { type: 'boolean' },
    },
  });
  (async () => {
    if (!o.token) throw new Error('--token is required. Make one in GarageBoy under OPTIONS > OBD DONGLES.');
    if (o.fault && !Object.hasOwn(FAULTS, o.fault)) throw new Error(`--fault is one of ${Object.keys(FAULTS).join(', ')}`);
    const n = Number(o.trips), miles = Number(o.odometer);
    if (!Number.isInteger(n) || n < 1 || n > 365 || !(miles >= 0)) throw new Error('--trips is 1 to 365 and --odometer a number of miles');
    const car = new SimCar({ ...(o.vin ? { vin: o.vin.toUpperCase() } : {}), odometerKm: miles * KM_PER_MI, hasOdometer: !o['no-odometer'], restVolts: o['weak-battery'] ? 11.9 : 12.6, rav4: o.rav4, lowTire: o['low-tire'] });
    const dongle = new SimDongle({ car, url: o.url.replace(/\/+$/, ''), token: o.token, clock: !o['no-clock'] });
    const end = Date.now() - 60 * 1000;
    for (let i = 0; i < n; i++) {
      const drive = commute(15 + (i % 3) * 10);
      dongle.now = end - (n - 1 - i) * 864e5 - drive.length * 1000;
      dongle.drive(drive, i === n - 1 && o.fault ? FAULTS[o.fault] : undefined);
    }
    console.log(`${n} drive${n === 1 ? '' : 's'} in ${car.vin}, ${dongle.queue.length} records waiting, dash reads ${Math.floor(car.odometerKm / KM_PER_MI)} mi`);
    if (o['lost-ack']) await dongle.upload({ loseAnswer: true }).catch((e) => console.log(`first try: ${e.message}, ${dongle.queue.length} records kept`));
    const send = async () => { for (const r of await dongle.upload()) console.log(`${r.id.slice(0, 8)}  ${r.status}${r.error ? `: ${r.error}` : ''}`); };
    await send();
    if (o.obey) {
      console.log(`asked to: ${dongle.commands.map((c) => c.do).join(', ') || 'nothing'}`);
      dongle.now = Date.now();
      dongle.obey();
      await send();
    }
  })().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
