'use strict';
// More screens: GARAGE COSTS, IMPORT HISTORY, the WAITING list for entries made without a signal,
// and the calendar link under OPTIONS. app.js hands in its helpers and merges the views it gets back.
window.GBMore = (c) => {
  const { h, api, act, go, S, vehicle, unitOf, mi, money, fdate, plural, head, dangerBtn, bar, snd, toast, outbox, flush, secret } = c;
  const stat = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value', text: value }));

  // "YOU WILL NEED" for a job, from the spec sheet rows the server matched to it.
  const partsLine = (items) => {
    const seen = new Map();
    for (const s of items) for (const p of s.parts || []) seen.set(p.label, p.value);
    return seen.size ? 'YOU WILL NEED: ' + [...seen].map(([label, value]) => `${label} ${value}`).join(' / ') : '';
  };

  const views = {
    // What the whole garage cost, year by year: service records plus fuel.
    costs() {
      const vs = S.state.vehicles, year = S.state.today.slice(0, 4), last = String(Number(year) - 1);
      const rows = []; // { v, y, service, fuel }
      for (const v of vs) {
        const by = {};
        const add = (date, kind, cents) => { const y = date.slice(0, 4); (by[y] = by[y] || { service: 0, fuel: 0 })[kind] += cents || 0; };
        for (const l of v.logs) add(l.date, 'service', l.cost_cents);
        for (const f of v.fuel.entries) add(f.date, 'fuel', f.cost_cents);
        for (const [y, t] of Object.entries(by)) if (t.service + t.fuel) rows.push({ v, y, ...t, total: t.service + t.fuel });
      }
      const sum = (list) => list.reduce((t, r) => t + r.total, 0);
      const of = (y) => rows.filter((r) => r.y === y);
      const years = [...new Set(rows.map((r) => r.y))].sort().reverse();
      const max = Math.max(1, ...rows.map((r) => r.total));
      const month = Number(S.state.today.slice(5, 7)) + (Number(S.state.today.slice(8, 10)) - 1) / 30.44;
      return h('div', {}, head('GARAGE COSTS', 'stats'),
        h('div', { class: 'stat-grid' },
          stat(`SPENT IN ${year}`, money(sum(of(year)))),
          stat(`SPENT IN ${last}`, money(sum(of(last)))),
          stat(`PER MONTH IN ${year}`, sum(of(year)) ? money(Math.round(sum(of(year)) / Math.max(month, 0.5))) : '---'),
          stat('ALL TIME', money(sum(rows))),
        ),
        rows.length ? null : h('p', { class: 'empty', text: 'NO COSTS LOGGED YET. PUT A COST ON A SERVICE RECORD OR A FILL-UP.' }),
        years.map((y) => h('div', {}, h('h3', { text: `${y}   ${money(sum(of(y)))}` }),
          h('ul', { class: 'yearbars costs' }, of(y).sort((a, b) => b.total - a.total).map((r) => h('li', {},
            h('span', { class: 'lbl', text: r.v.name }), bar(r.total / max, 'xp'), h('span', { class: 'num', text: money(r.total) }),
            h('span', { class: 'split', text: [r.service ? `SERVICE ${money(r.service)}` : '', r.fuel ? `FUEL ${money(r.fuel)}` : ''].filter(Boolean).join(' / ') }),
          ))))),
        vs.length > 1 || !rows.length ? null : h('p', { class: 'hint', text: 'Add your other vehicles under GARAGE to see them side by side.' }),
      );
    },

    // History from a spreadsheet or another tracker. Shows what it found before anything is saved.
    import() {
      const v = vehicle(), p = S.arg?.preview, csv = S.arg?.csv;
      const send = async (text, commit) => {
        if (!commit) {
          // A file that cannot be read replaces what was on screen: the last file's preview and its IMPORT button
          // must not be left standing under the error.
          try { return go('import', { preview: await api('POST', `/api/vehicles/${v.id}/import-csv`, { csv: text }), csv: text, name: S.arg?.name }); }
          catch (e) { snd.bad(); return go('import', { error: e.message, name: S.arg?.name }); }
        }
        const out = await act(() => api('POST', `/api/vehicles/${v.id}/import-csv`, { csv: text, commit }));
        if (!out) return;
        snd.fanfare();
        go('history');
        toast(`IMPORTED ${plural(out.services, 'RECORD')}${out.fuel ? ` AND ${plural(out.fuel, 'FILL-UP')}` : ''}`.toUpperCase());
      };
      const file = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', class: 'sr-only', id: 'csv-file' });
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        if (f.size > 4e6) { snd.bad(); return toast('THAT FILE IS TOO BIG (4 MB AT MOST).'); }
        S.arg = { name: f.name };
        send(await f.text(), false);
      });
      const pick = h('div', { class: 'form-actions' }, file, h('label', { class: 'btn' + (p ? '' : ' primary'), for: 'csv-file', text: p ? 'CHOOSE ANOTHER FILE' : 'CHOOSE CSV FILE' }));
      if (!p) {
        return h('div', {}, head('IMPORT HISTORY', 'history'),
          S.arg?.error ? h('p', { class: 'notice', role: 'alert', text: `${(S.arg.name || 'THAT FILE').toUpperCase()} COULD NOT BE READ: ${S.arg.error}` }) : null,
          h('p', { class: 'notes', text: `Bring in ${v.name}'s past service from a spreadsheet or another tracker. Save it as a CSV file with a heading line.` }),
          h('p', { class: 'hint', text: 'It needs a date, an odometer (or mileage, or hours) and a column saying what was done (service or description). Cost, shop and notes are read if they are there. Rows with gallons or liters and no description become fill-ups.' }),
          h('p', { class: 'hint', text: 'You see what was found before anything is saved.' }),
          pick);
      }
      const n = p.services + p.fuel;
      return h('div', {}, head('IMPORT HISTORY', 'history'),
        h('div', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: (S.arg.name || 'YOUR FILE').toUpperCase() })),
          h('div', { class: 'card-detail', text: n ? `${plural(p.services, 'SERVICE RECORD')}${p.fuel ? ` AND ${plural(p.fuel, 'FILL-UP')}` : ''}`.toUpperCase() : 'NOTHING NEW TO IMPORT' }),
          n && p.from ? h('div', { class: 'card-meta', text: p.from === p.to ? fdate(p.from) : `${fdate(p.from)} TO ${fdate(p.to)}` }) : null,
          p.services ? h('div', { class: 'card-meta', text: `${p.matched} OF ${p.services} MATCH A JOB ON THE SCHEDULE AND WILL COUNT TOWARD IT` }) : null,
          h('div', { class: 'card-meta', text: 'COLUMNS READ: ' + Object.entries(p.columns).map(([k, name]) => `${k.toUpperCase()} = "${name}"`).join(', ') }),
          p.day_first ? h('div', { class: 'card-meta', text: 'DATES READ AS DAY/MONTH/YEAR' }) : null,
          p.decimal_comma ? h('div', { class: 'card-meta', text: 'NUMBERS READ WITH A DECIMAL COMMA (1.234,50)' }) : null,
        ),
        // The first few rows as they will be saved, so a number read wrongly shows before it is imported.
        p.sample?.length ? h('div', {}, h('h3', { text: 'FIRST ROWS AS READ' }),
          h('ul', { class: 'rows log' }, p.sample.map((r) => h('li', { text: `${fdate(r.date)}  ${mi(r.odometer)} ${unitOf(v).U}  ${r.title ? r.title.toUpperCase() : `FILL-UP ${r.volume}`}${r.cost_cents ? '  ' + money(r.cost_cents) : ''}` })))) : null,
        p.check?.length ? h('div', {}, h('h3', { text: 'CHECK THESE BEFORE YOU IMPORT' }),
          h('ul', { class: 'rows log' }, p.check.map((r) => h('li', { text: `LINE ${r.line}: ${r.reason}` }))),
          h('p', { class: 'hint', text: 'They will be imported as read. If a number is wrong, fix it in the file and choose it again.' })) : null,
        p.skipped ? h('div', {}, h('h3', { text: `${plural(p.skipped, 'ROW')} LEFT OUT`.toUpperCase() }),
          h('ul', { class: 'rows log' }, p.skipped_rows.map((r) => h('li', { text: `LINE ${r.line}: ${r.reason}` }))),
          p.skipped > p.skipped_rows.length ? h('p', { class: 'hint', text: `...and ${p.skipped - p.skipped_rows.length} more.` }) : null) : null,
        h('div', { class: 'form-actions' },
          n ? h('button', { type: 'button', class: 'btn primary', text: `IMPORT ${n}`, onclick: () => send(csv, true) }) : null,
          h('button', { type: 'button', class: 'btn', text: 'CANCEL', onclick: () => go('history') })),
        pick,
      );
    },

    // Entries made with no signal, kept on this device until they can be sent.
    outbox() {
      const list = outbox.mine();
      return h('div', {}, head('WAITING TO SEND'),
        h('p', { class: 'hint', text: 'Entries you made with no signal. They are kept on this device and sent when the server can be reached.' }),
        list.length ? null : h('p', { class: 'empty', text: 'NOTHING WAITING.' }),
        h('ul', { class: 'cards' }, list.map((e) => h('li', { class: 'card' + (e.error ? ' q-overdue' : '') },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: e.label }), e.error ? h('span', { class: 'badge overdue', text: 'REFUSED' }) : null),
          h('div', { class: 'card-meta', text: `MADE ${fdate(e.at.slice(0, 10))}` }),
          e.error ? h('p', { class: 'notes', text: `The server said: ${e.error}` }) : null,
          h('div', { class: 'card-actions' }, dangerBtn('DISCARD', () => { outbox.remove(e.id); c.render(); })),
        ))),
        list.length ? h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: 'SEND NOW', onclick: () => flush(true) })) : null,
      );
    },
  };

  // OPTIONS: a private calendar address for Apple Calendar and friends.
  function options() {
    const on = S.state.features.calendar;
    const url = S.calPath ? location.origin + S.calPath : '';
    return [
      h('h3', { text: 'CALENDAR' }),
      h('p', { class: 'hint', text: 'A private address your calendar app can subscribe to. Upcoming services and renewals show up as all-day events, and move as you drive and log.' }),
      url ? secret(url) : null,
      url ? h('p', { class: 'hint', text: 'Anyone with this address can see what is due on your vehicles, so treat it like a password.' }) : null,
      h('div', { class: 'form-actions' },
        url ? h('a', { class: 'btn primary', href: url.replace(/^https?:/, 'webcal:'), text: 'ADD TO CALENDAR' }) : null,
        h('button', { type: 'button', class: 'btn', text: on ? 'REPLACE LINK' : 'CREATE LINK', onclick: async () => {
          const out = await act(() => api('POST', '/api/me/calendar'));
          if (out) { S.calPath = out.path; snd.ok(); c.render(); }
        } }),
        on ? dangerBtn('REVOKE', async () => { S.calPath = null; await act(() => api('DELETE', '/api/me/calendar')); }) : null,
      ),
    ];
  }

  return { views, options, partsLine };
};
