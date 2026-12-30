'use strict';
// OBD dongle screens: the glovebox section, TRIPS, and the dongle list under OPTIONS.
// app.js hands in its helpers and merges the view it gets back.
window.GBObd = (c) => {
  const { h, api, act, go, S, vehicle, unitOf, mi, plural, head, field, inp, formData, dangerBtn, snd, toast } = c;

  const pad = (n) => String(n).padStart(2, '0');
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const clock = (d) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())}${d.getHours() < 12 ? 'AM' : 'PM'}`;
  const when = (iso) => { const d = new Date(iso); return `${MON[d.getMonth()]} ${d.getDate()} ${clock(d)}`; };
  const about = (x, iso) => (x.approx ? 'ABOUT ' : '') + when(iso);
  const mins = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} MIN` : `${Math.floor(s / 3600)} HR ${Math.round((s % 3600) / 60)} MIN`);
  const words = (k) => k.replace(/_/g, ' ').toUpperCase();
  const speed = (v) => (v.unit === 'km' ? 'KM/H' : 'MPH');
  const dist = (v) => (v.unit === 'km' ? 'KM' : 'MI');

  const FREEZE = { speed_kmh: ['SPEED', 'KM/H'], rpm: ['RPM', ''], load: ['LOAD', '%'], throttle: ['THROTTLE', '%'], maf: ['AIRFLOW', 'G/S'], coolant_c: ['COOLANT', 'C'], intake_c: ['INTAKE', 'C'], stft: ['SHORT FUEL TRIM', '%'], ltft: ['LONG FUEL TRIM', '%'], volts: ['VOLTS', ''], fuel_level: ['FUEL', '%'], gearbox_c: ['TRANSMISSION', 'C'], oil_c: ['ENGINE OIL', 'C'] };
  function freezeText(f, v) {
    return Object.entries(f).map(([k, x]) => {
      let [label, unit] = FREEZE[k] || [words(k), ''];
      if (v.unit !== 'km' && unit === 'KM/H') { x = Math.round(x / 1.609344); unit = 'MPH'; }
      if (v.unit !== 'km' && unit === 'C') { x = Math.round(x * 1.8 + 32); unit = 'F'; }
      return `${label} ${mi(x)}${unit === '%' ? '%' : unit ? ' ' + unit : ''}`;
    }).join(' / ');
  }

  const EMISSIONS = {
    ready: ['ok', 'READY', 'EVERY SELF-TEST HAS FINISHED.'],
    probably: ['ok', 'LIKELY READY', ''],
    not_ready: ['soon', 'NOT READY', ''],
    light_on: ['overdue', 'LIGHT ON', 'A CHECK ENGINE LIGHT FAILS THE TEST.'],
  };

  const section = (v) => {
    const o = v.obd, u = unitOf(v), owner = v.role === 'owner';
    if (v.type === 'boat' || (!o && !S.state.obd.devices.length)) return null;
    const box = (...kids) => h('div', {}, h('h3', { text: 'OBD DONGLE' }), ...kids);
    if (!o?.last_sync) {
      return box(h('p', { class: 'notes', text: v.vin ? 'Nothing received for this vehicle yet. It shows up after the first drive with the dongle plugged in.' : 'Add the VIN to this vehicle and the dongle will find it by itself.' }));
    }

    const cards = [];
    if (o.held) {
      const answer = (accept) => act(() => api('POST', `/api/vehicles/${v.id}/obd/held`, { accept }));
      cards.push(h('li', { class: 'card q-soon' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: `${mi(o.held.value)} ${u.U}?` }), h('span', { class: 'badge soon', text: 'NOT USED' })),
        h('div', { class: 'card-detail', text: `The dongle's reading looks wrong: ${o.held.reason}.${o.held.kind === 'jump' ? '' : ' If the dongle is right, delete the bad reading under GARAGE.'}` }),
        h('div', { class: 'card-actions' },
          o.held.kind === 'jump' ? h('button', { type: 'button', class: 'btn primary', text: "IT'S RIGHT", onclick: () => answer(true) }) : null,
          h('button', { type: 'button', class: 'btn', text: 'IGNORE', onclick: () => answer(false) }))));
    }
    for (const x of o.codes) {
      const stored = x.state === 'stored';
      cards.push(h('li', { class: 'card ' + (stored ? 'q-overdue' : 'q-soon') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: x.code }), h('span', { class: 'badge ' + (stored ? 'overdue' : 'soon'), text: stored ? 'STORED' : 'PENDING' })),
        x.text ? h('div', { class: 'card-detail', text: x.text }) : null,
        h('div', { class: 'card-meta', text: `SINCE ${when(x.first_at)}` }),
        x.freeze ? h('details', {}, h('summary', { text: 'WHEN IT HAPPENED' }), h('p', { text: freezeText(x.freeze, v) })) : null));
    }
    if (o.battery) {
      const volts = [o.battery.rest != null ? `${o.battery.rest} V AT REST` : null, o.battery.running != null ? `${o.battery.running} V RUNNING` : null].filter(Boolean).join(' / ');
      cards.push(h('li', { class: 'card' + (o.battery.low ? ' q-soon' : '') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'BATTERY' }), h('span', { class: 'badge ' + (o.battery.low ? 'soon' : 'ok'), text: o.battery.low ? 'WEAK' : 'OK' })),
        h('div', { class: 'card-detail', text: volts })));
    }
    const { tires, tank, misfires, since_oil_reset: oil } = o.extra || {};
    if (tires) {
      cards.push(h('li', { class: 'card' + (tires.low ? ' q-soon' : '') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'TIRES' }), h('span', { class: 'badge ' + (tires.low ? 'soon' : 'ok'), text: tires.low ? 'LOW' : 'OK' })),
        h('div', { class: 'card-detail', text: `${tires.list.map((x) => (x ? x.pressure + (x.low ? ' (LOW)' : '') : '?')).join(' / ')} ${tires.unit}` }),
        h('div', { class: 'card-meta', text: `${when(tires.at)}. NOT IN WHEEL ORDER.` })));
    }
    if (tank || oil) {
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-title', text: 'FUEL AND OIL' }),
        tank ? h('div', { class: 'card-detail', text: `${tank.amount} ${v.unit === 'km' ? 'L' : 'GAL'} IN THE TANK, ${when(tank.at)}` }) : null,
        oil ? h('div', { class: 'card-detail', text: `ABOUT ${mi(oil.distance)} ${dist(v)} SINCE THE OIL REMINDER WAS RESET` }) : null));
    }
    if (misfires?.counts.some((n) => n > 0)) {
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-title', text: 'MISFIRES COUNTED' }),
        h('div', { class: 'card-detail', text: misfires.counts.map((n, i) => `CYL ${i + 1}: ${n ?? '?'}`).join(' / ') }),
        h('div', { class: 'card-meta', text: `${when(misfires.at)}. A FEW ARE NORMAL. ONE CYLINDER FAR AHEAD IS NOT.` })));
    }
    if (o.emissions) {
      const [cls, label, note] = EMISSIONS[o.emissions.status];
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'EMISSIONS TEST' }), h('span', { class: 'badge ' + cls, text: label })),
        note ? h('div', { class: 'card-detail', text: note }) : null,
        o.emissions.not_ready.length ? h('div', { class: 'card-detail', text: `NOT FINISHED: ${o.emissions.not_ready.map(words).join(', ')}` }) : null));
    }

    let start = null;
    if (o.needs_start) {
      start = h('form', { class: 'form' },
        field(`ODOMETER NOW (${u.U})`, inp('miles', '', { inputmode: u.mode, required: true }), 'This vehicle reports distance driven, not its odometer. Enter the number on the dash once, before the next drive, and the dongle counts from there. Clearing codes means doing this again.'),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'START COUNTING' })));
      start.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (await act(() => api('POST', `/api/vehicles/${v.id}/obd/start`, formData(start)))) snd.ok();
      });
    }

    return box(
      h('p', { class: 'card-meta', text: `LAST SYNC ${when(o.last_sync)}. ${o.codes.length ? '' : 'NO TROUBLE CODES.'}` }),
      h('ul', { class: 'cards' }, cards), start,
      o.events.length ? h('div', {}, h('h3', { text: 'RECORDINGS' }), h('p', { class: 'hint', text: 'Second-by-second readings from around a fault, for you or a mechanic.' }),
        h('ul', { class: 'cards' }, o.events.map((e) => h('li', { class: 'card' },
          h('div', { class: 'card-title', text: e.title + (e.detail ? `: ${e.detail}` : '') }), h('div', { class: 'card-meta', text: about(e, e.at) }),
          h('div', { class: 'card-actions' }, h('a', { class: 'btn', href: `/api/obd/events/${e.id}.csv`, download: '', text: 'CSV' }), dangerBtn('DELETE', () => act(() => api('DELETE', `/api/obd/events/${e.id}`)))))))) : null,
      o.cleared.length ? h('details', {}, h('summary', { text: 'PAST CODES' }), o.cleared.map((x) => h('p', { text: `${x.code}${x.text ? ` ${x.text}` : ''}. Gone since ${when(x.cleared_at)}.` }))) : null,
      o.trips_on || o.trip_count || owner ? h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn', text: 'TRIPS', onclick: () => go('trips') })) : null,
    );
  };

  const views = {
    trips() {
      const v = vehicle(), o = v.obd, owner = v.role === 'owner';
      const set = async (trips) => { if (await act(() => api('PUT', `/api/vehicles/${v.id}/obd`, { trips }))) { snd.ok(); toast(trips ? 'TRIPS ON FROM THE NEXT UPLOAD' : 'TRIPS OFF'); } };
      const stat = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value', text: value }));
      const on = !!o?.trips_on, trips = o?.trips || [];
      return h('div', {}, head('TRIPS', 'glovebox'),
        h('div', { class: 'opt-row' }, h('span', { text: 'KEEP TRIPS' }), owner
          ? h('button', { type: 'button', class: 'btn' + (on ? '' : ' primary'), role: 'switch', 'aria-checked': String(on), 'aria-label': 'Keep trips', text: on ? 'ON' : 'OFF', onclick: () => set(!on) })
          : h('span', { text: on ? 'ON' : 'OFF' })),
        h('p', { class: 'hint', text: 'Times, distance and top speed of each drive, never where. Everyone this vehicle is shared with can see them.' }),
        trips.length ? h('div', { class: 'stat-grid' }, stat('LAST 30 DAYS', `${mi(o.month.distance)} ${dist(v)}`), stat('DRIVES', String(o.month.trips))) : null,
        trips.length ? h('h3', { text: 'DRIVES' }) : null,
        trips.length ? null : h('p', { class: 'empty', text: on ? 'NO TRIPS YET.' : 'TRIPS ARE NOT BEING KEPT.' }),
        h('ul', { class: 'cards' }, trips.map((t) => h('li', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: `${mi(t.distance)} ${dist(v)}` }), h('span', { text: mins(t.duration_s) })),
          h('div', { class: 'card-meta', text: `${about(t, t.start_at)} TO ${clock(new Date(t.end_at))}` }),
          h('div', { class: 'card-detail', text: [`AVG ${t.avg_speed} ${speed(v)}`, `TOP ${t.max_speed}`, t.idle_s >= 60 ? `IDLE ${mins(t.idle_s)}` : null, t.fuel != null ? `~${t.fuel} ${v.unit === 'km' ? 'L' : 'GAL'}` : null,
            t.gearbox_max != null ? `TRANSMISSION ${t.gearbox_max} ${v.unit === 'km' ? 'C' : 'F'}` : null, t.oil_max != null ? `OIL ${t.oil_max} ${v.unit === 'km' ? 'C' : 'F'}` : null].filter(Boolean).join(' / ') })))),
        o?.trip_count > trips.length ? h('p', { class: 'hint', text: `Showing the latest ${trips.length} of ${o.trip_count}.` }) : null,
        owner && trips.length ? h('div', { class: 'form-actions' }, dangerBtn('DELETE ALL TRIPS', () => act(() => api('DELETE', `/api/vehicles/${v.id}/trips`)))) : null,
      );
    },
  };

  /** OPTIONS > OBD DONGLES: tokens, and cars a dongle was plugged into that nobody has claimed. */
  function options() {
    const { devices, unclaimed } = S.state.obd;
    const name = h('input', { type: 'text', placeholder: 'NAME', 'aria-label': 'Dongle name', maxlength: 30, autocomplete: 'off' });
    return h('div', {}, h('h3', { text: 'OBD DONGLES' }),
      h('p', { class: 'hint', text: 'Each dongle gets its own key. It can only send reports, and it finds the vehicle by VIN.' }),
      unclaimed.length ? h('ul', { class: 'cards' }, unclaimed.map((x) => {
        const cars = S.state.vehicles.filter((v) => v.role === 'owner' && v.type !== 'boat' && !v.vin);
        const pick = h('select', { 'aria-label': `Which vehicle is ${x.vin}?` }, cars.map((v) => h('option', { value: v.id, text: v.name })));
        return h('li', { class: 'card q-soon' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'WHOSE CAR IS THIS?' }), h('span', { class: 'badge soon', text: 'WAITING' })),
          h('div', { class: 'card-detail', text: x.vin }),
          h('div', { class: 'card-meta', text: `${plural(x.records, 'report').toUpperCase()}, LAST ${when(x.last)}` }),
          cars.length ? null : h('p', { class: 'hint', text: 'Every vehicle you own has a VIN already. Add this one under GARAGE with this VIN and its reports file themselves.' }),
          h('div', { class: 'card-actions' },
            cars.length ? pick : null,
            cars.length ? h('button', { type: 'button', class: 'btn primary', text: "THAT'S IT", onclick: async () => { if (await act(() => api('POST', '/api/obd/claim', { vin: x.vin, vehicle_id: Number(pick.value) }))) { snd.ok(); toast('REPORTS FILED'); } } }) : null,
            dangerBtn('DISCARD', () => act(() => api('DELETE', `/api/obd/unclaimed/${x.vin}`)))));
      })) : null,
      h('ul', { class: 'rows' }, devices.map((d) => h('li', {},
        h('span', { text: `${d.name}: ${d.last_seen ? `LAST SEEN ${when(d.last_seen)}` : 'NOT SEEN YET'}` }),
        dangerBtn('REVOKE', async () => { S.dongleToken = null; await act(() => api('DELETE', `/api/obd/devices/${d.id}`)); })))),
      S.dongleToken ? field('COPY IT NOW. IT IS NOT SHOWN AGAIN.', h('input', { type: 'text', readonly: true, class: 'token', value: S.dongleToken, onfocus: (e) => e.target.select() })) : null,
      h('div', { class: 'share-row' }, name, h('button', { type: 'button', class: 'btn', text: 'ADD DONGLE', onclick: async () => {
        const out = await act(() => api('POST', '/api/obd/devices', { name: name.value }));
        if (out) { S.dongleToken = out.token; snd.ok(); c.render(); }
      } })),
    );
  }

  /** How many things in the glovebox section want attention. */
  const alerts = (v) => (v.obd ? v.obd.codes.filter((x) => x.state === 'stored').length + (v.obd.battery?.low ? 1 : 0) + (v.obd.extra?.tires?.low ? 1 : 0) + (v.obd.held ? 1 : 0) + (v.obd.needs_start ? 1 : 0) : 0);
  /** The dongle keeps the meter up to date, so an old reading just means the car has been parked. */
  const keepsMeter = (v) => !!v.obd?.last_sync && !v.obd.needs_start && !v.obd.held && !!v.obd.meter_source && Date.now() - Date.parse(v.obd.last_sync) < 30 * 864e5;

  return { views, section, options, alerts, keepsMeter };
};
