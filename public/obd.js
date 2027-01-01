'use strict';
// OBD dongle screens: the glovebox section, TRIPS, and the dongle list under OPTIONS.
// app.js hands in its helpers and merges the view it gets back.
window.GBObd = (c) => {
  const { h, api, act, go, S, vehicle, unitOf, mi, plural, head, field, inp, formData, dangerBtn, snd, toast, can, load, secret } = c;

  const pad = (n) => String(n).padStart(2, '0');
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const clock = (d) => `${d.getHours() % 12 || 12}:${pad(d.getMinutes())}${d.getHours() < 12 ? 'AM' : 'PM'}`;
  const when = (iso) => { const d = new Date(iso); return `${MON[d.getMonth()]} ${d.getDate()} ${clock(d)}`; };
  const about = (x, iso) => (x.approx ? 'ABOUT ' : '') + when(iso);
  const mins = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} MIN` : `${Math.floor(s / 3600)} HR ${Math.round((s % 3600) / 60)} MIN`);
  const words = (k) => k.replace(/_/g, ' ').toUpperCase();
  const speed = (v) => (v.unit === 'km' ? 'KM/H' : 'MPH');
  const dist = (v) => (v.unit === 'km' ? 'KM' : 'MI');

  const FREEZE = { speed_kmh: ['SPEED', 'KM/H'], rpm: ['RPM', ''], load: ['LOAD', '%'], throttle: ['THROTTLE', '%'], maf: ['AIRFLOW', 'G/S'], coolant_c: ['COOLANT', 'C'], intake_c: ['INTAKE', 'C'], stft: ['SHORT FUEL TRIM', '%'], ltft: ['LONG FUEL TRIM', '%'], volts: ['VOLTS', ''], fuel_level: ['FUEL', '%'], gearbox_c: ['TRANSMISSION', 'C'], oil_c: ['ENGINE OIL', 'C'], catalyst_c: ['CATALYST', 'C'], gear: ['GEAR', ''] };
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

  // While the dongle is at it, look again now and then. Not while someone is typing, and not in a hidden tab.
  let timer;
  function watch(v) {
    clearTimeout(timer);
    const r = v.obd.requests, active = Object.values(r).filter((x) => x.status === 'waiting' || x.status === 'taken');
    if (!active.length) return;
    timer = setTimeout(async () => {
      if (S.view !== 'glovebox') return;
      if (!document.hidden && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) await load().catch(() => {});
      if (S.view !== 'glovebox') return;
      const now = vehicle();
      if (now?.id === v.id && now.obd && JSON.stringify(now.obd) !== JSON.stringify(v.obd)) c.render(); else watch(v);
    }, active.some((x) => x.status === 'taken') ? 5000 : 15000);
  }

  const START = 'Start the engine at home and leave it standing. The dongle picks this up within a minute.';
  const REQUESTS = {
    read: {
      title: 'READ THE CAR NOW',
      waiting: ['soon', 'WAITING', `${START} Any drive answers it too.`], taken: ['soon', 'READING', 'The dongle has it. Leave the engine running.'],
      done: ['ok', 'DONE', ''], expired: ['unknown', 'NO ANSWER', 'The dongle did not come by.'],
    },
    clear: {
      title: 'CLEAR CODES',
      waiting: ['soon', 'WAITING', `1. ${START} 2. Come back here for the next step. This is dropped after an hour.`],
      taken: ['soon', 'YOUR TURN', 'Switch the car off completely, wait 15 seconds, then switch the ignition back on without starting it, within 3 minutes. Stay in reach of home Wi-Fi. Do not drive off first: that calls it off until the car stands at home again.'],
      cleared: ['ok', 'CLEARED', 'If a code comes back, the fault is still there.'],
      refused: ['overdue', 'REFUSED', 'The car would not clear its codes. A scan tool may still manage it.'],
      expired: ['unknown', 'NOT CLEARED', 'An hour went by. Ask again when you are at the car.'],
    },
  };
  function requests(v) {
    const o = v.obd, owner = v.role === 'owner', url = `/api/vehicles/${v.id}/obd/requests`, out = [];
    const ask = async (what) => {
      // Nothing visible happens until the car is next running, so say so.
      if (await act(() => api('POST', url, { do: what })) && what === 'read') toast('ASKED THE DONGLE. IT ANSWERS NEXT TIME THE CAR IS ON.');
    };
    for (const what of ['read', 'clear']) {
      const r = o.requests[what], text = r && REQUESTS[what][r.status];
      const busy = r?.status === 'waiting' || r?.status === 'taken', allowed = what === 'clear' ? owner : can(v, 'meter');
      if (what === 'clear' && !o.codes.length && !text) continue;
      if (!allowed && !text) continue;
      const button = !allowed ? null
        : busy ? h('button', { type: 'button', class: 'btn', text: 'CANCEL', onclick: () => act(() => api('DELETE', `${url}/${what}`)) })
        : what === 'read' ? h('button', { type: 'button', class: 'btn', text: 'READ', onclick: () => ask(what) })
        : o.codes.length ? dangerBtn('CLEAR', () => ask(what)) : null;
      out.push(h('li', { class: 'card' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: REQUESTS[what].title }), text ? h('span', { class: 'badge ' + text[0], text: text[1] }) : null),
        text?.[2] ? h('div', { class: 'card-detail', text: text[2] }) : null,
        text && !busy ? h('div', { class: 'card-meta', text: when(r.at) }) : null,
        what === 'clear' && !busy && o.codes.length ? h('div', { class: 'card-detail', text: 'Turns the check engine light off. It does not fix anything, and the emissions self-tests start over, so not right before a test. GarageBoy keeps the codes under PAST CODES.' }) : null,
        button ? h('div', { class: 'card-actions' }, button) : null));
    }
    watch(v);
    return out.length ? h('ul', { class: 'cards' }, out) : null;
  }

  const section = (v) => {
    const o = v.obd, u = unitOf(v), owner = v.role === 'owner';
    if (v.type === 'boat' || (!o && !S.state.obd.devices.length)) return null;
    const box = (...kids) => h('div', { id: 'sec-obd' }, h('h3', { text: 'OBD DONGLE' }), ...kids);
    if (!o?.last_sync) {
      return box(h('p', { class: 'notes', text: v.vin ? 'Nothing received for this vehicle yet. It shows up after the first drive with the dongle plugged in.' : 'Add the VIN to this vehicle and the dongle will find it by itself.' }));
    }

    const cards = [];
    if (o.held) {
      const answer = (accept) => act(() => api('POST', `/api/vehicles/${v.id}/obd/held`, { accept }));
      cards.push(h('li', { class: 'card q-soon' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: `${mi(o.held.value)} ${u.U}?` }), h('span', { class: 'badge soon', text: 'NOT USED' })),
        h('div', { class: 'card-detail', text: `The dongle's reading looks wrong: ${o.held.reason}.${o.held.kind === 'jump' ? '' : ` If the dongle is right, delete the bad reading on the ${u.METER} screen.`}` }),
        h('div', { class: 'card-actions' },
          o.held.kind === 'jump' ? h('button', { type: 'button', class: 'btn primary', text: "IT'S RIGHT", onclick: () => answer(true) }) : null,
          h('button', { type: 'button', class: 'btn', text: 'IGNORE', onclick: () => answer(false) }))));
    }
    for (const x of o.codes) {
      const stored = x.state === 'stored';
      cards.push(h('li', { class: 'card ' + (stored ? 'q-overdue' : 'q-soon') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: x.code }), h('span', { class: 'badge ' + (stored ? 'overdue' : 'soon'), text: stored ? 'ACTIVE' : 'PENDING' })),
        x.text ? h('div', { class: 'card-detail', text: x.text }) : null,
        h('p', { class: 'notes', text: stored
          ? 'What to do: the car has confirmed this fault. Have it looked at soon. If the check engine light is flashing, stop driving.'
          : 'What to do: nothing yet. The car saw this once and is watching. It becomes ACTIVE if it happens again, or drops off by itself.' }),
        h('div', { class: 'card-meta', text: `SINCE ${when(x.first_at)}` }),
        x.freeze ? h('details', {}, h('summary', { text: 'WHEN IT HAPPENED' }), h('p', { text: freezeText(x.freeze, v) })) : null,
        S.state.features.codes ? h('div', { class: 'card-actions' }, h('button', { type: 'button', class: 'btn', text: 'WHAT DOES IT MEAN?', 'aria-label': `What does ${x.code} mean?`,
          onclick: () => { document.getElementById('sec-codes')?.scrollIntoView({ block: 'start' }); document.querySelector('#code-form button[type=submit]')?.focus({ preventScroll: true }); } })) : null));
    }
    const { tires, tank, misfires, since_oil_reset: oil, climate, permanent, light_on: light } = o.extra || {};
    if (permanent?.codes.length) {
      cards.push(h('li', { class: 'card q-soon' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'PERMANENT CODES' }), h('span', { class: 'badge soon', text: 'CAR STILL CHECKING' })),
        permanent.codes.map((x) => h('div', { class: 'card-detail', text: x.code + (x.text ? `: ${x.text}` : '') })),
        h('div', { class: 'card-meta', text: 'NO TOOL CAN CLEAR THESE. THE CAR DROPS THEM ITSELF ONCE ITS OWN TEST SAYS THE FAULT IS FIXED.' })));
    }
    if (o.battery) {
      const volts = [o.battery.rest != null ? `${o.battery.rest} V AT REST` : null, o.battery.running != null ? `${o.battery.running} V RUNNING` : null].filter(Boolean).join(' / ');
      cards.push(h('li', { class: 'card' + (o.battery.low ? ' q-soon' : '') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'BATTERY' }), h('span', { class: 'badge ' + (o.battery.low ? 'soon' : 'ok'), text: o.battery.low ? 'WEAK' : 'OK' })),
        h('div', { class: 'card-detail', text: volts })));
    }
    if (tires) {
      cards.push(h('li', { class: 'card' + (tires.low ? ' q-soon' : '') },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'TIRES' }), h('span', { class: 'badge ' + (tires.low ? 'soon' : 'ok'), text: tires.low ? 'LOW' : 'OK' })),
        h('div', { class: 'card-detail', text: `${tires.list.map((x) => (x ? x.pressure + (x.low ? ' (LOW)' : '') : '?')).join(' / ')} ${tires.unit}` }),
        tires.temps ? h('div', { class: 'card-detail', text: `${tires.temps.map((x) => x ?? '?').join(' / ')} ${v.unit === 'km' ? 'C' : 'F'}` }) : null,
        h('div', { class: 'card-meta', text: `${when(tires.at)}. NOT IN WHEEL ORDER.` })));
    }
    if (tank || oil) {
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-title', text: 'FUEL AND OIL' }),
        tank ? h('div', { class: 'card-detail', text: `${tank.amount} ${v.unit === 'km' ? 'L' : 'GAL'} IN THE TANK, ${when(tank.at)}` }) : null,
        oil ? h('div', { class: 'card-detail', text: `ABOUT ${mi(oil.distance)} ${dist(v)} SINCE THE OIL REMINDER WAS RESET` }) : null));
    }
    if (climate) {
      const deg = v.unit === 'km' ? 'C' : 'F';
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-title', text: 'CLIMATE' }),
        h('div', { class: 'card-detail', text: [climate.outside != null ? `OUTSIDE ${climate.outside} ${deg}` : null, climate.cabin != null ? `CABIN ${climate.cabin} ${deg}` : null,
          climate.ac != null ? `A/C PRESSURE ${climate.ac} ${v.unit === 'km' ? 'KPA' : 'PSI'}` : null].filter(Boolean).join(' / ') }),
        h('div', { class: 'card-meta', text: when(climate.at) })));
    }
    if (misfires?.counts.some((n) => n > 0) || misfires?.ten?.some((n) => n > 0)) {
      cards.push(h('li', { class: 'card' },
        h('div', { class: 'card-title', text: 'MISFIRES COUNTED' }),
        h('div', { class: 'card-detail', text: misfires.counts.map((n, i) => `CYL ${i + 1}: ${n ?? '?'}`).join(' / ') }),
        misfires.ten ? h('div', { class: 'card-detail', text: `TEN-DRIVE AVERAGE: ${misfires.ten.map((n) => n ?? '?').join(' / ')}` }) : null,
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
        field(`ODOMETER NOW (${u.U})`, inp('miles', '', { inputmode: u.mode, required: true }), 'This vehicle reports distance driven, not its odometer. Enter the number on the dash once, before the next drive, and the dongle counts from there. Clearing codes with another tool means doing this again.'),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'START COUNTING' })));
      start.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (await act(() => api('POST', `/api/vehicles/${v.id}/obd/start`, formData(start)))) snd.ok();
      });
    }

    return box(
      h('p', { class: 'card-meta', text: `LAST SYNC ${when(o.last_sync)}. ${o.codes.length ? '' : 'NO TROUBLE CODES.'}${light ? ` DRIVEN ${mi(light.distance)} ${dist(v)} WITH THE CHECK ENGINE LIGHT ON.` : ''}` }),
      h('ul', { class: 'cards' }, cards), start, requests(v),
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
            t.gearbox_max != null ? `TRANSMISSION ${t.gearbox_max} ${v.unit === 'km' ? 'C' : 'F'}` : null, t.oil_max != null ? `OIL ${t.oil_max} ${v.unit === 'km' ? 'C' : 'F'}` : null, t.catalyst_max != null ? `CATALYST ${mi(t.catalyst_max)} ${v.unit === 'km' ? 'C' : 'F'}` : null].filter(Boolean).join(' / ') })))),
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
      h('p', { class: 'hint', text: 'Each dongle gets its own key. It can only send reports and fetch what you ask of it, and it finds the vehicle by VIN.' }),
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
      S.dongleToken ? secret(S.dongleToken) : null,
      h('div', { class: 'share-row' }, name, h('button', { type: 'button', class: 'btn', text: 'ADD DONGLE', onclick: async () => {
        const out = await act(() => api('POST', '/api/obd/devices', { name: name.value }));
        if (out) { S.dongleToken = out.token; snd.ok(); c.render(); }
      } })),
    );
  }

  // ---- WHAT DO THESE CODES MEAN -------------------------------------------------
  // Only when the server has it set up (features.codes). Codes from the dongle are filled in; any others can be
  // typed from a code reader. The answer is kept here while the page is open, so it survives a redraw.
  const explained = new Map(); // vehicle id -> { codes, symptoms, answer }
  const URGENCY = { stop: ['overdue', 'STOP DRIVING'], soon: ['soon', 'LOOK AT IT SOON'], watch: ['ok', 'KEEP AN EYE ON IT'] };

  function answerView(a) {
    const [cls, label] = URGENCY[a.urgency] || URGENCY.soon;
    return h('ul', { class: 'cards' },
      h('li', { class: 'card q-' + cls },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: 'WHAT IS GOING ON' }), h('span', { class: 'badge ' + cls, text: label })),
        h('p', { class: 'notes', text: a.summary }),
        a.urgency_why ? h('p', { class: 'notes', text: a.urgency_why }) : null,
        a.first_checks.length ? h('div', {}, h('div', { class: 'card-meta', text: 'CHECK THESE FIRST' }), h('ul', { class: 'code-list' }, a.first_checks.map((t) => h('li', { text: t })))) : null),
      a.codes.map((x) => h('li', { class: 'card' },
        h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: x.code }), x.known ? null : h('span', { class: 'badge unknown', text: 'MAKER-SPECIFIC' })),
        h('p', { class: 'notes', text: x.meaning }),
        x.causes.length ? h('div', {}, h('div', { class: 'card-meta', text: 'LIKELY CAUSES, MOST LIKELY FIRST' }),
          h('ol', { class: 'code-list' }, x.causes.map((k) => h('li', {},
            h('strong', { text: k.cause }), ' ', h('span', { class: 'badge ' + (k.who === 'diy' ? 'ok' : 'soon'), text: k.who === 'diy' ? 'DIY' : 'SHOP' }),
            k.fix ? h('div', { text: k.fix }) : null)))) : null)),
    );
  }

  const codeSection = (v) => {
    if (!S.state.features.codes || v.type === 'boat') return null;
    const found = (v.obd?.codes || []).map((x) => x.code);
    const last = explained.get(v.id);
    const form = h('form', { class: 'form', id: 'code-form' },
      field('CODES', inp('codes', last?.codes ?? found.join(' '), { required: true, maxlength: 80, placeholder: 'P0420', autocapitalize: 'characters', spellcheck: 'false' }),
        found.length ? "The dongle's codes are filled in. Add any others from a code reader, with a space between." : 'From any code reader, or the printout a parts store gives you. Up to 8, with a space between.'),
      field('WHAT IS IT DOING? (OPTIONAL)', h('textarea', { name: 'symptoms', rows: '2', maxlength: '500', placeholder: 'ROUGH IDLE WHEN COLD' }, last?.symptoms || '')),
      h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: last ? 'EXPLAIN AGAIN' : 'EXPLAIN' })));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(form);
      toast('LOOKING THESE UP...');
      S.at = 'code-answer';
      const answer = await act(async () => {
        const a = await api('POST', `/api/vehicles/${v.id}/codes/explain`, { codes: d.codes, symptoms: d.symptoms });
        explained.set(v.id, { codes: a.codes.map((x) => x.code).join(' '), symptoms: d.symptoms, answer: a });
        return a;
      });
      if (answer) snd.ok(); else S.at = null;
    });
    return h('div', { id: 'sec-codes' }, h('h3', { text: 'WHAT DO THESE CODES MEAN?' }),
      h('p', { class: 'hint', text: 'Trouble codes in plain words, with likely causes for this vehicle. Written by Claude, an AI service run by Anthropic: the codes, what you type here, the year, make, model and meter reading, the dongle\'s readings for a code and what your last few service records were for are sent. Not the name, VIN or plate.' }),
      form,
      h('div', { id: 'code-answer', 'aria-live': 'polite' }, last ? answerView(last.answer) : null,
        last ? h('p', { class: 'hint', text: 'A code says what the car noticed, not which part failed, and this explanation can be wrong. Use it to know what to ask and where to look first, not as a diagnosis.' }) : null));
  };

  /** How many things in the glovebox section want attention. */
  const alerts = (v) => (v.obd ? v.obd.codes.filter((x) => x.state === 'stored').length + (v.obd.battery?.low ? 1 : 0) + (v.obd.extra?.tires?.low ? 1 : 0) + (v.obd.held ? 1 : 0) + (v.obd.needs_start ? 1 : 0) : 0);
  /** The dongle keeps the meter up to date, so an old reading just means the car has been parked. */
  const keepsMeter = (v) => !!v.obd?.last_sync && !v.obd.needs_start && !v.obd.held && !!v.obd.meter_source && Date.now() - Date.parse(v.obd.last_sync) < 30 * 864e5;

  return { views, section, codeSection, options, alerts, keepsMeter };
};
