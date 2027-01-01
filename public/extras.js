'use strict';
// Extra screens: FUEL, GLOVEBOX (renewals, spec sheet, recalls), TROPHIES, and the
// background music. app.js hands in its helpers and merges the views it gets back.
window.GBExtras = (c) => {
  const { h, api, act, go, S, vehicle, unitOf, mi, money, fdate, plural, head, field, inp, formData, dangerBtn, bar, snd, toast, remark, G, meterOk, pager } = c;

  const ECON = { mi: 'MPG', km: 'L/100KM', hr: 'GAL/HR' };
  const econLabel = (v) => ECON[v.unit] || 'MPG';

  // Labels offered for the spec sheet. Values are always yours to fill in.
  const SPEC_LABELS = {
    car: ['OIL TYPE', 'OIL CAPACITY', 'OIL FILTER', 'ENGINE AIR FILTER', 'CABIN AIR FILTER', 'WIPER DRIVER', 'WIPER PASSENGER', 'WIPER REAR',
      'TIRE SIZE', 'TIRE PRESSURE', 'LUG NUT TORQUE', 'BATTERY GROUP', 'SPARK PLUG', 'COOLANT TYPE', 'KEY FOB BATTERY'],
    boat: ['ENGINE OIL TYPE', 'OIL CAPACITY', 'OIL FILTER', 'GEAR LUBE', 'FUEL FILTER', 'SPARK PLUG', 'IMPELLER KIT', 'PROP SIZE', 'ANODE KIT',
      'BATTERY GROUP', 'TRAILER TIRE SIZE', 'TRAILER TIRE PRESSURE', 'HITCH BALL SIZE'],
    offroad: ['ENGINE OIL TYPE', 'OIL CAPACITY', 'OIL FILTER', 'AIR FILTER', 'SPARK PLUG', 'DRIVE BELT', 'TIRE SIZE FRONT', 'TIRE SIZE REAR',
      'TIRE PRESSURE', 'LUG NUT TORQUE', 'GEAR OIL', 'BATTERY'],
  };
  const DATE_NAMES = ['TAG RENEWAL', 'REGISTRATION', 'EMISSIONS TEST', 'INSPECTION', 'INSURANCE', 'WARRANTY ENDS', 'ROADSIDE PLAN', 'TRAILER TAG'];
  const datalist = (id, items) => h('datalist', { id }, items.map((x) => h('option', { value: x })));
  const dayText = (d) => (d.days_left < 0 ? `${plural(-d.days_left, 'day')} ago` : d.days_left === 0 ? 'today' : `in ${plural(d.days_left, 'day')}`);

  const views = {
    fuel() {
      const v = vehicle(), u = unitOf(v), f = v.fuel, vu = f.volume_unit.toUpperCase();
      // S.arg.fuel is a fill-up being corrected; the same form saves it back.
      const old = S.arg?.fuel ? f.entries.find((e) => e.id === S.arg.fuel) : null;
      const form = h('form', { class: 'form', id: 'fuel-form' },
        h('div', { class: 'row2' },
          field('DATE', inp('date', old ? old.date : S.state.today, { type: 'date', required: true, max: S.state.today })),
          field(u.METER, inp('odometer', old ? old.odometer : '', { inputmode: u.mode, required: true, placeholder: v.odometer ? `LAST: ${mi(v.odometer)}` : '' })),
        ),
        h('div', { class: 'row2' },
          field(vu === 'L' ? 'LITERS' : 'GALLONS', inp('volume', old ? old.volume : '', { inputmode: 'decimal', required: true, placeholder: '0.000' })),
          field('TOTAL COST $', inp('cost', old && old.cost_cents ? (old.cost_cents / 100).toFixed(2) : '', { inputmode: 'decimal', placeholder: '0.00' })),
        ),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'full', checked: old ? !!old.full : true }), h('span', { text: 'FILLED THE TANK' })),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: old ? 'SAVE CHANGES' : 'ADD FILL-UP' }),
          old ? h('button', { type: 'button', class: 'btn', text: 'CANCEL', onclick: () => go('fuel', null, true) }) : null),
      );
      const submit = async (sure) => {
        const d = formData(form);
        d.full = !!d.full;
        // A slipped digit here would wreck the odometer, every due date and the economy figures.
        if (!sure && !meterOk(d.odometer, d.date, () => submit(true), { field: form.querySelector('[name=odometer]'), skip: old ? (r) => r.fuel_id === old.id : null })) return;
        if (old) {
          if (await act(() => api('PUT', `/api/fuel/${old.id}`, d))) { snd.ok(); go('fuel', null, true); toast('FILL-UP CORRECTED'); }
          return;
        }
        const out = await act(() => api('POST', `/api/vehicles/${v.id}/fuel`, d));
        if (!out || out.queued) return;
        snd.ok(); toast('FILL-UP LOGGED   +10 XP');
        // Gus has an opinion about the tank you just logged.
        const nv = vehicle(), mine = nv.fuel.entries.find((e) => e.id === out.id), label = econLabel(nv);
        const others = nv.fuel.entries.filter((e) => e.id !== out.id && e.economy != null).map((e) => e.economy);
        const better = (a, b) => (nv.unit === 'mi' ? a > b : a < b);
        if (nv.fuel.entries.length === 1) remark(G.pick(G.FUEL_FIRST, out.id), 'idle');
        else if (mine?.economy != null && others.length >= 2) {
          const avg = Math.round((others.reduce((t, e) => t + e, 0) / others.length) * 10) / 10, vars = { econ: mine.economy, label, avg, name: nv.name };
          if (others.every((e) => better(mine.economy, e))) remark(G.line(G.FUEL_BEST, out.id, vars));
          else if (better(mine.economy, avg * (nv.unit === 'mi' ? 1.07 : 0.93))) remark(G.line(G.FUEL_GOOD, out.id, vars));
          else if (better(avg * (nv.unit === 'mi' ? 0.88 : 1.12), mine.economy)) remark(G.line(G.FUEL_BAD, out.id, vars), 'worried');
        }
      };
      form.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });
      const stat = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value', text: value }));
      return h('div', {}, head('FUEL'),
        h('div', { class: 'stat-grid' },
          stat(`AVERAGE ${econLabel(v)}`, f.average != null ? String(f.average) : '---'),
          stat('FUEL SPENT', money(f.total_cents)),
        ),
        h('h3', { text: old ? `FIX THE FILL-UP OF ${fdate(old.date)}` : 'NEW FILL-UP' }), form,
        h('h3', { text: `FILL-UPS (${f.entries.length})` }),
        f.entries.length ? null : h('p', { class: 'empty', text: `NOTHING YET. ${econLabel(v)} SHOWS UP AFTER TWO FULL TANKS.` }),
        ...pager('fuel', f.entries, (e) => h('li', { class: 'card' },
          h('div', { class: 'card-top' },
            h('span', { class: 'card-title', text: `${mi(e.volume)} ${vu}${e.full ? '' : ' (PARTIAL)'}` }),
            e.economy != null ? h('span', { class: 'badge ok', text: `${e.economy} ${econLabel(v)}` }) : null),
          h('div', { class: 'card-meta', text: [`${fdate(e.date)} @ ${mi(e.odometer)} ${u.U}`, e.cost_cents ? money(e.cost_cents) : null,
            e.cost_cents ? `$${(e.cost_cents / 100 / e.volume).toFixed(3)}/${vu}` : null].filter(Boolean).join(' / ') }),
          h('div', { class: 'card-actions' },
            h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit the fill-up of ${fdate(e.date)}`, onclick: () => go('fuel', { fuel: e.id, at: 'fuel-form' }) }),
            dangerBtn('DELETE', () => act(() => api('DELETE', `/api/fuel/${e.id}`)), `Delete the fill-up of ${fdate(e.date)}`)),
        )),
      );
    },

    glovebox() {
      const v = vehicle();
      const labels = SPEC_LABELS[v.type] || SPEC_LABELS.car;
      const missing = labels.filter((l) => !v.specs.some((s) => s.label === l));
      const noun = [v.year, v.make, v.model].filter(Boolean).join(' ').toUpperCase();

      const renewals = h('div', { id: 'sec-dates' }, h('h3', { text: 'RENEWALS + DATES' }),
        v.dates.length ? null : h('p', { class: 'empty', text: 'TAG, EMISSIONS, INSURANCE... ADD THE DATES YOU DO NOT WANT TO MISS.' }),
        h('ul', { class: 'cards' }, v.dates.map((d) => h('li', { class: 'card q-' + d.status },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: d.name }),
            h('span', { class: 'badge ' + d.status, text: d.status === 'overdue' ? 'OVERDUE' : d.status === 'soon' ? 'DUE SOON' : 'OK' })),
          h('div', { class: 'card-detail', text: `${fdate(d.due_date)} (${dayText(d).toUpperCase()})` }),
          d.repeat_months ? h('div', { class: 'card-meta', text: `REPEATS EVERY ${plural(d.repeat_months, 'MONTH').toUpperCase()}` }) : null,
          d.notes ? h('p', { class: 'notes', text: d.notes }) : null,
          h('div', { class: 'card-actions' },
            h('button', { type: 'button', class: 'btn primary', text: d.repeat_months ? 'RENEWED' : 'DONE!', 'aria-label': d.repeat_months ? `${d.name} renewed, move it to the next date` : `Mark ${d.name} done`, onclick: async () => {
              if (await act(() => api('POST', `/api/dates/${d.id}/done`))) { snd.ok(); toast(d.repeat_months ? `${d.name} MOVED ON ${plural(d.repeat_months, 'MONTH').toUpperCase()}` : `${d.name} DONE`); }
            } }),
            h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit ${d.name}`, onclick: () => go('date-form', { date: d }) }),
          ),
        ))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: '+ ADD DATE', onclick: () => go('date-form', {}) })),
      );

      const specs = h('div', { id: 'sec-specs' }, h('h3', { text: 'SPEC SHEET' }),
        v.specs.length ? null : h('p', { class: 'empty', text: 'PART NUMBERS, FLUIDS, SIZES AND TORQUES. LOOK THEM UP ONCE, KEEP THEM HERE.' }),
        h('div', {}, v.specs.map((s) => h('div', { class: 'spec' },
          h('span', { class: 'spec-label', text: s.label }),
          h('span', { class: 'spec-value', text: s.value || '---' }),
          h('button', { type: 'button', class: 'btn mini', text: 'EDIT', 'aria-label': `Edit ${s.label}`, onclick: () => go('spec-form', { spec: s }) }),
        ))),
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn primary', text: '+ ADD SPEC', onclick: () => go('spec-form', {}) }),
          missing.length ? h('button', { type: 'button', class: 'btn', text: 'ADD COMMON ROWS', title: 'Adds blank rows for the usual items', onclick: () => act(async () => {
            for (const label of missing) await api('POST', `/api/vehicles/${v.id}/specs`, { label, value: '' });
          }) }) : null,
        ),
      );

      let recalls = null;
      if (v.type === 'car') {
        const r = v.recall;
        const check = async () => {
          toast('ASKING NHTSA...');
          const out = await act(() => api('POST', `/api/vehicles/${v.id}/recalls/check`));
          if (out) { snd.ok(); toast(out.count ? `${plural(out.count, 'RECALL')} ON FILE`.toUpperCase() : 'NO RECALLS ON FILE'); }
        };
        recalls = h('div', { id: 'sec-recalls' }, h('h3', { text: 'RECALLS' }),
          !r.checked
            ? h('p', { class: 'notes', text: `Check NHTSA for safety recalls on ${noun ? 'the ' + noun : 'this vehicle'}. Only the year, make and model are sent.` })
            : h('p', { class: 'card-meta', text: `LAST CHECKED ${fdate(r.checked)}. ${r.items.length ? `${r.open} OPEN OF ${r.items.length}.` : 'NONE ON FILE.'}` }),
          h('ul', { class: 'cards' }, r.items.map((it) => h('li', { class: 'card' + (it.done ? '' : ' q-overdue') },
            h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: it.component || 'RECALL' }),
              h('span', { class: 'badge ' + (it.done ? 'ok' : 'overdue'), text: it.done ? 'DONE' : it.park ? 'DO NOT DRIVE' : 'OPEN' })),
            h('div', { class: 'card-meta', text: `NHTSA CAMPAIGN ${it.id}` }),
            h('details', {}, h('summary', { text: 'DETAILS' }), h('p', { text: it.summary }), it.remedy ? h('p', { text: 'Remedy: ' + it.remedy }) : null),
            h('div', { class: 'card-actions' }, h('button', { type: 'button', class: 'btn' + (it.done ? '' : ' primary'), text: it.done ? 'NOT DONE' : 'MARK DONE',
              onclick: () => act(() => api('POST', `/api/vehicles/${v.id}/recalls/done`, { id: it.id, done: !it.done })) })),
          ))),
          r.items.length ? h('p', { class: 'hint', text: 'Recalls are listed by year, make and model, so some may not apply to your exact vehicle. A dealer can check your VIN.' }) : null,
          h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn' + (r.checked ? '' : ' primary'), text: r.checked ? 'CHECK AGAIN' : 'CHECK NHTSA', onclick: check })),
        );
      }
      return h('div', {}, head('GLOVEBOX'), renewals, c.obdSection(v), c.codeSection(v), specs, recalls);
    },

    'date-form'() {
      const v = vehicle(), d = S.arg?.date;
      const form = h('form', { class: 'form' },
        field('WHAT', inp('name', d?.name, { required: true, maxlength: 40, list: 'date-names', placeholder: 'TAG RENEWAL' })),
        datalist('date-names', DATE_NAMES),
        h('div', { class: 'row2' },
          field('DUE', inp('due_date', d?.due_date || '', { type: 'date', required: true })),
          field('REPEAT (MONTHS)', inp('repeat_months', d?.repeat_months, { inputmode: 'numeric', placeholder: '12' }), 'Blank for a one-off.'),
        ),
        field('NOTES', h('textarea', { name: 'notes', rows: '2', maxlength: '500' }, d?.notes || '')),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: 'SAVE' }),
          d ? dangerBtn('DELETE', async () => { S.view = 'glovebox'; S.at = 'sec-dates'; if (!(await act(() => api('DELETE', `/api/dates/${d.id}`)))) S.view = 'date-form'; }) : null,
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        S.view = 'glovebox'; S.at = 'sec-dates'; // come back to the section, not the top of a long screen
        if (await act(() => api(d ? 'PUT' : 'POST', d ? `/api/dates/${d.id}` : `/api/vehicles/${v.id}/dates`, formData(form)))) snd.ok(); else S.view = 'date-form';
      });
      return h('div', {}, head(d ? 'EDIT DATE' : 'NEW DATE', () => go('glovebox', { at: 'sec-dates' })), form);
    },

    'spec-form'() {
      const v = vehicle(), s = S.arg?.spec;
      const form = h('form', { class: 'form' },
        field('ITEM', inp('label', s?.label, { required: true, maxlength: 40, list: 'spec-labels', placeholder: 'OIL FILTER' })),
        datalist('spec-labels', SPEC_LABELS[v.type] || SPEC_LABELS.car),
        field('VALUE', inp('value', s?.value, { maxlength: 120, placeholder: 'PART NUMBER, SIZE, AMOUNT...' })),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: 'SAVE' }),
          s ? dangerBtn('DELETE', async () => { S.view = 'glovebox'; S.at = 'sec-specs'; if (!(await act(() => api('DELETE', `/api/specs/${s.id}`)))) S.view = 'spec-form'; }) : null,
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        S.view = 'glovebox'; S.at = 'sec-specs';
        if (await act(() => api(s ? 'PUT' : 'POST', s ? `/api/specs/${s.id}` : `/api/vehicles/${v.id}/specs`, formData(form)))) snd.ok(); else S.view = 'spec-form';
      });
      return h('div', {}, head(s ? 'EDIT SPEC' : 'NEW SPEC', () => go('glovebox', { at: 'sec-specs' })), form);
    },

    trophies() {
      const list = S.state.trophies;
      const earned = list.filter((t) => t.earned).length;
      return h('div', {}, head('TROPHIES'),
        h('div', { class: 'summary' }, h('span', { text: `${earned} OF ${list.length} UNLOCKED` })),
        h('ul', { class: 'trophies' }, [...list].sort((a, b) => b.earned - a.earned).map((t) => h('li', { class: 'trophy ' + (t.earned ? 'earned' : 'locked') },
          h('span', { class: 'trophy-name', text: (t.earned ? '* ' : '') + t.name }),
          h('span', { class: 'trophy-desc', text: t.desc }),
          t.earned ? null : t.need > 1 ? bar(t.have / t.need, 'xp') : null,
          t.earned ? null : t.need > 1 ? h('span', { class: 'trophy-desc', text: `${t.have}/${t.need}` }) : null,
        ))),
      );
    },
  };

  // ---- background music: a short original loop, off unless switched on ----
  const N = { E3: 164.81, G3: 196, A3: 220, 'F#5': 739.99, B5: 987.77, C3: 130.81, F3: 174.61, G2: 98, A2: 110, D3: 146.83, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880, C6: 1046.5, D6: 1174.66, E6: 1318.51 };
  const LEAD = ['E5', 'G5', 'C6', 'G5', 'A5', 'G5', 'E5', 0, 'D5', 'F5', 'A5', 'F5', 'G5', 'E5', 'D5', 0,
    'E5', 'G5', 'C6', 'E6', 'D6', 'C6', 'A5', 0, 'G5', 'A5', 'G5', 'E5', 'D5', 'C5', 'C5', 0];
  const BASS = ['C3', 'A2', 'D3', 'G2', 'C3', 'F3', 'G2', 'C3'];
  // The radio: three original loops. Station 0 is the one the shop has always played.
  const TRACKS = [
    { lead: LEAD, bass: BASS, beat: 0.4, wave: 'square' },
    { beat: 0.56, wave: 'triangle', vol: 0.03,
      lead: ['A5', 0, 'C6', 'A5', 'G5', 0, 'E5', 0, 'G5', 'A5', 0, 'E5', 'D5', 0, 'E5', 0, 'A5', 0, 'C6', 'D6', 'C6', 0, 'A5', 0, 'G5', 'E5', 0, 'D5', 'E5', 0, 0, 0],
      bass: ['A2', 'A2', 'D3', 'D3', 'A2', 'A2', 'E3', 'D3'] },
    { beat: 0.27, wave: 'square',
      lead: ['D5', 'F#5', 'A5', 'D6', 'A5', 'F#5', 'D5', 'A5', 'E5', 'G5', 'B5', 'E6', 'B5', 'G5', 'E5', 'B5', 'G5', 'B5', 'D6', 'B5', 'G5', 'D5', 'G5', 'B5', 'A5', 'E5', 'A5', 'C6', 'E6', 'C6', 'A5', 0],
      bass: ['D3', 'D3', 'E3', 'E3', 'G3', 'G3', 'A3', 'A3'] },
  ];
  const music = {
    timer: null, step: 0, next: 0, station: 0,
    /** Tune to another station; keeps playing if it was. */
    set(i) { this.station = TRACKS[i] ? i : 0; if (this.timer) { this.stop(); this.start(); } },
    note(freq, t, dur, type, vol) {
      const o = snd.ctx.createOscillator(), g = snd.ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, t); g.gain.linearRampToValueAtTime(0, t + dur);
      o.connect(g).connect(snd.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
    },
    start() {
      if (this.timer) return;
      try {
        snd.ctx = snd.ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (snd.ctx.state === 'suspended') snd.ctx.resume();
      } catch { return; }
      this.step = 0;
      this.next = snd.ctx.currentTime + 0.1;
      this.timer = setInterval(() => {
        // schedule a little ahead so timing does not depend on the timer firing exactly
        while (this.next < snd.ctx.currentTime + 0.5) {
          const T = TRACKS[this.station] || TRACKS[0];
          const lead = T.lead[this.step % T.lead.length];
          if (lead) this.note(N[lead], this.next, T.beat * 0.9, T.wave, T.vol || 0.012);
          if (this.step % 2 === 0) this.note(N[T.bass[Math.floor(this.step / 4) % T.bass.length]], this.next, T.beat * 1.6, 'triangle', 0.03);
          this.step++;
          this.next += T.beat;
        }
      }, 120);
    },
    stop() { clearInterval(this.timer); this.timer = null; },
  };

  return { views, econLabel, music };
};
