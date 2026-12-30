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

  const mi = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
  const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const fdate = (s) => { const [y, m, d] = s.split('-'); return `${MONTHS[m - 1]} ${Number(d)} ${y}`; };
  const plural = (n, w) => `${mi(n)} ${w}${n === 1 ? '' : 's'}`;
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  // Wording for the vehicle's meter: an odometer in miles or an hour meter.
  const HR = { u: 'hr', U: 'HR', meter: 'hour meter', METER: 'HOURS', word: 'hours', per: 'HOUR', stale: 30, jump: 500, mode: 'decimal' };
  const MI = { u: 'mi', U: 'MI', meter: 'odometer', METER: 'ODOMETER', word: 'miles', per: 'MILE', stale: 14, jump: 10000, mode: 'numeric' };
  const KM = { u: 'km', U: 'KM', meter: 'odometer', METER: 'ODOMETER', word: 'kilometers', per: 'KM', stale: 14, jump: 16000, mode: 'numeric' };
  const unitOf = (v) => ({ hr: HR, km: KM }[v?.unit] || MI);
  const daysApart = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
  const NOUN = { car: 'car', boat: 'boat', offroad: 'machine' };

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
  const S = { state: null, vid: LS.get('vid', null), view: 'home', arg: null, signedOut: false, token: null };
  const vehicle = () => S.state?.vehicles.find((v) => v.id === S.vid) || null;
  const sso = () => S.state?.auth.mode === 'oidc';

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { S.signedOut = true; titleScreen(); }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function load() {
    S.state = await api('GET', '/api/state');
    // Announce trophies earned since this browser last looked (not on the very first load).
    const key = 'trophies:' + S.state.me.id, seen = LS.get(key, null);
    const fresh = seen ? S.state.trophies.filter((t) => t.earned && !seen.includes(t.id)) : [];
    LS.set(key, S.state.trophies.filter((t) => t.earned).map((t) => t.id));
    if (fresh.length) setTimeout(() => { snd.fanfare(); toast(`TROPHY UNLOCKED: ${fresh.map((t) => t.name).join(', ')}`); }, 1800);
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

  const ATTACH = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];
  // Sends files to a service record one at a time. Returns how many made it.
  async function uploadFiles(logId, files) {
    let ok = 0;
    for (const f of files) {
      if (!ATTACH.includes(f.type)) { snd.bad(); toast(`${f.name}: PHOTOS AND PDFS ONLY`); continue; }
      const res = await fetch(`/api/logs/${logId}/attachments`, { method: 'POST', headers: { 'Content-Type': f.type, 'X-Filename': encodeURIComponent(f.name) }, body: f }).catch(() => null);
      if (res?.ok) ok++;
      else { snd.bad(); toast((res && (await res.json().catch(() => ({}))).error) || 'UPLOAD FAILED'); }
    }
    return ok;
  }

  function go(view, arg = null) {
    S.view = view;
    S.arg = arg;
    gus.lock = false;
    render();
    $('#view').querySelector('h2, button, input')?.focus({ preventScroll: true });
    if (view !== 'home') $('#dialog').scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function selectVehicle(id) {
    S.vid = id;
    LS.set('vid', id);
    snd.ok();
    gus.key = null;
    render();
  }

  // ---------- Gus (dialog box) ----------
  const gus = { key: null, lock: false, timer: null, talking: false, finish: null };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const unlock = () => { gus.lock = false; gus.key = null; render(); };

  /** say({ key, text, choices: [{label, fn, primary}], input: {placeholder, label, mode, button, fn}, lock }) */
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
        const inp = h('input', { type: 'text', inputmode: o.input.mode || 'numeric', placeholder: o.input.placeholder || '', 'aria-label': o.input.label, class: 'dlg-input' });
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

  const TIPS = {
    car: [
      'Check your tire pressure once a month. The right number is on the sticker inside the driver door, not on the tire.',
      'Squealing when you brake? That is the wear indicator talking. Come see me.',
      'Keep your receipts. A full service history is worth real money at trade-in time.',
      'Wiper blades streaking? They are cheap. Swap them before the next big storm.',
      'Short trips are hard on oil. If that is most of your driving, change it sooner.',
      'A penny in the tread: if you can see all of Lincoln\'s head, it is time for tires.',
      'Top off the washer fluid. Future you will be grateful.',
      'Check your spare tire pressure too. Nobody ever does.',
    ],
    boat: [
      'Flush the engine with fresh water after every salt or brackish run.',
      'No steady stream from the tell-tale? Shut it down. That is your cooling water.',
      'Put the drain plug in. Then check that you put the drain plug in.',
      'Fuel with ethanol goes stale fast. Use stabilizer if she is going to sit.',
      'Check the trailer lights and tire pressure before every tow, not after.',
      'Flares and extinguishers have dates on them. Read them once a season.',
      'Fishing line behind the prop will eat a seal. Pull the prop once a year and look.',
    ],
    offroad: [
      'A dirty air filter is the fastest way to kill an engine in the dust. Clean it often.',
      'Check lug nuts and axle nuts before a big ride. Vibration loosens everything.',
      'Tire pressure is low on these, and a couple of PSI changes everything. Use a low-pressure gauge.',
      'Mud holds water against bearings and seals. Wash it off before it bakes on.',
      'Keep the battery on a tender when it sits.',
      'A torn CV boot is a cheap fix today and a whole axle next month.',
      'Stale fuel gums up small engines. Run stabilizer or drain it for storage.',
    ],
  };
  let tipIdx = 0;
  const tipOffset = Math.floor(Math.random() * 97);

  // Things Gus has noticed in the history. These come up before the generic tips.
  function insights(v, u) {
    const out = [], today = S.state.today;
    const year = Number(today.slice(0, 4));
    const spent = (y) => v.logs.filter((l) => l.date.startsWith(String(y))).reduce((t, l) => t + l.cost_cents, 0);
    if (spent(year) && spent(year - 1)) out.push(`You've put ${money(spent(year))} into ${v.name} this year, against ${money(spent(year - 1))} last year.`);
    for (const s of v.schedule) {
      if (!s.interval_miles) continue;
      const done = v.logs.filter((l) => l.item_ids.includes(s.id)).map((l) => l.odometer).sort((a, b) => a - b);
      if (done.length < 3) continue;
      const avg = (done[done.length - 1] - done[0]) / (done.length - 1);
      if (avg > s.interval_miles * 1.15) {
        out.push(`I've noticed ${s.name} usually runs about ${mi(Math.round(avg - s.interval_miles))} ${u.u} past its interval. Stretch the interval under SCHEDULE if that's on purpose, or come see me sooner.`);
        break;
      }
    }
    if (v.logs.length && daysApart(v.logs[0].date, today) > 240) {
      out.push(`Nothing's been logged on ${v.name} in ${span(daysApart(v.logs[0].date, today))}. Either it's running perfect or the paperwork's behind.`);
    }
    const tank = v.fuel.entries.find((e) => e.economy != null), avg = v.fuel.average;
    if (tank && avg && (v.unit === 'mi' ? tank.economy < avg * 0.85 : tank.economy > avg * 1.15)) {
      out.push(`Your last tank came in at ${tank.economy} ${X.econLabel(v)}, off your usual ${avg}. Check tire pressure and the air filter.`);
    }
    return out;
  }

  const span = (days) => (days >= 90 ? plural(Math.round(days / 30.44), 'month') : plural(days, 'day'));
  const dueText = (s, u) => {
    const parts = [];
    if (s.miles_left != null) parts.push(s.miles_left <= 0 ? `${mi(-s.miles_left)} ${u.u} over` : `${mi(s.miles_left)} ${u.u}`);
    if (s.days_left != null) parts.push(s.days_left < 0 ? `${span(-s.days_left)} late` : span(s.days_left));
    return parts;
  };

  async function submitOdometer(raw, confirmed) {
    const v = vehicle(), u = unitOf(v);
    const n = Number(String(raw).replace(/[,\s]/g, ''));
    const valid = Number.isFinite(n) && n > 0 && (u.u === 'hr' ? Math.abs(n * 10 - Math.round(n * 10)) < 1e-6 : Number.isInteger(n));
    if (!valid) { snd.bad(); return toast(u.u === 'hr' ? 'Type the hours as a number, like 212.4.' : 'Type the mileage as a whole number.'); }
    if (n < v.odometer) {
      snd.bad();
      return say({ text: `Meters don't run backwards, friend. Last I saw was ${mi(v.odometer)}. If that one was a typo, fix it under GARAGE.`, lock: true, choices: [{ label: 'OK', fn: unlock }] });
    }
    if (!confirmed && v.odometer && n - v.odometer > u.jump) {
      return say({
        text: `Whoa, that's ${mi(n - v.odometer)} ${u.word} since last time. You sure about ${mi(n)}?`, lock: true,
        choices: [{ label: 'YEP', primary: true, fn: () => submitOdometer(n, true) }, { label: 'OOPS', fn: unlock }],
      });
    }
    const before = v.odometer;
    gus.lock = false; gus.key = null;
    if (await act(() => api('POST', `/api/vehicles/${v.id}/odometer`, { miles: n }))) {
      snd.ok();
      toast(before ? `${u.METER} +${mi(n - before)} ${u.U}   +5 XP` : `${u.METER} SET   +5 XP`);
      if (S.view === 'odometer') go('home');
    }
  }

  // Decides what Gus says. Questions only come up on the home screen.
  function gusBrain() {
    if (gus.lock) return;
    const v = vehicle();
    if (!v) {
      if (S.view === 'options') return say({ key: 'view:options', text: 'Settings, backups and DLC packs live here.' });
      if (S.view !== 'home') return say({ key: 'new-vehicle', text: 'Tell me about your ride. Only the name is required. The rest you can fill in later.' });
      const hi = sso() && S.state.me.name ? `Hey ${S.state.me.name}!` : 'Hey there!';
      return say({
        key: 'welcome',
        text: `${hi} Name's Gus. I keep track of your car so you don't have to. What are we working on?`,
        choices: [
          { label: 'ADD MY CAR', primary: true, fn: () => go('vehicle-form') },
          { label: 'TRY A DEMO RAV4', fn: () => act(() => api('POST', '/api/demo')) },
        ],
      });
    }
    const u = unitOf(v), noun = NOUN[v.type] || 'car';
    const lines = {
      quests: `Here is everything on my list for this ${noun}, worst first.`,
      log: S.arg?.log ? 'Fixing the paperwork? Go ahead.' : "What'd you get done? Check off everything from this visit.",
      history: 'Every job on record. A paper trail is a beautiful thing.',
      schedule: 'These are the intervals I go by. Your owner\'s manual has the final say, so tweak them to match.',
      'schedule-form': `Leave ${u.word} or months blank if it only goes by one of them.`,
      garage: 'Your garage. Pick what we are talking about, or add another.',
      'vehicle-form': S.arg?.vehicle && sso() ? 'Change the details here. Share it with someone by their email and they can log work on it too.' : 'Tell me about your ride. Only the name is required.',
      stats: 'Here is the damage. Cheaper than a new engine, I promise.',
      options: 'Settings, backups and DLC packs. Back up now and then: I have seen hard drives die younger than timing belts.',
      odometer: u.u === 'hr' ? 'Read me the hour meter.' : 'Read me the number on the dash.',
      fuel: `Log every fill-up and I'll work out your ${X.econLabel(v)}. Each one counts as a meter reading too.`,
      glovebox: 'The glovebox: dates you can\'t miss, the part numbers you always have to look up, and recalls.',
      'date-form': 'Give it a repeat and I\'ll roll it forward each time you mark it done.',
      'spec-form': 'Copy it off the box or out of the manual. I won\'t guess at part numbers.',
      trophies: 'Your trophy shelf. Keep at it.',
    };
    if (S.view !== 'home') return say({ key: `view:${S.view}:${S.arg?.log?.id || ''}:${S.arg?.vehicle?.id || ''}`, text: lines[S.view] || '...' });

    // 1. stale meter reading
    const okey = `odo:${v.id}`;
    if ((v.odometer_date == null || v.odometer_age_days >= u.stale) && !snoozed(okey)) {
      const guess = v.estimate && v.estimate.miles > v.odometer ? ` By my math you're around ${mi(v.estimate.miles)}.` : '';
      return say({
        key: okey,
        text: v.odometer_date == null
          ? `I don't have ${u.u === 'hr' ? 'engine hours' : 'a mileage'} for ${v.name} yet. What does the ${u.meter} say?`
          : `It's been ${v.odometer_age_days} days since you gave me a reading on ${v.name}.${guess} What's the ${u.meter} at now?`,
        input: { label: `${u.meter} reading`, placeholder: u.METER, mode: u.mode, button: 'UPDATE', fn: (val) => submitOdometer(val) },
        choices: [{ label: 'LATER', fn: () => { snooze(okey, u.u === 'hr' ? 7 : 3); gus.key = null; render(); } }],
      });
    }
    // 2. overdue
    const pick = (status) => v.schedule.find((s) => s.status === status && !snoozed(`item:${s.id}`));
    const over = pick('overdue');
    if (over) {
      return say({
        key: `over:${over.id}`,
        text: `${over.name} is overdue (${dueText(over, u).join(', ')}). Did you get it done?`,
        choices: [
          { label: 'YEP, LOG IT', primary: true, fn: () => go('log', { items: [over.id] }) },
          { label: 'NOT YET', fn: () => { snooze(`item:${over.id}`, 1); gus.key = null; render(); } },
        ],
      });
    }
    // 3. renewal dates
    const dd = v.dates.find((d) => d.status !== 'ok' && !snoozed(`date:${d.id}`));
    if (dd) {
      const late = dd.status === 'overdue';
      return say({
        key: `date:${dd.id}:${dd.due_date}`,
        text: late ? `${dd.name} was due ${fdate(dd.due_date)}. Did that get handled?`
          : `${dd.name} is due ${fdate(dd.due_date)}, ${dd.days_left === 0 ? 'today' : 'in ' + plural(dd.days_left, 'day')}. Don't let it sneak up on you.`,
        choices: [
          { label: 'DONE', primary: late, fn: () => act(() => api('POST', `/api/dates/${dd.id}/done`)) },
          { label: late ? 'NOT YET' : 'GOT IT', primary: !late, fn: () => { snooze(`date:${dd.id}`, late ? 1 : 7); gus.key = null; render(); } },
        ],
      });
    }
    // 4. never recorded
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
    // 5. coming up
    const soon = pick('soon');
    if (soon) {
      return say({
        key: `soon:${soon.id}`,
        text: `Heads up: ${soon.name} is coming due (${dueText(soon, u).join(' or ')} left). Might be time to book it.`,
        choices: [
          { label: 'ALREADY DID IT', fn: () => go('log', { items: [soon.id] }) },
          { label: 'GOT IT', primary: true, fn: () => { snooze(`item:${soon.id}`, 3); gus.key = null; render(); } },
        ],
      });
    }
    // 6. recalls (cars only; NHTSA is asked only when you say so)
    if (v.type === 'car') {
      const rk = `recall:${v.id}`, model = [v.year, v.make, v.model].filter(Boolean).join(' ');
      if (v.recall.open && !snoozed(rk)) {
        return say({
          key: rk + ':open',
          text: `NHTSA has ${plural(v.recall.open, 'open recall')} on file for the ${model}. Recall work is free at a dealer.`,
          choices: [{ label: 'SHOW ME', primary: true, fn: () => go('glovebox') }, { label: 'LATER', fn: () => { snooze(rk, 14); gus.key = null; render(); } }],
        });
      }
      if (!v.recall.checked && v.year && v.make && v.model && !snoozed(rk + ':ask')) {
        return say({
          key: rk + ':ask',
          text: `Want me to check NHTSA for safety recalls on your ${model}? Only the year, make and model get sent.`,
          choices: [
            { label: 'CHECK', primary: true, fn: async () => {
              const out = await act(() => api('POST', `/api/vehicles/${v.id}/recalls/check`));
              if (out) toast(out.count ? `${plural(out.count, 'RECALL')} ON FILE`.toUpperCase() : 'NO RECALLS ON FILE');
            } },
            { label: 'NO THANKS', fn: () => { snooze(rk + ':ask', 3650); gus.key = null; render(); } },
          ],
        });
      }
    }
    // 7. nothing to nag about: something from the history first, then general tips
    const waiting = v.schedule.some((s) => s.status !== 'ok');
    const base = TIPS[v.type] || TIPS.car;
    const tips = [...insights(v, u), ...base.map((_, i) => base[(i + tipOffset) % base.length])];
    say({
      key: `tip:${tipIdx}:${v.id}`,
      text: (waiting ? '' : `${v.name} is in great shape. `) + tips[tipIdx % tips.length],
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
    if (!v) { box.replaceChildren(h('div', { class: 'hud-name', text: 'GARAGE EMPTY' })); return; }
    const u = unitOf(v);
    const sub = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
    const all = st.vehicles;
    const step = (d) => () => selectVehicle(all[(all.findIndex((x) => x.id === v.id) + d + all.length) % all.length].id);
    const switcher = all.length > 1 && S.view === 'home'
      ? h('span', { class: 'switcher' },
        h('button', { type: 'button', class: 'btn mini', text: '<', 'aria-label': 'Previous vehicle', onclick: step(-1) }),
        h('button', { type: 'button', class: 'btn mini', text: '>', 'aria-label': 'Next vehicle', onclick: step(1) }))
      : null;
    box.replaceChildren(...[
      h('div', { class: 'hud-row' }, h('span', { class: 'hud-name', text: v.name }), switcher, h('span', { class: 'hud-lv', text: `LV${st.level} ${levelTitle(st.level)}` })),
      sub && sub.toUpperCase() !== v.name.toUpperCase() ? h('div', { class: 'hud-sub', text: sub }) : null,
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'HP' }), bar(v.hp / 100, hpClass(v.hp)), h('span', { class: 'num', text: `${v.hp}/100` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'XP' }), bar((st.xp - st.level_xp) / (st.next_level_xp - st.level_xp), 'xp'), h('span', { class: 'num', text: `${st.xp}/${st.next_level_xp}` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: u.u === 'hr' ? 'HRS' : 'ODO' }), h('span', { class: 'odo', text: v.odometer ? `${mi(v.odometer)} ${u.U}` : '------' })),
    ].filter(Boolean)); // replaceChildren would print a null as text
  }

  let frame = 0;
  function drawScene() {
    const v = S.state && vehicle();
    const mood = !v ? 'ok' : v.schedule.some((s) => s.status === 'overdue') ? 'bad' : v.schedule.every((s) => s.status === 'ok') ? 'great' : 'ok';
    Sprites.scene($('#scene').getContext('2d'), { color: v?.color, type: v?.type, style: v?.style, frame, mood, showCar: !!v });
    Sprites.face($('#portrait').getContext('2d'), gus.talking ? (frame % 2 ? 'talk' : 'idle') : frame % 12 === 11 ? 'blink' : 'idle');
  }
  setInterval(() => { frame++; drawScene(); }, reduceMotion ? 1500 : 260);

  // ---------- views ----------
  const backTo = (view) => h('button', { type: 'button', class: 'btn back', text: '< BACK', onclick: () => go(view) });
  const head = (title, back = 'home') => h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: title }), backTo(back));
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
      const item = (label, view, badge) => h('button', { type: 'button', class: 'menu-item', onclick: () => go(view) }, h('span', { text: label }), badge ? h('span', { class: 'badge bad', text: badge }) : null);
      if (!v) return h('nav', { class: 'menu', 'aria-label': 'Main menu' }, item('OPTIONS', 'options'));
      const n = v.schedule.filter((s) => s.status === 'overdue' || s.status === 'soon').length;
      return h('nav', { class: 'menu', 'aria-label': 'Main menu' },
        item('QUESTS', 'quests', n || null),
        item('LOG SERVICE', 'log'),
        item('FUEL', 'fuel'),
        item(unitOf(v).METER, 'odometer'),
        item('HISTORY', 'history'),
        item('SCHEDULE', 'schedule'),
        item('GLOVEBOX', 'glovebox', v.dates.filter((d) => d.status !== 'ok').length + v.recall.open || null),
        item('STATS', 'stats'),
        item('TROPHIES', 'trophies'),
        item('GARAGE', 'garage'),
        item('OPTIONS', 'options'),
      );
    },

    quests() {
      const v = vehicle(), u = unitOf(v);
      const items = [...v.schedule].sort((a, b) => ORDER[a.status] - ORDER[b.status] || wear(b) - wear(a));
      return h('div', {}, head('QUESTS'),
        items.length ? null : h('p', { class: 'empty', text: 'NO SCHEDULE YET. ADD ITEMS UNDER SCHEDULE.' }),
        h('ul', { class: 'cards' }, items.map((s) => {
          const parts = dueText(s, u);
          const detail = s.status === 'unknown' ? 'NO RECORD YET'
            : !parts.length ? 'NO INTERVAL SET'
            : s.status === 'overdue' ? parts.join(' / ').toUpperCase()
            : 'DUE IN ' + parts.join(' OR ').toUpperCase();
          const last = s.last ? `${s.last.source === 'log' ? 'LAST DONE' : 'TRACKING SINCE'} ${fdate(s.last.date)} @ ${mi(s.last.odometer)} ${u.U}` : null;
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
      const v = vehicle(), u = unitOf(v), log = S.arg?.log;
      const checked = new Set(log ? log.item_ids : S.arg?.items || []);
      const autoTitle = log && v.schedule.filter((s) => checked.has(s.id)).map((s) => s.name).join(' + ') === log.title;
      const form = h('form', { class: 'form' },
        h('div', { class: 'row2' },
          field('DATE', inp('date', log?.date || S.state.today, { type: 'date', required: true, max: S.state.today })),
          field(u.METER, inp('odometer', log?.odometer ?? (v.odometer || ''), { inputmode: u.mode, required: true })),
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
        log ? null : field('RECEIPTS / PHOTOS', h('input', { type: 'file', name: 'files', multiple: true, accept: 'image/*,application/pdf' }), 'Optional. Photos or PDFs, up to 10 MB each.'),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: log ? 'SAVE CHANGES' : 'SAVE RECORD' })),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(form);
        d.item_ids = [...form.querySelectorAll('input[name=item]:checked')].map((c) => Number(c.value));
        delete d.item;
        delete d.files;
        const files = log ? [] : [...form.querySelector('input[name=files]').files];
        const before = S.state.xp, lvBefore = S.state.level;
        S.view = log ? 'history' : 'home';
        const ok = await act(() => api(log ? 'PUT' : 'POST', log ? `/api/logs/${log.id}` : `/api/vehicles/${v.id}/logs`, d));
        if (!ok) { S.view = 'log'; return; }
        if (log) { snd.ok(); toast('RECORD UPDATED'); return; }
        if (files.length && (await uploadFiles(ok.id, files))) { await load(); render(); }
        const gained = S.state.xp - before, lvUp = S.state.level > lvBefore;
        snd.fanfare();
        gus.key = null;
        say({
          lock: true,
          text: `Nice work! That's in the books. +${gained} XP.` + (lvUp ? ` You made LEVEL ${S.state.level}: ${levelTitle(S.state.level)}!` : ''),
          choices: [{ label: 'OK', primary: true, fn: unlock }],
        });
        window.scrollTo(0, 0);
      });
      return h('div', {}, head(log ? 'EDIT RECORD' : 'LOG SERVICE', log ? 'history' : 'home'), form);
    },

    odometer() {
      const v = vehicle(), u = unitOf(v);
      const form = h('form', { class: 'form' },
        field(`CURRENT ${u.METER}`, inp('miles', '', { inputmode: u.mode, required: true, placeholder: v.odometer ? mi(v.odometer) : u.METER }),
          v.odometer_date ? `Last reading: ${mi(v.odometer)} ${u.u} on ${fdate(v.odometer_date)}.` + (v.estimate ? ` You average about ${v.estimate.per_day} ${u.u} a day.` : '') : null),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'UPDATE' })),
      );
      form.addEventListener('submit', (e) => { e.preventDefault(); submitOdometer(formData(form).miles); });
      return h('div', {}, head(u.METER), form);
    },

    history() {
      const v = vehicle(), u = unitOf(v);
      const total = v.logs.reduce((t, l) => t + l.cost_cents, 0);
      const shared = v.members.length > 1;
      return h('div', {}, head('HISTORY'),
        h('div', { class: 'summary' }, h('span', { text: `${plural(v.logs.length, 'record').toUpperCase()}  TOTAL ${money(total)}` }),
          v.logs.length ? h('a', { class: 'btn', href: `/api/vehicles/${v.id}/logs.csv`, download: '', text: 'CSV' }) : null),
        v.logs.length ? null : h('p', { class: 'empty', text: 'NOTHING LOGGED YET.' }),
        h('ul', { class: 'cards' }, v.logs.map((l) => h('li', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: l.title }), l.cost_cents ? h('span', { class: 'cost', text: money(l.cost_cents) }) : null),
          h('div', { class: 'card-meta', text: `${fdate(l.date)} @ ${mi(l.odometer)} ${u.U}${l.shop ? ' / ' + l.shop.toUpperCase() : ''}${shared && l.by ? ' / BY ' + l.by.toUpperCase() : ''}` }),
          l.notes ? h('p', { class: 'notes', text: l.notes }) : null,
          l.attachments.length ? h('div', { class: 'thumbs' }, l.attachments.map((a) => {
            const url = `/api/attachments/${a.id}`;
            const x = dangerBtn('X', () => act(() => api('DELETE', url)));
            x.classList.add('mini');
            x.setAttribute('aria-label', `Remove ${a.filename}`);
            return h('span', { class: 'thumb' },
              /^image\/(jpeg|png|webp)$/.test(a.mime)
                ? h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: a.filename, loading: 'lazy' }))
                : h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener', text: a.filename }),
              x);
          })) : null,
          h('div', { class: 'card-actions' },
            h('button', { type: 'button', class: 'btn', text: 'EDIT', onclick: () => go('log', { log: l }) }),
            h('label', { class: 'btn', for: `file-${l.id}`, text: '+ FILE' }),
            h('input', { type: 'file', id: `file-${l.id}`, class: 'sr-only', multiple: true, accept: 'image/*,application/pdf', onchange: async (e) => {
              const n = await uploadFiles(l.id, [...e.target.files]);
              await load(); render();
              if (n) { snd.ok(); toast(`${plural(n, 'FILE')} ATTACHED`.toUpperCase()); }
            } }),
            dangerBtn('DELETE', () => act(() => api('DELETE', `/api/logs/${l.id}`))),
          ),
        ))),
      );
    },

    schedule() {
      const v = vehicle(), u = unitOf(v);
      const every = (s) => [s.interval_miles && `${mi(s.interval_miles)} ${u.U}`, s.interval_months && `${s.interval_months} MO`].filter(Boolean).join(' / ') || 'NO INTERVAL';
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
      const v = vehicle(), u = unitOf(v), it = S.arg?.item;
      const form = h('form', { class: 'form' },
        field('NAME', inp('name', it?.name, { required: true, maxlength: 40 })),
        h('div', { class: 'row2' },
          field(`EVERY (${u.word.toUpperCase()})`, inp('interval_miles', it?.interval_miles, { inputmode: u.mode })),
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
      return h('div', {}, head(it ? 'EDIT ITEM' : 'NEW ITEM', 'schedule'), form);
    },

    garage() {
      const v = vehicle(), me = S.state.me;
      const swatch = (c) => { const s = h('span', { class: 'swatch' }); s.style.background = Sprites.PAINT[c]?.[0] || '#888'; return s; };
      const typeLabel = (x) => (x.type !== 'car' ? S.state.types[x.type]?.label : null);
      const sharing = (x) => {
        if (x.members.length < 2 && !x.invites.length) return null;
        if (x.role !== 'owner') return 'OWNER: ' + (x.members.find((m) => m.role === 'owner')?.name || '?').toUpperCase();
        const names = [...x.members.filter((m) => m.id !== me.id).map((m) => m.name), ...x.invites.map((e) => e + ' (invited)')];
        return 'SHARED WITH ' + names.join(', ').toUpperCase();
      };
      return h('div', {}, head('GARAGE'),
        h('ul', { class: 'cards' }, S.state.vehicles.map((x) => h('li', { class: 'card' + (x.id === S.vid ? ' active' : '') },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title' }, swatch(x.color), ' ' + x.name), x.id === S.vid ? h('span', { class: 'badge ok', text: 'ACTIVE' }) : null),
          h('div', { class: 'card-meta', text: [typeLabel(x), [x.year, x.make, x.model, x.trim].filter(Boolean).join(' ').toUpperCase(), x.odometer ? `${mi(x.odometer)} ${unitOf(x).U}` : null, x.plate || null].filter(Boolean).join(' / ') }),
          x.vin ? h('div', { class: 'card-meta', text: (x.type === 'boat' ? 'HIN ' : 'VIN ') + x.vin }) : null,
          sharing(x) ? h('div', { class: 'card-meta', text: sharing(x) }) : null,
          h('div', { class: 'card-actions' },
            x.id !== S.vid ? h('button', { type: 'button', class: 'btn primary', text: 'SELECT', onclick: () => selectVehicle(x.id) }) : null,
            x.role === 'owner'
              ? h('button', { type: 'button', class: 'btn', text: sso() ? 'EDIT / SHARE' : 'EDIT', 'aria-label': `Edit ${x.name}`, onclick: () => go('vehicle-form', { vehicle: x }) })
              : dangerBtn('LEAVE', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { user_id: me.id }))),
          ),
        ))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: '+ ADD VEHICLE', onclick: () => go('vehicle-form', {}) })),
        v && v.readings.length ? h('div', {}, h('h3', { text: `${unitOf(v).METER} LOG: ${v.name}` }),
          h('ul', { class: 'rows' }, v.readings.slice(0, 30).map((r) => h('li', {},
            h('span', { text: `${fdate(r.date)}  ${mi(r.miles)} ${unitOf(v).U}` }),
            r.log_id || r.fuel_id ? h('span', { class: 'hint', text: r.log_id ? 'SERVICE' : 'FUEL' }) : dangerBtn('X', () => act(() => api('DELETE', `/api/readings/${r.id}`))),
          )))) : null,
      );
    },

    'vehicle-form'() {
      const x = S.arg?.vehicle && S.state.vehicles.find((y) => y.id === S.arg.vehicle.id);
      const st = S.state;
      const UNIT_NAMES = { mi: 'MILES', km: 'KILOMETERS', hr: 'ENGINE HOURS' };
      const BODIES = { suv: 'SUV / CROSSOVER', sedan: 'SEDAN', truck: 'PICKUP', moto: 'MOTORCYCLE' };
      // Types you can add: cars always, the rest only with their DLC pack switched on.
      const types = Object.entries(st.types).filter(([, t]) => !t.dlc || st.settings.dlc[t.dlc]);
      const typeSel = h('select', { name: 'type' }, types.map(([k, t]) => h('option', { value: k, text: t.label })));
      const unitSel = h('select', { name: 'unit' });
      const typeField = field('TYPE', typeSel), unitField = field('TRACK BY', unitSel);
      const styleField = field('BODY', h('select', { name: 'style' }, Object.entries(BODIES).map(([k, l]) => h('option', { value: k, selected: (x?.style || 'suv') === k, text: l }))));
      const odoLabel = h('span', { class: 'field-label', text: 'ODOMETER' });
      const odoInput = inp('odometer', '', { inputmode: 'decimal', placeholder: 'MILES' });
      const vinLabel = h('span', { class: 'field-label', text: 'VIN' });
      const plateLabel = h('span', { class: 'field-label', text: 'PLATE' });
      const decodeBtn = h('button', { type: 'button', class: 'btn', text: 'DECODE', title: 'Look the VIN up at NHTSA and fill in year, make and model' });
      const sync = (typeChanged) => {
        const t = x ? x.type : typeSel.value;
        if (!x) {
          if (typeChanged) unitSel.replaceChildren(...st.types[t].units.map((k) => h('option', { value: k, text: UNIT_NAMES[k] })));
          typeField.hidden = types.length < 2;
          unitField.hidden = st.types[t].units.length < 2;
          odoLabel.textContent = unitSel.value === 'hr' ? 'ENGINE HOURS' : 'ODOMETER';
          odoInput.placeholder = unitSel.value === 'hr' ? 'HOURS' : UNIT_NAMES[unitSel.value];
        }
        styleField.hidden = t !== 'car';
        decodeBtn.hidden = t !== 'car';
        vinLabel.textContent = t === 'boat' ? 'HULL ID' : 'VIN';
        plateLabel.textContent = t === 'boat' ? 'REG NO.' : 'PLATE';
      };
      typeSel.addEventListener('change', () => sync(true));
      unitSel.addEventListener('change', () => sync(false));
      const form = h('form', { class: 'form' },
        x ? null : h('div', { class: 'row2' }, typeField, unitField),
        field('NICKNAME', inp('name', x?.name, { required: true, maxlength: 24, placeholder: 'RAV4' })),
        h('div', { class: 'inline' }, h('label', { class: 'field' }, vinLabel, inp('vin', x?.vin, { maxlength: 17 })), decodeBtn),
        h('div', { class: 'row2' },
          field('YEAR', inp('year', x?.year, { inputmode: 'numeric', maxlength: 4 })),
          field('MAKE', inp('make', x?.make, { maxlength: 40, placeholder: 'TOYOTA' })),
        ),
        h('div', { class: 'row2' },
          field('MODEL', inp('model', x?.model, { maxlength: 40, placeholder: 'RAV4' })),
          field('TRIM', inp('trim', x?.trim, { maxlength: 40 })),
        ),
        h('div', { class: 'row2' },
          h('label', { class: 'field' }, plateLabel, inp('plate', x?.plate, { maxlength: 12 })),
          field('PAINT', h('select', { name: 'color' }, Object.keys(Sprites.PAINT).map((c) => h('option', { value: c, selected: (x?.color || 'red') === c, text: c.toUpperCase() })))),
        ),
        h('div', { class: 'row2' },
          styleField,
          x ? null : h('label', { class: 'field' }, odoLabel, odoInput),
        ),
        x ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'std', checked: true }), h('span', { text: 'START WITH THE STANDARD SCHEDULE' })),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: x ? 'SAVE' : 'ADD TO GARAGE' }),
          x ? dangerBtn('DELETE', async () => { S.view = 'garage'; if (!(await act(() => api('DELETE', `/api/vehicles/${x.id}`)))) S.view = 'vehicle-form'; else if (!S.state.vehicles.length) go('home'); }) : null,
        ),
      );
      sync(true);
      // VIN lookup at NHTSA (free). Only the VIN is sent, and only when this button is pressed.
      decodeBtn.addEventListener('click', async () => {
        const el = (n) => form.querySelector(`[name=${n}]`);
        try {
          toast('ASKING NHTSA...');
          const r = await api('POST', '/api/vin/decode', { vin: el('vin').value });
          for (const k of ['year', 'make', 'model', 'trim']) if (r[k]) el(k).value = r[k];
          if (!el('name').value && r.model) el('name').value = String(r.model).slice(0, 24);
          snd.ok();
          toast(`${[r.year, r.make, r.model].filter(Boolean).join(' ')} FOUND`.toUpperCase());
        } catch (e) { snd.bad(); toast(e.message); }
      });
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

      // Sharing (needs sign-in): members can log work and readings, only the owner can edit, share or delete.
      let share = null;
      if (x && sso()) {
        const email = h('input', { type: 'email', placeholder: 'THEIR EMAIL', 'aria-label': 'Email to share with', autocomplete: 'off' });
        const send = async () => {
          if (!email.value.trim()) return;
          const who = email.value.trim();
          const r = await act(() => api('POST', `/api/vehicles/${x.id}/share`, { email: who }));
          if (r) { snd.ok(); toast(r.status === 'added' ? `SHARED WITH ${who.toUpperCase()}` : `${who.toUpperCase()} WILL GET IT WHEN THEY FIRST SIGN IN`); }
        };
        email.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
        share = h('div', {}, h('h3', { text: 'SHARED WITH' }),
          h('ul', { class: 'rows' },
            x.members.map((m) => h('li', {}, h('span', { text: `${m.name.toUpperCase()}${m.email ? ' ' + m.email : ''}` }),
              m.role === 'owner' ? h('span', { class: 'hint', text: 'OWNER' }) : [
                dangerBtn('MAKE OWNER', async () => {
                  S.view = 'garage';
                  if (await act(() => api('POST', `/api/vehicles/${x.id}/transfer`, { user_id: m.id }))) { snd.ok(); toast(`${m.name.toUpperCase()} NOW OWNS ${x.name.toUpperCase()}`); } else S.view = 'vehicle-form';
                }),
                dangerBtn('X', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { user_id: m.id }))),
              ])),
            x.invites.map((em) => h('li', {}, h('span', { text: em }), h('span', { class: 'hint', text: 'INVITED' }),
              dangerBtn('X', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { email: em }))))),
          ),
          h('div', { class: 'share-row' }, email, h('button', { type: 'button', class: 'btn primary', text: 'SHARE', onclick: send })),
        );
      }
      return h('div', {}, head(x ? 'EDIT VEHICLE' : 'NEW VEHICLE', S.state.vehicles.length ? 'garage' : 'home'), form, share);
    },

    stats() {
      const v = vehicle(), u = unitOf(v), st = S.state;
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
          stat(`${u.word.toUpperCase()} TRACKED`, mi(miles)),
          stat(`COST PER ${u.per}`, miles ? '$' + (total / 100 / miles).toFixed(u.u === 'hr' ? 2 : 3) : '---'),
          stat(`${u.word.toUpperCase()} PER DAY`, v.estimate ? String(v.estimate.per_day) : '---'),
          v.fuel.entries.length ? stat('FUEL SPENT', money(v.fuel.total_cents)) : null,
          v.fuel.entries.length ? stat(`AVERAGE ${X.econLabel(v)}`, v.fuel.average != null ? String(v.fuel.average) : '---') : null,
        ),
        years.length ? h('div', {}, h('h3', { text: 'SPEND BY YEAR' }),
          h('ul', { class: 'yearbars' }, years.map((y) => h('li', {}, h('span', { class: 'lbl', text: y }), bar(byYear[y] / maxY, 'xp'), h('span', { class: 'num', text: money(byYear[y]) }))))) : null,
      );
    },

    options() {
      const st = S.state;
      const themes = { gbc: 'COLOR', dmg: 'CLASSIC GREEN', grape: 'GRAPE' };
      const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', id: 'import-file' });
      file.addEventListener('change', async () => {
        const f = file.files[0];
        if (!f) return;
        let data;
        try { data = JSON.parse(await f.text()); } catch { snd.bad(); return toast('That file is not valid JSON.'); }
        const n = Array.isArray(data.vehicles) ? data.vehicles.length : 0;
        gus.key = null;
        say({
          lock: true,
          text: `That backup has ${plural(n, 'vehicle')}. I'll add ${n === 1 ? 'it' : 'them'} to your garage as new entries. Nothing you have now gets touched. Go ahead?`,
          choices: [
            { label: 'RESTORE', primary: true, fn: async () => { gus.lock = false; gus.key = null; if (await act(() => api('POST', '/api/import', data))) { snd.ok(); toast('BACKUP RESTORED'); } } },
            { label: 'CANCEL', fn: unlock },
          ],
        });
        $('#dialog').scrollIntoView({ block: 'start' });
      });
      const packs = [
        { key: 'boats', name: 'BOAT PACK', blurb: 'Boats, engine hours, a marine schedule and a dock.', on: "BOAT PACK installed! Add a boat under GARAGE. I'll track engine hours for it, not miles." },
        { key: 'offroad', name: 'OFF-ROAD PACK', blurb: 'ATVs, UTVs and dirt bikes, by hours or miles.', on: 'OFF-ROAD PACK installed! Add your quad, side-by-side or bike under GARAGE.' },
      ];
      const toggle = async (p) => {
        const on = !st.settings.dlc[p.key];
        if (!(await act(() => api('PUT', '/api/me/settings', { dlc: { [p.key]: on } })))) return;
        if (on) {
          snd.fanfare();
          gus.key = null;
          say({ lock: true, text: p.on, choices: [{ label: 'ADD ONE NOW', primary: true, fn: () => go('vehicle-form', {}) }, { label: 'OK', fn: unlock }] });
          $('#dialog').scrollIntoView({ block: 'start' });
        } else toast(`${p.name} SWITCHED OFF`);
      };
      const reminders = () => {
        if (!st.features.reminders) return h('p', { class: 'hint', text: 'Not set up on this server. Set NTFY_URL to turn reminders on.' });
        const n = st.settings.notify;
        const topic = h('input', { type: 'text', value: n.topic, placeholder: 'TOPIC NAME', 'aria-label': 'ntfy topic', autocomplete: 'off', maxlength: 64 });
        const save = async (enabled) => {
          if (await act(() => api('PUT', '/api/me/settings', { notify: { topic: topic.value.trim(), enabled } }))) { snd.ok(); toast(enabled ? 'REMINDERS ON' : 'REMINDERS OFF'); }
        };
        return h('div', { class: 'form' },
          h('p', { class: 'hint', text: 'Gus sends a push through your ntfy server when something comes due. Pick a topic name and subscribe to it in the ntfy app.' }),
          h('div', { class: 'share-row' }, topic, h('button', { type: 'button', class: 'btn primary', text: n.enabled ? 'SAVE' : 'TURN ON', onclick: () => save(true) })),
          n.topic ? h('div', { class: 'form-actions' },
            h('button', { type: 'button', class: 'btn', text: 'SEND TEST', onclick: () => api('POST', '/api/me/notify/test').then(() => { snd.ok(); toast('TEST SENT'); }, (e) => { snd.bad(); toast(e.message); }) }),
            n.enabled ? h('button', { type: 'button', class: 'btn', text: 'TURN OFF', onclick: () => save(false) }) : null,
          ) : null,
        );
      };
      return h('div', {}, head('OPTIONS'),
        h('div', { class: 'form' },
          sso() ? h('div', { class: 'opt-row' }, h('span', { text: `PLAYER: ${(st.me.name || st.me.email).toUpperCase()}` }),
            h('button', { type: 'button', class: 'btn', text: 'SIGN OUT', onclick: async () => { await api('POST', '/auth/logout').catch(() => {}); location.reload(); } })) : null,
          field('SCREEN', h('select', { onchange: (e) => { LS.set('theme', e.target.value); applyTheme(); } },
            Object.entries(themes).map(([k, label]) => h('option', { value: k, selected: LS.get('theme', 'gbc') === k, text: label })))),
          h('div', { class: 'opt-row' }, h('span', { text: 'SOUND' }), h('button', { type: 'button', class: 'btn', text: snd.on ? 'ON' : 'OFF', onclick: () => { toggleSound(); render(); } })),
          h('div', { class: 'opt-row' }, h('span', { text: 'MUSIC' }), h('button', { type: 'button', class: 'btn', text: LS.get('music', false) ? 'ON' : 'OFF', onclick: () => {
            const on = !LS.get('music', false);
            LS.set('music', on);
            if (on) X.music.start(); else X.music.stop();
            render();
          } })),
          h('div', { class: 'opt-row' }, h('span', { text: 'BACKUP (JSON)' }), h('a', { class: 'btn', href: '/api/export', download: '', text: 'DOWNLOAD' })),
          h('div', { class: 'opt-row' }, h('span', { text: 'RESTORE BACKUP' }), file, h('label', { class: 'btn', for: 'import-file', text: 'CHOOSE FILE' })),
        ),
        h('h3', { text: 'PUSH REMINDERS' }),
        reminders(),
        h('h3', { text: 'DASHBOARD TOKEN' }),
        h('p', { class: 'hint', text: 'A read-only key for /api/summary, for Home Assistant and other dashboards.' }),
        S.token ? field('COPY IT NOW. IT IS NOT SHOWN AGAIN.', h('input', { type: 'text', readonly: true, class: 'token', value: S.token, onfocus: (e) => e.target.select() })) : null,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', text: st.features.api_token ? 'REPLACE TOKEN' : 'CREATE TOKEN', onclick: async () => {
            const out = await act(() => api('POST', '/api/me/token'));
            if (out) { S.token = out.token; snd.ok(); render(); }
          } }),
          st.features.api_token ? dangerBtn('REVOKE', async () => { S.token = null; await act(() => api('DELETE', '/api/me/token')); }) : null,
        ),
        h('h3', { text: 'DLC PACKS' }),
        h('ul', { class: 'cards' }, packs.map((p) => {
          const on = st.settings.dlc[p.key];
          return h('li', { class: 'card' + (on ? ' active' : '') },
            h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: p.name }),
              h('button', { type: 'button', class: 'btn' + (on ? '' : ' primary'), text: on ? 'ON' : 'OFF', role: 'switch', 'aria-checked': String(on), 'aria-label': p.name, onclick: () => toggle(p) })),
            h('div', { class: 'card-meta', text: p.blurb.toUpperCase() }),
          );
        })),
      );
    },
  };

  const X = window.GBExtras({ h, api, act, go, S, vehicle, unitOf, mi, money, fdate, plural, head, field, inp, formData, dangerBtn, bar, snd, toast });
  Object.assign(views, X.views);
  // Browsers only allow audio after a click or key press, so the music waits for one.
  const startMusic = () => { if (LS.get('music', false)) X.music.start(); };
  document.addEventListener('pointerdown', startMusic, { once: true });
  document.addEventListener('keydown', startMusic, { once: true });

  function render() {
    if (!S.state) return;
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
    if (!$('#title').hidden) return;
    if (e.key === 'Escape' && S.view !== 'home') { e.preventDefault(); return go('home'); }
    if (typing || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const items = [...document.querySelectorAll('#dialog button, #stats button, #view button, #view a.btn')].filter((el) => el.offsetParent);
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement);
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    items[idx < 0 ? 0 : (idx + step + items.length) % items.length].focus();
    snd.blip();
  });

  // Title screen. When sign-in is required and there is no session, START becomes SIGN IN.
  let titleBound = false;
  function titleScreen() {
    let seen = false;
    try { seen = sessionStorage.getItem('gb.started') === '1'; } catch { /* ignore */ }
    if (seen && !S.signedOut) return;
    const t = $('#title'), btn = $('#start');
    t.hidden = false;
    btn.textContent = S.signedOut ? 'SIGN IN' : 'PRESS START';
    Sprites.scene($('#title-art').getContext('2d'), { color: vehicle()?.color || 'red', frame: 0, mood: 'great', showCar: true });
    btn.focus();
    if (titleBound) return;
    titleBound = true;
    const start = () => {
      try { sessionStorage.setItem('gb.started', '1'); } catch { /* ignore */ }
      if (S.signedOut) { location.href = '/auth/login'; return; }
      t.hidden = true;
      snd.fanfare();
      gus.key = null;
      render();
    };
    btn.addEventListener('click', start);
    document.addEventListener('keydown', (e) => {
      if (!t.hidden && document.activeElement !== btn && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); start(); }
    });
  }

  applyTheme();
  load().then(() => { render(); titleScreen(); }).catch((e) => {
    if (S.signedOut) return;
    $('#view').replaceChildren(h('p', { class: 'empty', text: 'COULD NOT REACH THE SERVER. ' + e.message }));
  });
})();
