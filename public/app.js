'use strict';
(() => {
  // ---------- tiny helpers ----------
  const $ = (sel) => document.querySelector(sel);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('gb.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('gb.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  const mi = (n) => Number(n).toLocaleString('en-US');
  const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const fdate = (s) => { const [y, m, d] = s.split('-'); return `${MONTHS[m - 1]} ${Number(d)} ${y}`; };
  const plural = (n, w) => `${mi(n)} ${w}${n === 1 ? '' : 's'}`;
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  // ---------- sound ----------
  const snd = {
    on: LS.get('sound', true),
    ctx: null,
    tone(freq, dur = 0.06, when = 0, vol = 0.035) {
      if (!this.on) return;
      try {
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        if (this.ctx.state === 'suspended') this.ctx.resume();
        const t = this.ctx.currentTime + when;
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = 'square'; o.frequency.value = freq;
        g.gain.setValueAtTime(vol, t); g.gain.linearRampToValueAtTime(0, t + dur);
        o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.01);
      } catch { /* no audio */ }
    },
    blip() { this.tone(880, 0.02, 0, 0.015); },
    select() { this.tone(660, 0.05); },
    ok() { this.tone(660, 0.07); this.tone(990, 0.1, 0.07); },
    bad() { this.tone(180, 0.18); },
    fanfare() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.12, i * 0.1)); },
  };

  // ---------- state ----------
  const S = { state: null, vid: LS.get('vid', null), view: 'home', arg: null };
  const vehicle = () => S.state.vehicles.find((v) => v.id === S.vid) || null;

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function load() {
    S.state = await api('GET', '/api/state');
    if (!vehicle()) S.vid = S.state.vehicles[0]?.id ?? null;
    LS.set('vid', S.vid);
  }

  // Runs an action, reloads, re-renders. Shows a toast on failure.
  async function act(fn) {
    try {
      const out = await fn();
      await load();
      render();
      return out === undefined ? true : out;
    } catch (e) {
      snd.bad();
      toast(e.message);
      return false;
    }
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 4000);
  }

  function go(view, arg = null) {
    S.view = view;
    S.arg = arg;
    gus.lock = false;
    render();
    $('#view').querySelector('h2, button, input')?.focus({ preventScroll: true });
    if (view !== 'home') $('#dialog').scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // ---------- Gus (dialog box) ----------
  const gus = { key: null, lock: false, timer: null, talking: false, finish: null };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** say({ key, text, choices: [{label, fn, primary}], input: {value, placeholder, label, fn}, lock }) */
  function say(o) {
    if (o.key && o.key === gus.key) return;
    gus.key = o.key || null;
    gus.lock = !!o.lock;
    clearInterval(gus.timer);
    const textEl = $('#dlg-text'), box = $('#dlg-choices');
    box.replaceChildren();
    textEl.textContent = '';
    $('#dlg-live').textContent = o.text;
    let i = 0;
    const finish = () => {
      clearInterval(gus.timer);
      gus.timer = null; gus.talking = false; gus.finish = null;
      textEl.textContent = o.text;
      if (o.input) {
        const inp = h('input', { type: 'text', inputmode: 'numeric', value: o.input.value ?? '', placeholder: o.input.placeholder || '', 'aria-label': o.input.label, class: 'dlg-input' });
        const submit = () => o.input.fn(inp.value);
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
        box.append(inp, h('button', { type: 'button', class: 'btn primary', text: o.input.button || 'OK', onclick: submit }));
      }
      for (const c of o.choices || []) box.append(h('button', { type: 'button', class: 'btn' + (c.primary ? ' primary' : ''), text: c.label, onclick: c.fn }));
    };
    if (reduceMotion) return finish();
    gus.talking = true;
    gus.finish = finish;
    gus.timer = setInterval(() => {
      i++;
      textEl.textContent = o.text.slice(0, i);
      if (i % 3 === 0) snd.blip();
      if (i >= o.text.length) finish();
    }, 18);
  }
  $('#dialog').addEventListener('click', (e) => { if (gus.finish && !e.target.closest('button, input')) gus.finish(); });

  const snoozes = () => LS.get('snooze', {});
  const snoozed = (key) => (snoozes()[key] || '') > S.state.today;
  function snooze(key, days) {
    const all = snoozes();
    for (const k of Object.keys(all)) if (all[k] <= S.state.today) delete all[k];
    all[key] = addDays(S.state.today, days);
    LS.set('snooze', all);
  }

  const TIPS = [
    'Check your tire pressure once a month. The right number is on the sticker inside the driver door, not on the tire.',
    'Squealing when you brake? That is the wear indicator talking. Come see me.',
    'Keep your receipts. A full service history is worth real money at trade-in time.',
    'Wiper blades streaking? They are cheap. Swap them before the next big storm.',
    'Short trips are hard on oil. If that is most of your driving, change it sooner.',
    'A penny in the tread: if you can see all of Lincoln\'s head, it is time for tires.',
    'Top off the washer fluid. Future you will be grateful.',
    'Check your spare tire pressure too. Nobody ever does.',
  ];
  let tipIdx = Math.floor(Math.random() * TIPS.length);

  const span = (days) => (days >= 90 ? plural(Math.round(days / 30.44), 'month') : plural(days, 'day'));
  const dueText = (s) => {
    const parts = [];
    if (s.miles_left != null) parts.push(s.miles_left <= 0 ? `${mi(-s.miles_left)} mi over` : `${mi(s.miles_left)} mi`);
    if (s.days_left != null) parts.push(s.days_left < 0 ? `${span(-s.days_left)} late` : span(s.days_left));
    return parts;
  };

  async function submitOdometer(raw, confirmed) {
    const v = vehicle();
    const n = Number(String(raw).replace(/[,\s]/g, ''));
    if (!Number.isInteger(n) || n <= 0) { snd.bad(); return toast('Type the mileage as a whole number.'); }
    if (n < v.odometer) {
      snd.bad();
      return say({ text: `Odometers don't run backwards, friend. Last I saw was ${mi(v.odometer)}. If that one was a typo, fix it under GARAGE.`, lock: true, choices: [{ label: 'OK', fn: () => { gus.lock = false; gus.key = null; render(); } }] });
    }
    if (!confirmed && v.odometer && n - v.odometer > 10000) {
      return say({
        text: `Whoa, that's ${mi(n - v.odometer)} miles since last time. You sure about ${mi(n)}?`, lock: true,
        choices: [{ label: 'YEP', primary: true, fn: () => submitOdometer(n, true) }, { label: 'OOPS', fn: () => { gus.lock = false; gus.key = null; render(); } }],
      });
    }
    const before = v.odometer;
    gus.lock = false; gus.key = null;
    if (await act(() => api('POST', `/api/vehicles/${v.id}/odometer`, { miles: n }))) {
      snd.ok();
      toast(before ? `ODOMETER +${mi(n - before)} MI   +5 XP` : 'ODOMETER SET   +5 XP');
      if (S.view === 'odometer') go('home');
    }
  }

  // Decides what Gus says. Questions only come up on the home screen.
  function gusBrain() {
    if (gus.lock) return;
    const v = vehicle();
    if (!v) {
      if (S.view !== 'home') return say({ key: 'new-vehicle', text: 'Tell me about your ride. Only the name is required. The rest you can fill in later.' });
      return say({
        key: 'welcome',
        text: "Hey there! Name's Gus. I keep track of your car so you don't have to. What are we working on?",
        choices: [
          { label: 'ADD MY CAR', primary: true, fn: () => go('vehicle-form') },
          { label: 'TRY A DEMO RAV4', fn: () => act(() => api('POST', '/api/demo')) },
        ],
      });
    }
    const lines = {
      quests: 'Here is everything on my list for this car, worst first.',
      log: S.arg?.log ? 'Fixing the paperwork? Go ahead.' : "What'd you get done? Check off everything from this visit.",
      history: 'Every job on record. A paper trail is a beautiful thing.',
      schedule: 'These are the intervals I go by. Your owner\'s manual has the final say, so tweak them to match.',
      'schedule-form': 'Leave miles or months blank if it only goes by one of them.',
      garage: 'Your garage. Pick which car we are talking about, or add another.',
      'vehicle-form': 'Tell me about your ride. Only the name is required.',
      stats: 'Here is the damage. Cheaper than a new engine, I promise.',
      options: 'Back up your data now and then. I have seen hard drives die younger than timing belts.',
      odometer: 'Read me the number on the dash.',
    };
    if (S.view !== 'home') return say({ key: `view:${S.view}:${S.arg?.log?.id || ''}`, text: lines[S.view] || '...' });

    // 1. stale odometer
    const okey = `odo:${v.id}`;
    if ((v.odometer_date == null || v.odometer_age_days >= 14) && !snoozed(okey)) {
      const guess = v.estimate ? ` By my math you're around ${mi(v.estimate.miles)}.` : '';
      return say({
        key: okey,
        text: v.odometer_date == null
          ? `I don't have a mileage for ${v.name} yet. What does the odometer say?`
          : `It's been ${v.odometer_age_days} days since you gave me a mileage.${guess} What's the odometer at now?`,
        input: { label: 'Odometer miles', placeholder: 'MILES', button: 'UPDATE', fn: (val) => submitOdometer(val) },
        choices: [{ label: 'LATER', fn: () => { snooze(okey, 3); gus.key = null; render(); } }],
      });
    }
    // 2. overdue
    const pick = (status) => v.schedule.find((s) => s.status === status && !snoozed(`item:${s.id}`));
    const over = pick('overdue');
    if (over) {
      return say({
        key: `over:${over.id}`,
        text: `${over.name} is overdue (${dueText(over).join(', ')}). Did you get it done?`,
        choices: [
          { label: 'YEP, LOG IT', primary: true, fn: () => go('log', { items: [over.id] }) },
          { label: 'NOT YET', fn: () => { snooze(`item:${over.id}`, 1); gus.key = null; render(); } },
        ],
      });
    }
    // 3. never recorded
    const unknown = pick('unknown');
    if (unknown) {
      const all = v.schedule.filter((s) => s.status === 'unknown');
      const choices = [
        { label: 'LOG IT', primary: true, fn: () => go('log', { items: [unknown.id] }) },
        { label: 'NO CLUE', fn: () => act(() => api('POST', `/api/schedule/${unknown.id}/baseline`)) },
        { label: 'ASK LATER', fn: () => { snooze(`item:${unknown.id}`, 1); gus.key = null; render(); } },
      ];
      if (all.length >= 3) choices.splice(2, 0, { label: `NO CLUE ON ALL ${all.length}`, fn: () => act(async () => { for (const s of all) await api('POST', `/api/schedule/${s.id}/baseline`); }) });
      return say({
        key: `unk:${unknown.id}`,
        text: `I've got no record of ${unknown.name}. Know when it was last done? If not, I'll just start counting from today.`,
        choices,
      });
    }
    // 4. coming up
    const soon = pick('soon');
    if (soon) {
      return say({
        key: `soon:${soon.id}`,
        text: `Heads up: ${soon.name} is coming due (${dueText(soon).join(' or ')} left). Might be time to book it.`,
        choices: [
          { label: 'ALREADY DID IT', fn: () => go('log', { items: [soon.id] }) },
          { label: 'GOT IT', primary: true, fn: () => { snooze(`item:${soon.id}`, 3); gus.key = null; render(); } },
        ],
      });
    }
    // 5. nothing to nag about
    const waiting = v.schedule.some((s) => s.status !== 'ok');
    say({
      key: `tip:${tipIdx}:${v.id}`,
      text: (waiting ? '' : `${v.name} is in great shape. `) + TIPS[tipIdx % TIPS.length],
      choices: [{ label: 'ANOTHER TIP', fn: () => { tipIdx++; gus.key = null; render(); } }],
    });
  }

  // ---------- HUD ----------
  const TITLES = ['ROOKIE', 'GREASE MONKEY', 'WRENCH TURNER', 'DRIVEWAY PRO', 'GARAGE ACE', 'MASTER TECH', 'LEGEND'];
  const levelTitle = (lv) => TITLES[Math.min(lv, TITLES.length) - 1];

  function bar(frac, cls) {
    const b = h('div', { class: 'bar ' + (cls || '') });
    const fill = h('div', { class: 'fill' });
    fill.style.width = Math.max(0, Math.min(1, frac)) * 100 + '%';
    b.append(fill);
    return b;
  }
  const hpClass = (hp) => (hp > 60 ? 'ok' : hp > 30 ? 'warn' : 'bad');

  function renderHud() {
    const v = vehicle(), st = S.state;
    const box = $('#stats');
    $('#hud').classList.toggle('compact', S.view !== 'home');
    if (!v) { box.replaceChildren(h('div', { class: 'hud-name', text: 'NO CAR YET' })); return; }
    const sub = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
    box.replaceChildren(
      h('div', { class: 'hud-row' }, h('span', { class: 'hud-name', text: v.name }), h('span', { class: 'hud-lv', text: `LV${st.level} ${levelTitle(st.level)}` })),
      sub && sub.toUpperCase() !== v.name.toUpperCase() ? h('div', { class: 'hud-sub', text: sub }) : null,
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'HP' }), bar(v.hp / 100, hpClass(v.hp)), h('span', { class: 'num', text: `${v.hp}/100` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'XP' }), bar((st.xp - st.level_xp) / (st.next_level_xp - st.level_xp), 'xp'), h('span', { class: 'num', text: `${st.xp}/${st.next_level_xp}` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'ODO' }), h('span', { class: 'odo', text: v.odometer ? `${mi(v.odometer)} MI` : '------' })),
    );
  }

  let frame = 0;
  function drawScene() {
    const v = S.state && vehicle();
    const mood = !v ? 'ok' : v.schedule.some((s) => s.status === 'overdue') ? 'bad' : v.schedule.every((s) => s.status === 'ok') ? 'great' : 'ok';
    Sprites.scene($('#scene').getContext('2d'), { color: v?.color, frame, mood, showCar: !!v });
    Sprites.face($('#portrait').getContext('2d'), gus.talking ? (frame % 2 ? 'talk' : 'idle') : frame % 12 === 11 ? 'blink' : 'idle');
  }
  setInterval(() => { frame++; drawScene(); }, reduceMotion ? 1500 : 260);

  // ---------- views ----------
  const backBtn = () => h('button', { type: 'button', class: 'btn back', text: '< BACK', onclick: () => go('home') });
  const head = (title, ...extra) => h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: title }), ...extra, backBtn());
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  const inp = (name, value, extra = {}) => h('input', { name, value: value ?? '', type: 'text', autocomplete: 'off', ...extra });
  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  // Two-step delete: first click arms, second click deletes.
  function dangerBtn(label, fn) {
    let armed = false, t;
    const b = h('button', { type: 'button', class: 'btn danger', text: label });
    b.addEventListener('click', () => {
      if (!armed) {
        armed = true; b.textContent = 'SURE?';
        t = setTimeout(() => { armed = false; b.textContent = label; }, 3000);
      } else { clearTimeout(t); fn(); }
    });
    return b;
  }

  const STATUS = { overdue: 'OVERDUE', soon: 'DUE SOON', unknown: '???', ok: 'OK' };
  const ORDER = { overdue: 0, soon: 1, unknown: 2, ok: 3 };

  function wear(s) {
    if (!s.last) return 0;
    const f = [];
    if (s.interval_miles && s.miles_left != null) f.push(1 - s.miles_left / s.interval_miles);
    if (s.interval_months && s.days_left != null) f.push(1 - s.days_left / (s.interval_months * 30.44));
    return f.length ? Math.max(...f) : 0;
  }

  const views = {
    home() {
      const v = vehicle();
      if (!v) return h('div', { class: 'empty' }, h('p', { text: 'YOUR GARAGE IS EMPTY.' }));
      const n = v.schedule.filter((s) => s.status === 'overdue' || s.status === 'soon').length;
      const item = (label, view, badge) => h('button', { type: 'button', class: 'menu-item', onclick: () => go(view) }, h('span', { text: label }), badge ? h('span', { class: 'badge bad', text: badge }) : null);
      return h('nav', { class: 'menu', 'aria-label': 'Main menu' },
        item('QUESTS', 'quests', n || null),
        item('LOG SERVICE', 'log'),
        item('ODOMETER', 'odometer'),
        item('HISTORY', 'history'),
        item('SCHEDULE', 'schedule'),
        item('STATS', 'stats'),
        item('GARAGE', 'garage'),
        item('OPTIONS', 'options'),
      );
    },

    quests() {
      const v = vehicle();
      const items = [...v.schedule].sort((a, b) => ORDER[a.status] - ORDER[b.status] || wear(b) - wear(a));
      return h('div', {}, head('QUESTS'),
        items.length ? null : h('p', { class: 'empty', text: 'NO SCHEDULE YET. ADD ITEMS UNDER SCHEDULE.' }),
        h('ul', { class: 'cards' }, items.map((s) => {
          const parts = dueText(s);
          const detail = s.status === 'unknown' ? 'NO RECORD YET'
            : !parts.length ? 'NO INTERVAL SET'
            : s.status === 'overdue' ? parts.join(' / ').toUpperCase()
            : 'DUE IN ' + parts.join(' OR ').toUpperCase();
          const last = s.last ? `${s.last.source === 'log' ? 'LAST DONE' : 'TRACKING SINCE'} ${fdate(s.last.date)} @ ${mi(s.last.odometer)} MI` : null;
          return h('li', { class: 'card q-' + s.status },
            h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: s.name }), h('span', { class: 'badge ' + s.status, text: STATUS[s.status] })),
            s.last ? bar(wear(s), s.status === 'overdue' ? 'bad' : s.status === 'soon' ? 'warn' : 'ok') : null,
            h('div', { class: 'card-detail', text: detail }),
            last ? h('div', { class: 'card-meta', text: last }) : null,
            h('div', { class: 'card-actions' },
              h('button', { type: 'button', class: 'btn primary', text: 'DONE!', 'aria-label': `Log ${s.name} as done`, onclick: () => go('log', { items: [s.id] }) }),
              s.status === 'unknown' ? h('button', { type: 'button', class: 'btn', text: 'NO CLUE', title: 'Start counting from today', onclick: () => act(() => api('POST', `/api/schedule/${s.id}/baseline`)) }) : null,
            ),
          );
        })),
      );
    },

    log() {
      const v = vehicle(), log = S.arg?.log;
      const checked = new Set(log ? log.item_ids : S.arg?.items || []);
      const autoTitle = log && v.schedule.filter((s) => checked.has(s.id)).map((s) => s.name).join(' + ') === log.title;
      const form = h('form', { class: 'form' },
        h('div', { class: 'row2' },
          field('DATE', inp('date', log?.date || S.state.today, { type: 'date', required: true, max: S.state.today })),
          field('ODOMETER', inp('odometer', log?.odometer ?? (v.odometer || ''), { inputmode: 'numeric', required: true })),
        ),
        h('fieldset', {}, h('legend', { text: 'WHAT GOT DONE?' }),
          h('div', { class: 'checks' }, v.schedule.map((s) => h('label', { class: 'check' },
            h('input', { type: 'checkbox', name: 'item', value: s.id, checked: checked.has(s.id) }), h('span', { text: s.name })))),
        ),
        field('OTHER WORK', inp('title', log && !autoTitle ? log.title : '', { maxlength: 120, placeholder: 'E.G. NEW TIRES, ALIGNMENT' }), 'Optional if you checked something above.'),
        h('div', { class: 'row2' },
          field('COST $', inp('cost', log ? (log.cost_cents / 100).toFixed(2) : '', { inputmode: 'decimal', placeholder: '0.00' })),
          field('SHOP', inp('shop', log?.shop, { maxlength: 60, placeholder: 'DIY, DEALER...' })),
        ),
        field('NOTES', h('textarea', { name: 'notes', rows: '3', maxlength: '2000' }, log?.notes || '')),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: log ? 'SAVE CHANGES' : 'SAVE RECORD' })),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(form);
        d.item_ids = [...form.querySelectorAll('input[name=item]:checked')].map((c) => Number(c.value));
        delete d.item;
        const before = S.state.xp, lvBefore = S.state.level;
        S.view = log ? 'history' : 'home';
        const ok = await act(() => api(log ? 'PUT' : 'POST', log ? `/api/logs/${log.id}` : `/api/vehicles/${v.id}/logs`, d));
        if (!ok) { S.view = 'log'; return; }
        if (log) { snd.ok(); toast('RECORD UPDATED'); return; }
        const gained = S.state.xp - before, lvUp = S.state.level > lvBefore;
        snd.fanfare();
        gus.key = null;
        say({
          lock: true,
          text: `Nice work! That's in the books. +${gained} XP.` + (lvUp ? ` You made LEVEL ${S.state.level}: ${levelTitle(S.state.level)}!` : ''),
          choices: [{ label: 'OK', primary: true, fn: () => { gus.lock = false; gus.key = null; render(); } }],
        });
        window.scrollTo(0, 0);
      });
      return h('div', {}, head(log ? 'EDIT RECORD' : 'LOG SERVICE'), form);
    },

    odometer() {
      const v = vehicle();
      const form = h('form', { class: 'form' },
        field('CURRENT ODOMETER', inp('miles', '', { inputmode: 'numeric', required: true, placeholder: v.odometer ? mi(v.odometer) : 'MILES' }),
          v.odometer_date ? `Last reading: ${mi(v.odometer)} mi on ${fdate(v.odometer_date)}.` + (v.estimate ? ` You average about ${v.estimate.per_day} mi a day.` : '') : null),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'UPDATE' })),
      );
      form.addEventListener('submit', (e) => { e.preventDefault(); submitOdometer(formData(form).miles); });
      return h('div', {}, head('ODOMETER'), form);
    },

    history() {
      const v = vehicle();
      const total = v.logs.reduce((t, l) => t + l.cost_cents, 0);
      return h('div', {}, head('HISTORY'),
        h('div', { class: 'summary' }, h('span', { text: `${plural(v.logs.length, 'record').toUpperCase()}  TOTAL ${money(total)}` }),
          v.logs.length ? h('a', { class: 'btn', href: `/api/vehicles/${v.id}/logs.csv`, download: '', text: 'CSV' }) : null),
        v.logs.length ? null : h('p', { class: 'empty', text: 'NOTHING LOGGED YET.' }),
        h('ul', { class: 'cards' }, v.logs.map((l) => h('li', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: l.title }), l.cost_cents ? h('span', { class: 'cost', text: money(l.cost_cents) }) : null),
          h('div', { class: 'card-meta', text: `${fdate(l.date)} @ ${mi(l.odometer)} MI${l.shop ? ' / ' + l.shop.toUpperCase() : ''}` }),
          l.notes ? h('p', { class: 'notes', text: l.notes }) : null,
          h('div', { class: 'card-actions' },
            h('button', { type: 'button', class: 'btn', text: 'EDIT', onclick: () => go('log', { log: l }) }),
            dangerBtn('DELETE', () => act(() => api('DELETE', `/api/logs/${l.id}`))),
          ),
        ))),
      );
    },

    schedule() {
      const v = vehicle();
      const every = (s) => [s.interval_miles && `${mi(s.interval_miles)} MI`, s.interval_months && `${s.interval_months} MO`].filter(Boolean).join(' / ') || 'NO INTERVAL';
      return h('div', {}, head('SCHEDULE'),
        h('ul', { class: 'cards' }, v.schedule.map((s) => h('li', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: s.name }),
            h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit ${s.name}`, onclick: () => go('schedule-form', { item: s }) })),
          h('div', { class: 'card-detail', text: 'EVERY ' + every(s) }),
          s.notes ? h('p', { class: 'notes', text: s.notes }) : null,
        ))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: '+ ADD ITEM', onclick: () => go('schedule-form', {}) })),
      );
    },

    'schedule-form'() {
      const v = vehicle(), it = S.arg?.item;
      const form = h('form', { class: 'form' },
        field('NAME', inp('name', it?.name, { required: true, maxlength: 40 })),
        h('div', { class: 'row2' },
          field('EVERY (MILES)', inp('interval_miles', it?.interval_miles, { inputmode: 'numeric' })),
          field('EVERY (MONTHS)', inp('interval_months', it?.interval_months, { inputmode: 'numeric' })),
        ),
        field('NOTES', h('textarea', { name: 'notes', rows: '3', maxlength: '500' }, it?.notes || '')),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: 'SAVE' }),
          it ? dangerBtn('DELETE', async () => { S.view = 'schedule'; if (!(await act(() => api('DELETE', `/api/schedule/${it.id}`)))) S.view = 'schedule-form'; }) : null,
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        S.view = 'schedule';
        const ok = await act(() => api(it ? 'PUT' : 'POST', it ? `/api/schedule/${it.id}` : `/api/vehicles/${v.id}/schedule`, formData(form)));
        if (!ok) S.view = 'schedule-form'; else snd.ok();
      });
      return h('div', {}, h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: it ? 'EDIT ITEM' : 'NEW ITEM' }),
        h('button', { type: 'button', class: 'btn back', text: '< BACK', onclick: () => go('schedule') })), form);
    },

    garage() {
      const v = vehicle();
      const swatch = (c) => { const s = h('span', { class: 'swatch' }); s.style.background = Sprites.PAINT[c]?.[0] || '#888'; return s; };
      return h('div', {}, head('GARAGE'),
        h('ul', { class: 'cards' }, S.state.vehicles.map((x) => h('li', { class: 'card' + (x.id === S.vid ? ' active' : '') },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title' }, swatch(x.color), ' ' + x.name), x.id === S.vid ? h('span', { class: 'badge ok', text: 'ACTIVE' }) : null),
          h('div', { class: 'card-meta', text: [[x.year, x.make, x.model, x.trim].filter(Boolean).join(' ').toUpperCase(), x.odometer ? `${mi(x.odometer)} MI` : null, x.plate || null].filter(Boolean).join(' / ') }),
          x.vin ? h('div', { class: 'card-meta', text: 'VIN ' + x.vin }) : null,
          h('div', { class: 'card-actions' },
            x.id !== S.vid ? h('button', { type: 'button', class: 'btn primary', text: 'SELECT', onclick: () => { S.vid = x.id; LS.set('vid', x.id); snd.ok(); gus.key = null; render(); } }) : null,
            h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit ${x.name}`, onclick: () => go('vehicle-form', { vehicle: x }) }),
          ),
        ))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: '+ ADD VEHICLE', onclick: () => go('vehicle-form', {}) })),
        v && v.readings.length ? h('div', {}, h('h3', { text: `ODOMETER LOG: ${v.name}` }),
          h('ul', { class: 'rows' }, v.readings.slice(0, 30).map((r) => h('li', {},
            h('span', { text: `${fdate(r.date)}  ${mi(r.miles)} MI` }),
            r.log_id ? h('span', { class: 'hint', text: 'SERVICE' }) : dangerBtn('X', () => act(() => api('DELETE', `/api/readings/${r.id}`))),
          )))) : null,
      );
    },

    'vehicle-form'() {
      const x = S.arg?.vehicle;
      const form = h('form', { class: 'form' },
        field('NICKNAME', inp('name', x?.name, { required: true, maxlength: 24, placeholder: 'RAV4' })),
        h('div', { class: 'row2' },
          field('YEAR', inp('year', x?.year, { inputmode: 'numeric', maxlength: 4 })),
          field('MAKE', inp('make', x?.make, { maxlength: 40, placeholder: 'TOYOTA' })),
        ),
        h('div', { class: 'row2' },
          field('MODEL', inp('model', x?.model, { maxlength: 40, placeholder: 'RAV4' })),
          field('TRIM', inp('trim', x?.trim, { maxlength: 40 })),
        ),
        h('div', { class: 'row2' },
          field('VIN', inp('vin', x?.vin, { maxlength: 17 })),
          field('PLATE', inp('plate', x?.plate, { maxlength: 12 })),
        ),
        h('div', { class: 'row2' },
          field('PAINT', h('select', { name: 'color' }, Object.keys(Sprites.PAINT).map((c) => h('option', { value: c, selected: (x?.color || 'red') === c, text: c.toUpperCase() })))),
          x ? null : field('ODOMETER', inp('odometer', '', { inputmode: 'numeric', placeholder: 'MILES' })),
        ),
        x ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'std', checked: true }), h('span', { text: 'START WITH THE STANDARD SCHEDULE' })),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: x ? 'SAVE' : 'ADD TO GARAGE' }),
          x ? dangerBtn('DELETE CAR', async () => { S.view = 'garage'; if (!(await act(() => api('DELETE', `/api/vehicles/${x.id}`)))) S.view = 'vehicle-form'; else if (!S.state.vehicles.length) go('home'); }) : null,
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(form);
        d.template = d.std ? 'standard' : 'none';
        delete d.std;
        S.view = x ? 'garage' : 'home';
        const out = await act(async () => {
          const r = await api(x ? 'PUT' : 'POST', x ? `/api/vehicles/${x.id}` : '/api/vehicles', d);
          if (!x) S.vid = r.id;
        });
        if (!out) { S.view = 'vehicle-form'; return; }
        snd.fanfare();
        if (!x) toast(`${d.name.toUpperCase()} JOINED YOUR GARAGE!`);
      });
      return h('div', {}, h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: x ? 'EDIT VEHICLE' : 'NEW VEHICLE' }),
        h('button', { type: 'button', class: 'btn back', text: '< BACK', onclick: () => go(S.state.vehicles.length ? 'garage' : 'home') })), form);
    },

    stats() {
      const v = vehicle(), st = S.state;
      const total = v.logs.reduce((t, l) => t + l.cost_cents, 0);
      const byYear = {};
      for (const l of v.logs) byYear[l.date.slice(0, 4)] = (byYear[l.date.slice(0, 4)] || 0) + l.cost_cents;
      const years = Object.keys(byYear).sort().reverse();
      const maxY = Math.max(1, ...Object.values(byYear));
      const miles = v.readings.length > 1 ? v.odometer - Math.min(...v.readings.map((r) => r.miles)) : 0;
      const stat = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'stat-value', text: value }));
      return h('div', {}, head('STATS'),
        h('div', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: `LEVEL ${st.level}` }), h('span', { class: 'badge ok', text: levelTitle(st.level) })),
          bar((st.xp - st.level_xp) / (st.next_level_xp - st.level_xp), 'xp'),
          h('div', { class: 'card-meta', text: `${st.xp} XP / ${st.next_level_xp - st.xp} TO NEXT LEVEL` }),
        ),
        h('div', { class: 'stat-grid' },
          stat('TOTAL SPENT', money(total)),
          stat(`SPENT IN ${st.today.slice(0, 4)}`, money(byYear[st.today.slice(0, 4)] || 0)),
          stat('SERVICE VISITS', String(v.logs.length)),
          stat('MILES TRACKED', mi(miles)),
          stat('COST PER MILE', miles ? '$' + (total / 100 / miles).toFixed(3) : '---'),
          stat('MILES PER DAY', v.estimate ? String(v.estimate.per_day) : '---'),
        ),
        years.length ? h('div', {}, h('h3', { text: 'SPEND BY YEAR' }),
          h('ul', { class: 'yearbars' }, years.map((y) => h('li', {}, h('span', { class: 'lbl', text: y }), bar(byYear[y] / maxY, 'xp'), h('span', { class: 'num', text: money(byYear[y]) }))))) : null,
      );
    },

    options() {
      const themes = { gbc: 'COLOR', dmg: 'CLASSIC GREEN', grape: 'GRAPE' };
      const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', id: 'import-file' });
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        let data;
        try { data = JSON.parse(await f.text()); } catch { snd.bad(); return toast('That file is not valid JSON.'); }
        gus.key = null;
        say({
          lock: true,
          text: 'Careful: restoring a backup REPLACES everything in here now. Go ahead?',
          choices: [
            { label: 'RESTORE IT', fn: async () => { gus.lock = false; gus.key = null; if (await act(() => api('POST', '/api/import', data))) { snd.ok(); toast('BACKUP RESTORED'); } } },
            { label: 'CANCEL', primary: true, fn: () => { gus.lock = false; gus.key = null; render(); } },
          ],
        });
        $('#dialog').scrollIntoView({ block: 'start' });
      });
      return h('div', {}, head('OPTIONS'),
        h('div', { class: 'form' },
          field('SCREEN', h('select', { onchange: (e) => { LS.set('theme', e.target.value); applyTheme(); } },
            Object.entries(themes).map(([k, label]) => h('option', { value: k, selected: LS.get('theme', 'gbc') === k, text: label })))),
          h('div', { class: 'opt-row' }, h('span', { text: 'SOUND' }), h('button', { type: 'button', class: 'btn', text: snd.on ? 'ON' : 'OFF', onclick: () => { toggleSound(); render(); } })),
          h('div', { class: 'opt-row' }, h('span', { text: 'BACKUP (JSON)' }), h('a', { class: 'btn', href: '/api/export', download: '', text: 'DOWNLOAD' })),
          h('div', { class: 'opt-row' }, h('span', { text: 'RESTORE BACKUP' }), file, h('label', { class: 'btn', for: 'import-file', text: 'CHOOSE FILE' })),
        ),
      );
    },
  };

  function render() {
    const needsVehicle = !['home', 'vehicle-form', 'options'].includes(S.view);
    if (needsVehicle && !vehicle()) S.view = 'home';
    renderHud();
    $('#view').replaceChildren((views[S.view] || views.home)());
    gusBrain();
    drawScene();
  }

  // ---------- chrome ----------
  function applyTheme() { document.documentElement.dataset.theme = LS.get('theme', 'gbc'); }
  function toggleSound() {
    snd.on = !snd.on;
    LS.set('sound', snd.on);
    $('#mute').textContent = snd.on ? 'SOUND ON' : 'SOUND OFF';
    if (snd.on) snd.ok();
  }
  $('#mute').textContent = snd.on ? 'SOUND ON' : 'SOUND OFF';
  $('#mute').addEventListener('click', toggleSound);

  document.addEventListener('click', (e) => { if (e.target.closest('button, a.btn, label.btn')) snd.select(); });

  // D-pad: arrows move between buttons, Escape goes back.
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape' && !$('#title').hidden) return;
    if (e.key === 'Escape' && S.view !== 'home') { e.preventDefault(); return go('home'); }
    if (typing || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const items = [...document.querySelectorAll('#dialog button, #view button, #view a.btn')].filter((el) => el.offsetParent);
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement);
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    items[idx < 0 ? 0 : (idx + step + items.length) % items.length].focus();
    snd.blip();
  });

  function titleScreen() {
    let seen = false;
    try { seen = sessionStorage.getItem('gb.started') === '1'; } catch { /* ignore */ }
    if (seen) return;
    const t = $('#title');
    t.hidden = false;
    Sprites.scene($('#title-art').getContext('2d'), { color: vehicle()?.color || 'red', frame: 0, mood: 'great', showCar: true });
    const start = () => {
      t.hidden = true;
      try { sessionStorage.setItem('gb.started', '1'); } catch { /* ignore */ }
      snd.fanfare();
      document.removeEventListener('keydown', onKey);
      gus.key = null;
      render();
    };
    const onKey = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } };
    $('#start').addEventListener('click', start, { once: true });
    document.addEventListener('keydown', onKey);
    $('#start').focus();
  }

  applyTheme();
  load().then(() => { render(); titleScreen(); }).catch((e) => {
    $('#view').replaceChildren(h('p', { class: 'empty', text: 'COULD NOT REACH THE SERVER. ' + e.message }));
  });
})();
