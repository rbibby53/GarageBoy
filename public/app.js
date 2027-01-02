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
  // "RYAN'S RAV4" for a vehicle someone else shared with you.
  const ownerFirst = (x) => { const o = x.role !== 'owner' && x.members.find((m) => m.role === 'owner'); return o ? (o.first || o.name.split(' ')[0]).toUpperCase() : ''; };
  // What you may do on a vehicle shared with you. The owner can do all of it.
  const can = (v, perm) => !!v && (v.role === 'owner' || (v.perms || []).includes(perm));
  const PERM_LABEL = { meter: 'METER', log: 'LOG', schedule: 'SCHEDULE', glovebox: 'GLOVEBOX', edit: 'EDIT', share: 'RESHARE' };
  const PERM_HELP = { meter: 'add readings and fuel', log: 'add and change service records', schedule: 'change the schedule', glovebox: 'change specs, dates and recalls', edit: 'edit the vehicle', share: 'manage who it is shared with' };
  const PRESETS = [['MECHANIC', ['meter', 'log', 'schedule', 'glovebox']], ['VIEW ONLY', []], ['DRIVER', ['meter']], ['MANAGER', ['meter', 'log', 'schedule', 'glovebox', 'edit', 'share']]];
  const presetName = (perms) => (PRESETS.find(([, p]) => p.length === perms.length && p.every((k) => perms.includes(k))) || ['CUSTOM'])[0];
  // The permission a screen needs before anything on it can be changed.
  const VIEW_NEEDS = { import: 'log', log: 'log', history: 'log', quests: 'log', odometer: 'meter', fuel: 'meter', schedule: 'schedule', 'schedule-form': 'schedule', 'manual-review': 'schedule', glovebox: 'glovebox', 'date-form': 'glovebox', 'spec-form': 'glovebox', trips: 'meter' };
  const KM = { u: 'km', U: 'KM', meter: 'odometer', METER: 'ODOMETER', word: 'kilometers', per: 'KM', stale: 14, jump: 16000, mode: 'numeric' };
  const unitOf = (v) => ({ hr: HR, km: KM }[v?.unit] || MI);
  const daysApart = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
  const NOUN = { car: 'car', boat: 'boat', offroad: 'machine' };

  // A person's sprite face, or their initial until they have made one.
  function faceOf(avatar, name) {
    if (!avatar) return h('span', { class: 'face none', 'aria-hidden': 'true', text: (String(name || '?').trim()[0] || '?').toUpperCase() });
    const c = h('canvas', { class: 'face', width: 16, height: 16, 'aria-hidden': 'true' });
    Sprites.player.face(c.getContext('2d'), avatar);
    return c;
  }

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
  // The vehicle on screen: yours, or one an admin is looking at (S.inspect), which is never among S.state.vehicles.
  const vehicle = () => S.inspect || S.state?.vehicles.find((v) => v.id === S.vid) || null;
  const sso = () => S.state?.auth.mode === 'oidc';

  // An admin who has switched edit mode on, while looking at someone else's vehicle.
  const adminHeader = () => (S.inspect && S.adminEdit ? { 'X-Admin-Edit': '1' } : {});
  // ---------- no signal ----------
  // A meter reading, service record or fill-up made with no connection is kept on this device and sent later.
  const QUEUEABLE = /^\/api\/vehicles\/(\d+)\/(odometer|logs|fuel)$/;
  const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const outbox = {
    all: () => LS.get('outbox', []),
    mine: () => outbox.all().filter((e) => e.uid === S.state?.me.id),
    newId: () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    add(url, body, id = outbox.newId()) {
      const [, vid, kind] = QUEUEABLE.exec(url);
      const name = S.state.vehicles.find((v) => v.id === Number(vid))?.name || 'VEHICLE';
      const what = kind === 'odometer' ? `${unitOf(vehicle()).METER} ${mi(Number(body.miles))}`
        : kind === 'fuel' ? `FILL-UP ${body.volume}`
        : `SERVICE: ${body.title || S.state.vehicles.find((v) => v.id === Number(vid))?.schedule.filter((s) => (body.item_ids || []).includes(s.id)).map((s) => s.name).join(' + ') || 'RECORD'}`;
      // The date is fixed now, so an entry sent tomorrow still says today.
      LS.set('outbox', [...outbox.all(), { id, uid: S.state.me.id, url, body: { date: localToday(), ...body }, at: new Date().toISOString(), label: `${name}: ${what}`.toUpperCase() }]);
    },
    remove(id) { LS.set('outbox', outbox.all().filter((e) => e.id !== id)); },
    fail(id, error) { LS.set('outbox', outbox.all().map((e) => (e.id === id ? { ...e, error } : e))); },
  };
  // Each entry goes out under its own id. The server keeps the ids it has saved, so an entry whose answer was lost
  // on the way back, or that a second tab also sends, is stored once.
  const entryId = (e) => String(e.id).replace(/[^\w-]/g, '').padEnd(8, '0').slice(0, 64);
  async function flush(manual) {
    if (S.flushing || !S.state || !outbox.mine().length) return;
    S.flushing = true;
    let sent = 0, refused = 0;
    const run = async () => {
      for (const e of outbox.mine()) { // read again here: another tab may have sent some while this one waited its turn
        if (e.error && !manual) continue; // already refused once: wait to be asked
        let res;
        try { res = await fetch(e.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Entry-Id': entryId(e) }, body: JSON.stringify(e.body) }); } catch { break; }
        if (res.ok) { outbox.remove(e.id); sent++; }
        else if (res.status === 401 || res.status >= 500) break; // signed out or the server is unwell: keep everything
        else { outbox.fail(e.id, (await res.json().catch(() => ({}))).error || `refused (${res.status})`); refused++; }
      }
    };
    try {
      // One tab at a time, where the browser can arrange it.
      if (navigator.locks?.request) await navigator.locks.request('garageboy-outbox', run); else await run();
    } finally { S.flushing = false; }
    if (sent) await load().catch(() => {});
    if (sent || refused || manual) render();
    if (sent) { snd.ok(); toast(`${plural(sent, 'SAVED ENTRY').replace('ENTRYs', 'ENTRIES')} SENT`); }
    else if (refused) { snd.bad(); toast('THE SERVER REFUSED A SAVED ENTRY. SEE WAITING TO SEND.'); }
    else if (manual) toast('STILL NO SIGNAL.');
  }
  window.addEventListener('online', () => flush());
  const forgetSaved = () => { try { window.caches?.delete('garageboy-data'); } catch { /* not supported */ } };

  async function api(method, url, body) {
    let res;
    // An entry that may end up waiting to be sent gets its id now, so if this first try reaches the server and only
    // the answer is lost, the copy sent later is recognised.
    const entry = method === 'POST' && QUEUEABLE.test(url) && S.state && !S.inspect ? outbox.newId() : null;
    try {
      res = await fetch(url, {
        method,
        headers: { ...(method === 'GET' || method === 'DELETE' ? {} : { 'Content-Type': 'application/json' }), ...(entry ? { 'X-Entry-Id': entry } : {}), ...adminHeader() },
        body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body || {}),
      });
    } catch {
      if (entry) { outbox.add(url, body || {}, entry); S.queued = true; return { queued: true }; }
      throw new Error('NO SIGNAL. TRY AGAIN WHEN YOU ARE BACK ONLINE.');
    }
    if (url === '/api/state') S.offline = res.headers.get('X-GarageBoy-Offline') === '1';
    else if (res.status === 503 && entry && !(res.headers.get('content-type') || '').includes('json')) {
      outbox.add(url, body || {}, entry); S.queued = true; return { queued: true }; // a proxy answering for a server that is down
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { S.signedOut = true; forgetSaved(); titleScreen(); }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  async function load() {
    S.state = await api('GET', '/api/state');
    LS.set('console', S.state.settings.console || 'color');
    applyConsole();
    applyMechanic();
    if (S.inspect) S.inspect = await api('GET', `/api/admin/vehicles/${S.inspect.id}`).then((d) => d.vehicle, () => null);
    S.adminData = null; S.sys = null; // the admin screens are fetched again when next shown
    // Announce trophies earned since this browser last looked (not on the very first load).
    const key = 'trophies:' + S.state.me.id, seen = LS.get(key, null);
    const fresh = seen ? S.state.trophies.filter((t) => t.earned && !seen.includes(t.id)) : [];
    LS.set(key, S.state.trophies.filter((t) => t.earned).map((t) => t.id));
    if (fresh.length) setTimeout(() => { snd.fanfare(); toast(`TROPHY UNLOCKED: ${fresh.map((t) => t.name).join(', ')}`); }, 1800);
    if (!vehicle()) S.vid = S.state.vehicles[0]?.id ?? null;
    LS.set('vid', S.vid);
    F.announce();
  }

  // While a save is on its way, a second tap on the same button (or a retry on a slow connection) must not send it
  // again. Buttons and forms are switched off until the answer is back; < BACK and the menu still work.
  const busy = (on) => {
    S.busy = Math.max(0, (S.busy || 0) + (on ? 1 : -1));
    document.body.classList.toggle('busy', S.busy > 0);
    $('#view').setAttribute('aria-busy', String(S.busy > 0));
  };
  const whileBusy = (e) => {
    if (!S.busy) return;
    if (e.type === 'click' && !e.target.closest?.('#view button:not(.back):not(.menu-item), #dlg-choices button')) return;
    e.preventDefault(); e.stopImmediatePropagation();
  };
  document.addEventListener('submit', whileBusy, true);
  document.addEventListener('click', whileBusy, true);

  // Runs an action, reloads, re-renders. Shows a toast on failure.
  async function act(fn) {
    busy(true);
    try {
      const out = await fn();
      if (S.queued) {
        S.queued = false;
        await load().catch(() => {});
        render();
        snd.ok();
        setTimeout(() => toast('NO SIGNAL. SAVED ON THIS DEVICE. I WILL SEND IT WHEN YOU ARE BACK.'), 60);
        return out;
      }
      await load();
      render();
      return out === undefined ? true : out;
    } catch (e) {
      snd.bad();
      toast(e.message);
      return false;
    } finally { busy(false); }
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
      const res = await fetch(`/api/logs/${logId}/attachments`, { method: 'POST', headers: { 'Content-Type': f.type, 'X-Filename': encodeURIComponent(f.name), ...adminHeader() }, body: f }).catch(() => null);
      if (res?.ok) ok++;
      else { snd.bad(); toast((res && (await res.json().catch(() => ({}))).error) || 'UPLOAD FAILED'); }
    }
    return ok;
  }

  // A receipt photo as sent to be read: scaled down and re-encoded as JPEG in the browser, which keeps a phone
  // photo small, drops its location and device data, and turns an iPhone HEIC into something the reader takes.
  // A PDF goes as it is.
  async function receiptFile(file, MAX = 1568) {
    if (file.type === 'application/pdf') return file;
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) throw new Error('THAT FILE IS NOT A PHOTO OR A PDF');
    const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.85));
    if (!blob) throw new Error('THAT PHOTO COULD NOT BE PREPARED');
    return blob;
  }

  // What a form on screen holds, to tell whether anything was typed into it since it was drawn.
  const formState = () => {
    const f = $('#view form');
    return f ? JSON.stringify([...new FormData(f).entries()].map(([k, val]) => [k, typeof val === 'string' ? val : val.name])) : null;
  };
  const dirty = () => S.formSnap != null && formState() != null && formState() !== S.formSnap;

  function go(view, arg = null, sure = false) {
    // Leaving a half-filled form (< BACK, Escape, the phone's back button) asks first.
    if (!sure && dirty()) {
      syncHistory();
      gus.key = null;
      say({
        lock: true, face: 'think', text: 'Toss what you typed?',
        choices: [{ label: 'KEEP WRITING', primary: true, fn: resume }, { label: 'TOSS IT', fn: () => go(view, arg, true) }],
      });
      return $('#dialog').scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    if (S.view === 'options' && view !== 'options') { S.token = null; S.dongleToken = null; S.calPath = null; } // one-time keys do not stay on screen
    S.view = view;
    S.arg = arg;
    S.pages = {};
    S.at = arg?.at || null; // a part of the screen to open at, instead of its top
    gus.lock = false;
    render();
    $('#view').querySelector('h2, button, input')?.focus({ preventScroll: true });
    if (view !== 'home' && !arg?.at) $('#dialog').scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  // Long lists come a screenful at a time. Returns the list and, when there is more, a button for the rest.
  function pager(key, items, row, size = 15) {
    S.pages = S.pages || {};
    const n = S.pages[key] || size;
    const more = items.length - n;
    return [
      h('ul', { class: 'cards' }, items.slice(0, n).map(row)),
      more > 0 ? h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn', text: `SHOW OLDER (${more} MORE)`, onclick: () => { S.pages[key] = n + size * 2; const y = window.scrollY; render(); window.scrollTo(0, y); } })) : null,
    ];
  }

  // The browser's (or phone's) back button goes back one screen instead of leaving the app. One history entry
  // stands for "somewhere below the main menu"; going back from it presses the screen's own < BACK.
  let skipPop = false;
  function syncHistory() {
    if (skipPop || !$('#title').hidden) return;
    const deep = S.view !== 'home', marked = !!history.state?.gb;
    try {
      if (deep && !marked) history.pushState({ gb: 1 }, '');
      else if (!deep && marked) { skipPop = true; history.back(); }
    } catch { /* history not available: the back button behaves as before */ }
  }
  try { if (history.state?.gb) history.replaceState(null, ''); } catch { /* ignore */ }
  window.addEventListener('popstate', () => {
    if (skipPop) { skipPop = false; return; }
    if (history.state?.gb) { if (S.view === 'home') history.replaceState(null, ''); return; } // forward again: nothing to restore
    if (!S.state || S.view === 'home') return;
    const back = $('#view .back');
    if (back) back.click(); else go('home');
  });

  function selectVehicle(id) {
    S.vid = id;
    LS.set('vid', id);
    snd.ok();
    gus.key = null;
    render();
  }

  // ---------- Gus (dialog box) ----------
  const G = window.GusLines;
  const gus = { key: null, lock: false, timer: null, talking: false, finish: null, face: 'idle', pokes: 0 };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const unlock = () => { gus.lock = false; gus.key = null; render(); };
  // Like unlock, but leaves the screen alone: for a question asked over a form that still holds what was typed.
  const resume = () => { gus.lock = false; gus.key = null; gusBrain(); };

  /** say({ key, text, face, choices: [{label, fn, primary}], input: {placeholder, label, mode, button, fn}, lock }) */
  function say(o) {
    if (o.key && o.key === gus.key) return;
    gus.key = o.key || null;
    gus.lock = !!o.lock;
    gus.face = o.face || 'idle';
    clearInterval(gus.timer);
    const textEl = $('#dlg-text'), box = $('#dlg-choices');
    box.replaceChildren();
    textEl.textContent = '';
    $('#dlg-live').textContent = o.text;
    let i = 0;
    // The answers are there from the first letter: nobody should wait for the typing to finish before they can tap.
    if (o.input) {
      const inp = h('input', { type: 'text', inputmode: o.input.mode || 'numeric', placeholder: o.input.placeholder || '', 'aria-label': o.input.label, class: 'dlg-input' });
      const submit = () => o.input.fn(inp.value);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      box.append(inp, h('button', { type: 'button', class: 'btn primary', text: o.input.button || 'OK', onclick: submit }));
    }
    for (const c of o.choices || []) box.append(h('button', { type: 'button', class: 'btn' + (c.primary ? ' primary' : ''), text: c.label, onclick: c.fn }));
    const finish = () => {
      clearInterval(gus.timer);
      gus.timer = null; gus.talking = false; gus.finish = null;
      textEl.textContent = o.text;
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

  let tipIdx = 0;
  /** Gus says one thing and waits for OK. */
  const remark = (text, face = 'happy') => { gus.key = null; say({ lock: true, text, face, choices: [{ label: 'OK', primary: true, fn: unlock }] }); };
  // Tap Gus and he has something to say about it.
  $('#portrait').addEventListener('click', () => {
    if (gus.lock || !S.state) return;
    snd.blip();
    const text = G.POKE[gus.pokes++ % G.POKE.length];
    gus.key = null;
    say({ key: 'poke:' + gus.pokes, text, face: gus.pokes % 4 === 0 ? 'worried' : 'happy' });
  });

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
    // Once either limit is passed, only what is past it is shown: "49 mi over / 5 months" read as two kinds of late.
    const late = [];
    if (s.miles_left != null && s.miles_left <= 0) late.push(`${mi(-s.miles_left)} ${u.u} over`);
    if (s.days_left != null && s.days_left < 0) late.push(`${span(-s.days_left)} late`);
    if (late.length) return late;
    const parts = [];
    if (s.miles_left != null) parts.push(`${mi(s.miles_left)} ${u.u}`);
    if (s.days_left != null) parts.push(span(s.days_left));
    return parts;
  };

  async function submitOdometer(raw, confirmed) {
    if (S.busy) return;
    const v = vehicle(), u = unitOf(v);
    const n = Number(String(raw).replace(/[,\s]/g, ''));
    const valid = Number.isFinite(n) && n > 0 && (u.u === 'hr' ? Math.abs(n * 10 - Math.round(n * 10)) < 1e-6 : Number.isInteger(n));
    if (!valid) { snd.bad(); return toast(u.u === 'hr' ? 'Type the hours as a number, like 212.4.' : 'Type the mileage as a whole number.'); }
    if (n < v.odometer) {
      snd.bad();
      return say({ text: G.line(G.BACKWARDS, n, { last: mi(v.odometer), screen: u.METER }), face: 'think', lock: true, choices: [{ label: 'OK', fn: resume }] });
    }
    if (!confirmed && v.odometer && n - v.odometer > u.jump) {
      return say({
        text: G.line(G.JUMP, n, { n: mi(n - v.odometer), word: u.word, now: mi(n) }), face: 'worried', lock: true,
        choices: [{ label: 'YEP', primary: true, fn: () => submitOdometer(n, true) }, { label: 'OOPS', fn: resume }], // the number stays in the box to be fixed
      });
    }
    const before = v.odometer;
    gus.lock = false; gus.key = null;
    const sent = await act(() => api('POST', `/api/vehicles/${v.id}/odometer`, { miles: n }));
    if (sent?.queued) { if (S.view === 'odometer') go('home'); return; }
    if (sent) {
      snd.ok();
      toast(before ? `${u.METER} +${mi(n - before)} ${u.U}   +5 XP` : `${u.METER} SET   +5 XP`);
      if (S.view === 'odometer') go('home');
      const big = G.milestone(before, n, v, u, mi);
      if (big) { snd.fanfare(); remark(big); antics.odo = { value: n, start: frame }; }
    }
  }

  // The same sanity check for a mileage typed into a service record or a fill-up, which also become the vehicle's
  // reading. Returns true when it is fine to save. Otherwise the mechanic asks, and `again` runs on a yes.
  // An entry dated in the past is compared with the readings around its own date, so back-filling history is not nagged.
  function meterOk(raw, date, again, o = {}) {
    const v = vehicle(), u = unitOf(v);
    const n = Number(String(raw).replace(/[,\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0) return true; // the server says what is wrong with it
    const rs = v.readings.filter((r) => !(o.skip && o.skip(r)));
    const before = rs.filter((r) => r.date <= date).map((r) => r.miles), after = rs.filter((r) => r.date > date).map((r) => r.miles);
    const floor = before.length ? Math.max(...before) : 0, ceil = after.length ? Math.min(...after) : Infinity;
    let text = null;
    if (n < floor) text = `That is below the ${mi(floor)} ${u.u} I already have for then. Meters only go one way. Save ${mi(n)} anyway?`;
    else if (n > ceil) text = `I have a later reading of only ${mi(ceil)} ${u.u}. Save ${mi(n)} for ${fdate(date)} anyway?`;
    else if (floor && n - floor > u.jump) text = G.line(G.JUMP, n, { n: mi(n - floor), word: u.word, now: mi(n) });
    if (!text) return true;
    snd.bad();
    gus.key = null;
    say({
      lock: true, face: 'worried', text,
      choices: [{ label: 'FIX IT', primary: true, fn: () => { resume(); o.field?.focus(); } }, { label: 'SAVE IT ANYWAY', fn: () => { resume(); again(); } }],
    });
    $('#dialog').scrollIntoView({ block: 'start', behavior: 'instant' });
    return false;
  }

  // How far past due an item is, as a fraction of its interval.
  const overBy = (s) => Math.max(
    s.interval_miles && s.miles_left != null ? -s.miles_left / s.interval_miles : 0,
    s.interval_months && s.days_left != null ? -s.days_left / (s.interval_months * 30.44) : 0);
  // A reminder, sometimes with a word about why it matters.
  function nag(pool, s, vars, seed) {
    const why = G.NUDGE[G.kindOf(s.name)];
    return G.line(pool, seed, vars) + (why && G.pick([0, 1], seed + 'why') ? ' ' + G.pick(why, seed) : '');
  }

  // Once a day Gus opens with a hello and where things stand.
  function briefing(v, u, env) {
    const today = S.state.today, hour = new Date().getHours();
    const tod = hour < 5 || hour >= 22 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
    const seed = today + ':' + v.id;
    const me = S.state.me.call_me;
    let hello = env.event ? G.line(G.HELLO_EVENT[env.event], seed, { ride: G.ride(v) }) : G.pick(G.HELLO[tod], seed);
    // "Morning!" becomes "Morning, Bibby!" when Gus knows what to call you
    if (me) hello = /^[\w ]+[!.]$/.test(hello) ? `${hello.slice(0, -1)}, ${me}${hello.slice(-1)}` : `${me}! ${hello}`;
    const parts = [hello];
    if (!env.event && G.pick([0, 1], seed + 'x')) parts.push(G.pick(G.HELLO_TYPE[v.type] || G.HELLO_SEASON[env.season], seed));
    const last = LS.get('lastVisit', null), away = last ? daysApart(last, today) : 0;
    if (away >= 14) parts.push(G.line(G.AWAY, seed, { days: away, ride: G.ride(v) }));
    const over = v.schedule.filter((s) => s.status === 'overdue').length, soon = v.schedule.filter((s) => s.status === 'soon').length;
    const which = over && soon ? 'both' : over ? 'over' : soon ? 'soon' : v.schedule.every((s) => s.status === 'ok') && v.schedule.length ? 'clean' : null;
    if (which) parts.push(G.line(G.STATUS[which], seed, { name: v.name, over, soon }));
    return { text: parts.join(' '), face: over ? 'worried' : which === 'clean' ? 'happy' : 'idle' };
  }

  // Decides what Gus says. Questions only come up on the home screen.
  function gusBrain() {
    if (gus.lock) return;
    if (S.inspect && S.view === 'home') {
      const x = S.inspect, bad = x.schedule.filter((s) => s.status === 'overdue').length;
      return say({ key: 'admin:' + x.id, face: bad ? 'worried' : 'idle', text: `Admin view. This is ${ownerFirst(x) || 'someone'}'s ${x.name}: ${bad ? plural(bad, 'job') + ' overdue' : 'nothing overdue'}. ${S.adminEdit ? 'Edit mode is on. Whatever you change goes in the log with your name on it.' : 'Look all you like, but the tools stay on the wall.'}` });
    }
    if (S.view === 'admin-system') return say({ key: 'view:admin-system', text: 'The back office. Backups, the directory, and the house rules for everyone.' });
    if (S.view === 'admin') return say({ key: 'view:admin', text: 'Every garage in the shop. Pick a ride to look it over. Looking only.' });
    if (S.view === 'crew') return say({ key: 'view:crew:' + G.who, face: 'happy', text: S.state.settings.mechanic ? 'Thinking of switching? No hard feelings. We all share the same clipboard.' : 'Three of us work this shop. Pick who keeps your books. You can switch any time under OPTIONS.' });
    if (S.view === 'shop') return say({ key: 'view:shop', text: 'The shop counter. Points come from the work you have logged, and spending them never costs you a level.' });
    if (S.view === 'wash') return say({ key: 'view:wash', text: 'Sponge is in the bucket. Scrub until it shines.' });
    if (S.view === 'card') return say({ key: 'view:card', text: G.CARD[0] });
    if (S.view === 'look') {
      const text = S.lookLine || G.pick(S.state.me.avatar ? G.LOOK.again : G.LOOK.intro, S.state.today);
      return say({ key: 'look:' + text, text, face: 'happy' });
    }
    const v = vehicle();
    if (!v) {
      if (S.view === 'options') return say({ key: 'view:options', text: 'Settings, backups and DLC packs live here.' });
      if (S.view !== 'home') return say({ key: 'new-vehicle', text: G.pick(G.VIEW['vehicle-new'], S.state.today) });
      const hi = S.state.me.call_me ? `Hey ${S.state.me.call_me}!` : 'Hey there!';
      return say({
        key: 'welcome', face: 'happy',
        text: `${hi} ${G.pick(G.WELCOME, S.state.today)}`,
        choices: [
          { label: 'ADD MY CAR', primary: true, fn: () => go('vehicle-form') },
          { label: 'TRY A DEMO RAV4', fn: () => act(() => api('POST', '/api/demo')) },
        ],
      });
    }
    const u = unitOf(v), today = S.state.today, env = Sprites.env({ type: v.type });
    const again = () => { gus.key = null; render(); };
    if (S.view !== 'home') {
      const which = S.view === 'log' && S.arg?.log ? 'log-edit'
        : S.view === 'odometer' && u.u === 'hr' ? 'hours'
        : S.view === 'vehicle-form' ? (!S.arg?.vehicle ? 'vehicle-new' : S.arg.share ? 'vehicle-share' : 'vehicle-edit')
        : S.view;
      const pool = G.VIEW[which];
      return say({
        key: `view:${which}:${S.arg?.log?.id || ''}:${S.arg?.vehicle?.id || ''}:${S.arg?.vehicle?.name || ''}`,
        text: pool ? G.line(pool, today + which + v.id, { name: v.name, ride: G.ride(v), word: u.word, econ: X.econLabel(v) }) : '...',
      });
    }

    // 0. the daily hello
    // (Not on a vehicle's first day: what to do next comes before the small talk.)
    const brandNew = v.created_at === today && !v.logs.length && v.odometer_date == null;
    if (LS.get('briefed', null) !== today && !brandNew) {
      const b = briefing(v, u, env);
      return say({ key: 'brief', text: b.text, face: b.face, choices: [{ label: "LET'S GO", primary: true, fn: () => { LS.set('briefed', today); LS.set('lastVisit', today); again(); } }] });
    }
    // 1. what the dongle found: a trouble code, a weak battery, a car nobody has claimed
    const code = v.obd?.codes.find((x) => x.state === 'stored' && !snoozed(`code:${v.id}:${x.code}`));
    if (code) {
      return say({
        key: `code:${v.id}:${code.code}`, face: 'worried',
        text: G.line(G.CODE, today + code.code, { name: v.name, code: code.code, text: code.text ? ` That's "${code.text}".` : '' }),
        choices: [{ label: 'SHOW ME', primary: true, fn: () => go('glovebox', { at: 'sec-obd' }) }, { label: 'LATER', fn: () => { snooze(`code:${v.id}:${code.code}`, 2); again(); } }],
      });
    }
    if (v.obd?.battery?.low && !snoozed(`battery:${v.id}`)) {
      return say({
        key: `battery:${v.id}`, face: 'worried',
        text: G.line(G.BATTERY, today + v.id, { name: v.name, volts: v.obd.battery.rest }),
        choices: [{ label: 'GOT IT', primary: true, fn: () => { snooze(`battery:${v.id}`, 7); again(); } }],
      });
    }
    const stray = S.state.obd.unclaimed.find((x) => !snoozed(`vin:${x.vin}`));
    if (stray) {
      return say({
        key: `vin:${stray.vin}`, face: 'think',
        text: G.line(G.STRAY, today + stray.vin, { vin: stray.vin.slice(-6) }),
        choices: [{ label: 'SORT IT OUT', primary: true, fn: () => go('options') }, { label: 'LATER', fn: () => { snooze(`vin:${stray.vin}`, 1); again(); } }],
      });
    }
    // 2. stale meter reading
    const okey = `odo:${v.id}`;
    if ((v.odometer_date == null || (v.odometer_age_days >= u.stale && !O.keepsMeter(v))) && !snoozed(okey) && can(v, 'meter')) {
      const guess = v.estimate && v.estimate.miles > v.odometer ? ` By my math you're around ${mi(v.estimate.miles)}.` : '';
      return say({
        key: okey, face: 'think',
        text: v.odometer_date == null
          ? G.line(G.ODO_FIRST, today + okey, { what: u.u === 'hr' ? 'engine hours' : 'a mileage', name: v.name, meter: u.meter })
          : G.line(G.ODO_STALE, today + okey, { days: v.odometer_age_days, name: v.name, guess, meter: u.meter }),
        input: { label: `${u.meter} reading`, placeholder: u.METER, mode: u.mode, button: 'UPDATE', fn: (val) => submitOdometer(val) },
        choices: [{ label: 'LATER', fn: () => { snooze(okey, u.u === 'hr' ? 7 : 3); again(); } }],
      });
    }
    // 3. overdue
    const pick = (status) => v.schedule.find((s) => s.status === status && !snoozed(`item:${s.id}`));
    const over = pick('overdue');
    if (over && can(v, 'log')) {
      const by = overBy(over);
      return say({
        key: `over:${over.id}`, face: 'worried',
        text: nag(by >= 0.5 ? G.OVER_SEVERE : by >= 0.1 ? G.OVER_BAD : G.OVER_MILD, over, { item: over.name, due: dueText(over, u).join(', ') }, today + over.id),
        choices: [
          { label: 'YEP, LOG IT', primary: true, fn: () => go('log', { items: [over.id] }) },
          { label: 'NOT YET', fn: () => { snooze(`item:${over.id}`, 1); again(); } },
        ],
      });
    }
    // 4. renewal dates
    const dd = v.dates.find((d) => d.status !== 'ok' && !snoozed(`date:${d.id}`));
    if (dd && can(v, 'glovebox')) {
      const late = dd.status === 'overdue';
      return say({
        key: `date:${dd.id}:${dd.due_date}`, face: late ? 'worried' : 'idle',
        text: G.line(late ? G.DATE_LATE : G.DATE_SOON, today + dd.id, { item: dd.name, date: fdate(dd.due_date), when: dd.days_left === 0 ? 'today' : 'in ' + plural(dd.days_left, 'day') }),
        choices: [
          { label: 'DONE', primary: late, fn: () => act(() => api('POST', `/api/dates/${dd.id}/done`)) },
          { label: late ? 'NOT YET' : 'GOT IT', primary: !late, fn: () => { snooze(`date:${dd.id}`, late ? 1 : 7); again(); } },
        ],
      });
    }
    // 5. never recorded
    const unknown = pick('unknown');
    if (unknown && can(v, 'schedule')) {
      const all = v.schedule.filter((s) => s.status === 'unknown');
      // Several at once (a new vehicle has ten): one question for the lot, not one after another.
      if (all.length >= 3) {
        return say({
          key: `unk-all:${v.id}:${all.length}`, face: 'think',
          text: `I have no records for ${all.length} jobs on ${v.name}. Know when any of them were last done? If not, I'll start counting them all from today.`,
          choices: [
            { label: "I'LL TELL YOU", primary: true, fn: () => go('quests') },
            { label: 'NO CLUE, START TODAY', fn: () => act(async () => { for (const s of all) await api('POST', `/api/schedule/${s.id}/baseline`); }) },
            { label: 'LATER', fn: () => { for (const s of all) snooze(`item:${s.id}`, 1); again(); } },
          ],
        });
      }
      const choices = [
        { label: 'LOG IT', primary: true, fn: () => go('log', { items: [unknown.id] }) },
        { label: 'NO CLUE', fn: () => act(() => api('POST', `/api/schedule/${unknown.id}/baseline`)) },
        { label: 'ASK LATER', fn: () => { for (const s of all) snooze(`item:${s.id}`, 1); again(); } },
      ];
      return say({ key: `unk:${unknown.id}`, face: 'think', text: G.line(G.UNKNOWN, today + unknown.id, { item: unknown.name }), choices });
    }
    // 6. coming up
    const soon = pick('soon');
    if (soon && can(v, 'log')) {
      return say({
        key: `soon:${soon.id}`,
        text: nag(G.SOON, soon, { item: soon.name, due: dueText(soon, u).join(' or ') }, today + soon.id),
        choices: [
          { label: 'ALREADY DID IT', fn: () => go('log', { items: [soon.id] }) },
          { label: 'GOT IT', primary: true, fn: () => { snooze(`item:${soon.id}`, 3); again(); } },
        ],
      });
    }
    // 7. recalls (cars only; NHTSA is asked only when you say so)
    if (v.type === 'car') {
      const rk = `recall:${v.id}`, model = [v.year, v.make, v.model].filter(Boolean).join(' ');
      if (v.recall.open && !snoozed(rk)) {
        return say({
          key: rk + ':open', face: 'worried',
          text: G.line(G.RECALL_OPEN, today + rk, { n: plural(v.recall.open, 'open recall'), model }),
          choices: [{ label: 'SHOW ME', primary: true, fn: () => go('glovebox') }, { label: 'LATER', fn: () => { snooze(rk, 14); again(); } }],
        });
      }
      if (!v.recall.checked && v.year && v.make && v.model && !snoozed(rk + ':ask') && can(v, 'glovebox')) {
        return say({
          key: rk + ':ask', face: 'think',
          text: G.line(G.RECALL_ASK, today + rk, { model }),
          choices: [
            { label: 'CHECK', primary: true, fn: async () => {
              const out = await act(() => api('POST', `/api/vehicles/${v.id}/recalls/check`));
              if (out) toast(out.count ? `${plural(out.count, 'RECALL')} ON FILE`.toUpperCase() : 'NO RECALLS ON FILE');
            } },
            { label: 'NO THANKS', fn: () => { snooze(rk + ':ask', 3650); again(); } },
          ],
        });
      }
    }
    // 8. nothing to nag about: something from the history first, then tips and shop talk
    const waiting = v.schedule.some((s) => s.status !== 'ok');
    const tips = [...insights(v, u), ...G.tipsFor(v, env)];
    say({
      key: `tip:${tipIdx}:${v.id}`, face: waiting ? 'idle' : 'happy',
      text: (waiting || tipIdx ? '' : G.line(G.STATUS.clean, today + v.id, { name: v.name }) + ' ') + tips[tipIdx % tips.length],
      choices: [{ label: 'TELL ME MORE', fn: () => { tipIdx++; again(); } }],
    });
  }

  // ---------- HUD ----------
  const TITLES = G.TITLES;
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
    const meBtn = h('button', { type: 'button', class: 'face-btn', 'aria-label': 'Change your look', title: 'Change your look', onclick: () => go('look') }, faceOf(st.me.avatar, st.me.name));
    if (!v) { box.replaceChildren(h('div', { class: 'hud-row' }, h('span', { class: 'hud-name', text: 'GARAGE EMPTY' }), meBtn)); return; }
    const u = unitOf(v);
    const sub = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ');
    const all = st.vehicles;
    const step = (d) => () => selectVehicle(all[(all.findIndex((x) => x.id === v.id) + d + all.length) % all.length].id);
    const switcher = all.length > 1 && S.view === 'home' && !S.inspect
      ? h('span', { class: 'switcher' },
        h('button', { type: 'button', class: 'btn mini', text: '<', 'aria-label': 'Previous vehicle', onclick: step(-1) }),
        h('button', { type: 'button', class: 'btn mini', text: '>', 'aria-label': 'Next vehicle', onclick: step(1) }))
      : null;
    const exitAdmin = () => { S.inspect = null; S.adminEdit = false; gus.key = null; go('admin'); };
    const setEdit = async (on) => { S.adminEdit = on; gus.key = null; await act(() => {}); };
    box.replaceChildren(...[
      S.inspect ? h('div', { class: 'hud-row admin-bar' + (S.adminEdit ? ' editing' : '') }, h('span', { text: S.adminEdit ? 'ADMIN EDIT MODE: LOGGED' : 'ADMIN VIEW: LOOK ONLY' }),
        S.adminEdit ? h('button', { type: 'button', class: 'btn mini', text: 'LOCK', onclick: () => setEdit(false) }) : dangerBtn('EDIT', () => setEdit(true)),
        h('button', { type: 'button', class: 'btn mini', text: 'EXIT', onclick: exitAdmin })) : null,
      h('div', { class: 'hud-row' }, h('span', { class: 'hud-name', text: v.name }), v.plate ? h('span', { class: 'plate', title: 'License plate', text: v.plate }) : null, switcher, h('span', { class: 'hud-lv', text: `LV${st.level} ${levelTitle(st.level)}` }), meBtn),
      sub && sub.toUpperCase() !== v.name.toUpperCase() || ownerFirst(v) ? h('div', { class: 'hud-sub', text: [ownerFirst(v) ? `${ownerFirst(v)}'S` : '', sub].filter(Boolean).join(' ') }) : null,
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'HP' }), bar(v.hp / 100, hpClass(v.hp)), h('span', { class: 'num', text: `${v.hp}/100` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: 'XP' }), bar((st.xp - st.level_xp) / (st.next_level_xp - st.level_xp), 'xp'), h('span', { class: 'num', text: `${st.xp}/${st.next_level_xp}` })),
      h('div', { class: 'hud-row' }, h('span', { class: 'lbl', text: u.u === 'hr' ? 'HRS' : 'ODO' }), h('span', { class: 'odo', text: v.odometer ? `${mi(v.odometer)} ${u.U}` : '------' })),
    ].filter(Boolean)); // replaceChildren would print a null as text
  }

  let frame = 0;
  // Antics: now and then the mechanic gets up to something. Their own bits come up twice as often as the shared ones.
  const antics = { act: null, next: 40, honk: 0, visitor: null, visit: 300 + Math.floor(Math.random() * 300), odo: null };
  function startAct() {
    const st = S.state;
    if (!st || antics.act || antics.visitor || S.cheer > frame || S.hood > frame) return;
    const pool = Sprites.acts({ player: !!st.me.avatar }).flatMap((a) => (a.own ? [a, a] : [a]));
    const a = pool[Math.floor(Math.random() * pool.length)];
    if (a) antics.act = { id: a.id, len: a.len, start: frame };
  }
  function tickAntics() {
    if (antics.act && frame - antics.act.start >= antics.act.len) { antics.act = null; antics.next = frame + 35 + Math.floor(Math.random() * 60); }
    if (!antics.act && !reduceMotion && frame >= antics.next && !document.hidden) startAct();
    if (antics.odo && frame - antics.odo.start > 44) antics.odo = null;
    // Now and then somebody walks in: a delivery, the neighbor, or one of the other mechanics.
    if (antics.visitor && frame - antics.visitor.start >= Sprites.VISIT_LEN) { antics.visitor = null; antics.visit = frame + 700 + Math.floor(Math.random() * 700); }
    const v = S.state && vehicle();
    if (!antics.visitor && !reduceMotion && frame >= antics.visit && !document.hidden && S.view === 'home' && !gus.lock && !S.inspect && (!v || v.type === 'car')) {
      const pool = Sprites.visitors(), id = pool[Math.floor(Math.random() * pool.length)];
      antics.visitor = { id, start: frame }; antics.act = null;
      setTimeout(() => { if (antics.visitor && !gus.lock && S.view === 'home') remark(G.pick(G.VISITORS[id], id + frame)); }, 3600);
    }
  }
  /** Everything the scene is drawn from. The share card uses the same picture. */
  function sceneOpts() {
    const v = S.state && vehicle(), st = S.state;
    const mood = !v ? 'ok' : v.schedule.some((s) => s.status === 'overdue') ? 'bad' : v.schedule.every((s) => s.status === 'ok') ? 'great' : 'ok';
    return {
      color: v?.color, type: v?.type, style: v?.style, frame, mood, showCar: !!v, hp: v?.hp,
      level: st?.level, trophies: st ? st.trophies.filter((t) => t.earned).length : 0,
      music: LS.get('music', false), cat: st ? G.pick([1, 0, 2, 0, 3, 4, 0], 'cat' + st.today) : 0,
      hood: S.hood > frame, flat: !!v && v.schedule.some((s) => s.status === 'overdue' && /TIRE|TYRE/i.test(s.name)),
      cel: !!v?.obd?.codes?.some((x) => x.state === 'stored'),
      player: S.view === 'look' && S.look ? S.look : st?.me.avatar, cheer: S.cheer > frame,
      act: antics.act && !(S.cheer > frame) ? { id: antics.act.id, t: frame - antics.act.start } : null, honk: antics.honk > frame,
      decor: st?.settings.decor?.on || [], stickers: v ? F.stuck(v).map((s) => s.color) : [], plate: !!v?.plate,
      washed: !!v && F.washed(v), flames: F.flames(),
      visitor: antics.visitor ? { id: antics.visitor.id, t: frame - antics.visitor.start } : null,
      odo: antics.odo ? { value: antics.odo.value, t: frame - antics.odo.start } : null,
    };
  }
  // Tap the car and it flashes its lights and honks. Tap anywhere else and the mechanic does a bit.
  $('#scene').addEventListener('click', (e) => {
    const box = e.currentTarget.getBoundingClientRect(), x = (e.clientX - box.left) / box.width;
    if (S.state && vehicle() && x < 0.44 && F.grimy(vehicle())) return go('wash'); // a dirty car gets a wash, a clean one honks
    if (S.state && vehicle() && x < 0.44) { antics.honk = frame + 3; snd.tone(392, 0.09); snd.tone(330, 0.14, 0.1); }
    else { antics.act = null; startAct(); }
    drawScene();
  });
  function drawScene() {
    const v = S.state && vehicle();
    Sprites.scene($('#scene').getContext('2d'), sceneOpts());
    Sprites.face($('#portrait').getContext('2d'), gus.talking ? (frame % 2 ? 'talk' : 'idle') : frame % 12 === 11 ? 'blink' : 'idle', gus.face, { type: v?.type, showCar: !!v });
  }
  setInterval(() => { frame++; tickAntics(); drawScene(); }, reduceMotion ? 1500 : 260);

  // ---------- views ----------
  const backTo = (view) => h('button', { type: 'button', class: 'btn back', text: '< BACK', onclick: () => (typeof view === 'function' ? view() : go(view)) });
  const head = (title, back = 'home') => h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: title }), backTo(back));
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  const inp = (name, value, extra = {}) => h('input', { name, value: value ?? '', type: 'text', autocomplete: 'off', ...extra });
  const formData = (form) => Object.fromEntries(new FormData(form).entries());

  // A key or private link that is shown once: the value, and a button that copies it.
  function secret(value, label = 'COPY IT NOW. IT IS NOT SHOWN AGAIN.') {
    const box = h('input', { type: 'text', readonly: true, class: 'token', value, 'aria-label': label, onfocus: (e) => e.target.select() });
    const copy = async () => {
      try { await navigator.clipboard.writeText(value); snd.ok(); toast('COPIED'); }
      catch { box.focus(); box.select(); toast('SELECTED. COPY IT FROM THE MENU.'); }
    };
    return h('div', { class: 'field' }, h('span', { class: 'field-label', text: label }),
      h('div', { class: 'share-row secret' }, box, h('button', { type: 'button', class: 'btn', text: 'COPY', onclick: copy })));
  }

  // Two-step delete: first click arms, second click deletes.
  // `name` says what the button acts on, for a screen reader that hears only "X" or "DELETE" otherwise.
  // `sure` replaces SURE? where the second tap should say what goes with it; that longer question stays up longer.
  function dangerBtn(label, fn, name, sure) {
    let armed = false, t;
    const b = h('button', { type: 'button', class: 'btn danger', text: label });
    const say = () => { if (name) b.setAttribute('aria-label', armed ? `Sure? ${name}` : name); };
    say();
    b.addEventListener('click', () => {
      if (!armed) {
        armed = true; b.textContent = sure || 'SURE?'; say();
        t = setTimeout(() => { armed = false; b.textContent = label; say(); }, sure ? 6000 : 3000);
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

  // People from the authentik directory who can be added to a vehicle with one tap.
  function loadDirectory(refresh) {
    S.dirBusy = true;
    return api(refresh ? 'POST' : 'GET', refresh ? '/api/directory/sync' : '/api/directory', refresh ? {} : undefined)
      .then((d) => { S.dir = { ...(S.dir || {}), ...d, error: refresh ? null : d.error }; })
      .catch((e) => { S.dir = { ...(S.dir || { people: [] }), error: e.message }; })
      .finally(() => { S.dirBusy = false; if (S.view === 'vehicle-form') render(); });
  }
  function directoryPicker(x) {
    if (!S.state.features.directory) return null;
    if (!S.dir) { if (!S.dirBusy) loadDirectory(false); return h('p', { class: 'hint', text: 'LOADING PEOPLE...' }); }
    const people = S.dir.people.filter((p) => !x.members.some((m) => m.id === p.id) && !(p.email && x.invites.includes(p.email)));
    const add = async (p) => {
      const as = S.shareAs ? S.shareAs() : '';
      S.dirFind = ''; // the search has done its job
      const r = await act(() => api('POST', `/api/vehicles/${x.id}/share`, { uid: p.uid, perms: S.sharePerms ? S.sharePerms() : undefined }));
      if (r) { snd.ok(); toast(r.status === 'added' ? `SHARED WITH ${p.name.toUpperCase()}${as && ': ' + as}` : `${p.name.toUpperCase()} WILL GET IT${as && ' AS ' + as} WHEN THEY FIRST SIGN IN`); }
    };
    const when = S.dir.synced_at ? new Date(S.dir.synced_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase() : 'NEVER';
    // Typing narrows the list in place, so the box keeps its cursor.
    const find = h('input', { type: 'search', placeholder: 'SEARCH PEOPLE', 'aria-label': 'Search people', autocomplete: 'off', value: S.dirFind || '' });
    const none = h('p', { class: 'hint', text: 'NOBODY BY THAT NAME. IF THEY ARE NEW, PRESS REFRESH.', hidden: true });
    const narrow = () => {
      S.dirFind = find.value;
      const want = find.value.trim().toLowerCase();
      let shown = 0;
      for (const li of find.parentNode?.querySelectorAll('li[data-find]') || []) { li.hidden = !!want && !li.dataset.find.includes(want); if (!li.hidden) shown++; }
      none.hidden = !want || shown > 0;
    };
    find.addEventListener('input', narrow);
    setTimeout(narrow, 0);
    return h('div', {},
      h('h3', { text: 'ADD SOMEONE' }),
      people.length > 5 ? find : null,
      people.length
        ? h('ul', { class: 'rows' }, people.map((p) => h('li', { 'data-find': `${p.name} ${p.email || ''}`.toLowerCase() },
          h('span', {}, faceOf(p.avatar, p.name), p.name.toUpperCase()),
          h('span', { class: 'hint', text: p.joined ? '' : 'NOT SIGNED IN YET' }),
          h('button', { type: 'button', class: 'btn mini', text: 'ADD', 'aria-label': `Share with ${p.name}`, onclick: () => add(p) }))))
        : h('p', { class: 'hint', text: S.dir.people.length ? 'EVERYONE IN THE DIRECTORY ALREADY HAS THIS ONE.' : 'NOBODY ELSE IN THE DIRECTORY YET.' }),
      S.dir.error ? h('p', { class: 'hint', text: 'DIRECTORY PROBLEM: ' + S.dir.error.toUpperCase() }) : null,
      h('div', { class: 'opt-row' }, h('span', { class: 'hint', text: `FROM YOUR SIGN-IN DIRECTORY. LAST READ ${when}` }),
        h('button', { type: 'button', class: 'btn mini', text: S.dirBusy ? '...' : 'REFRESH', disabled: S.dirBusy, onclick: () => { loadDirectory(true); render(); } })),
      none,
    );
  }

  const views = {
    // Admins: the server itself, and the defaults everyone gets.
    'admin-system'() {
      if (!S.sys && !S.sysBusy) {
        S.sysBusy = true;
        api('GET', '/api/admin/system').then((d) => { S.sys = d; }).catch((e) => { S.sys = { error: e.message }; })
          .finally(() => { S.sysBusy = false; if (S.view === 'admin-system') render(); });
      }
      const d = S.sys;
      if (!d) return h('div', {}, head('ADMIN: SYSTEM', 'admin'), h('p', { class: 'hint', text: 'LOADING...' }));
      if (d.error) return h('div', {}, head('ADMIN: SYSTEM', 'admin'), h('p', { class: 'notice', text: d.error.toUpperCase() }));
      const mb = (n) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
      const when = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).toUpperCase() : 'NEVER');
      const row = (k, v, extra) => h('li', {}, h('span', { text: k }), h('span', { class: 'hint', text: v }), extra || null);
      const run = async (fn, done) => { try { const r = await fn(); S.sys = null; snd.ok(); toast(done(r)); await load(); render(); } catch (e) { snd.bad(); toast(e.message); } };
      const unit = h('select', { 'aria-label': 'Default distance unit' }, [['mi', 'MILES'], ['km', 'KILOMETRES']].map(([k, t]) => h('option', { value: k, text: t, selected: d.instance.unit === k })));
      const preset = h('select', { 'aria-label': 'Default sharing level' }, PRESETS.map(([name, p]) => h('option', { value: p.join(','), text: name, selected: presetName(d.instance.share_perms) === name })),
        presetName(d.instance.share_perms) === 'CUSTOM' ? h('option', { value: d.instance.share_perms.join(','), text: 'CUSTOM', selected: true }) : null);
      const pack = (k, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: k, checked: d.instance.packs[k] }), h('span', { text: label }));
      const boats = pack('boats', 'OFFER THE BOAT PACK'), offroad = pack('offroad', 'OFFER THE OFF-ROAD PACK');
      const save = () => run(() => api('PUT', '/api/admin/settings', {
        unit: unit.value, share_perms: preset.value.split(',').filter(Boolean),
        packs: { boats: boats.querySelector('input').checked, offroad: offroad.querySelector('input').checked },
      }), () => 'SERVER DEFAULTS SAVED');
      return h('div', {}, head('ADMIN: SYSTEM', 'admin'),
        h('ul', { class: 'rows sys' },
          row('GARAGEBOY', `${d.version} / SCHEMA ${d.schema} / NODE ${d.node.replace('v', '')}`),
          row('IN THE GARAGE', `${plural(d.people, 'PERSON').replace('PERSONs', 'PEOPLE')}, ${plural(d.vehicles, 'VEHICLE').replace('VEHICLEs', 'VEHICLES')}, ${plural(d.records, 'RECORD').replace('RECORDs', 'RECORDS')}`),
          row('DATABASE', `${mb(d.db_bytes)} + ${mb(d.files_bytes)} OF FILES`),
          row('BACKUPS', !d.backups.on ? 'OFF (IN MEMORY)' : `${d.backups.count} KEPT${d.backups.keep ? '' : ', DAILY OFF'} / LAST ${when(d.backups.last?.at)}`,
            d.backups.on ? h('button', { type: 'button', class: 'btn mini', text: 'BACKUP NOW', onclick: () => run(() => api('POST', '/api/admin/backup'), (r) => `SAVED ${r.file}`) }) : null),
          row('DIRECTORY', !d.directory.enabled ? 'OFF (NO AUTHENTIK_TOKEN)' : d.directory.error ? `FAILED: ${d.directory.error}`.toUpperCase() : `SYNCED ${when(d.directory.synced_at)}`,
            d.directory.enabled ? h('button', { type: 'button', class: 'btn mini', text: 'SYNC NOW', onclick: () => run(() => api('POST', '/api/admin/sync'), () => 'DIRECTORY SYNCED') }) : null),
          row('REMINDERS', d.reminders ? 'NTFY IS SET UP' : 'OFF (NO NTFY_URL)'),
          row('GROUPS', `SIGN-IN: ${(d.allowed_group || 'ANYONE').toUpperCase()} / ADMIN: ${(d.admin_group || 'NONE').toUpperCase()}`)),
        h('h3', { text: 'DEFAULTS FOR EVERYONE' }),
        h('div', { class: 'form' },
          field('NEW VEHICLES TRACK IN', unit, 'ONLY THE STARTING CHOICE. EACH VEHICLE CAN STILL PICK.'),
          field('NEW SHARES START AS', preset),
          boats, offroad,
          h('p', { class: 'hint', text: 'SWITCHING A PACK OFF HIDES IT FOR EVERYONE. VEHICLES ALREADY ADDED STAY.' }),
          h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: 'SAVE DEFAULTS', onclick: save }))),
        h('h3', { text: 'ADMIN LOG' }),
        d.log.length ? h('ul', { class: 'rows log' }, d.log.map((l) => h('li', {}, h('span', { text: l.action }), h('span', { class: 'hint', text: `${when(l.at)} ${l.who}` }))))
          : h('p', { class: 'hint', text: 'NOTHING YET. ADMIN ACTIONS AND EDIT-MODE CHANGES SHOW UP HERE.' }));
    },
    // Admins: every person's garage, to look at.
    admin() {
      S.inspect = null; S.adminEdit = false;
      if (!S.adminData && !S.adminBusy) {
        S.adminBusy = true;
        api('GET', '/api/admin/garages').then((d) => { S.adminData = d; }).catch((e) => { S.adminData = { people: [], error: e.message }; })
          .finally(() => { S.adminBusy = false; if (S.view === 'admin') render(); });
      }
      const d = S.adminData;
      const thumb = (x) => { const c = h('canvas', { class: 'thumb-car', width: 56, height: 34, 'aria-hidden': 'true' }); Sprites.thumb(c, x); return c; };
      const open = async (x) => {
        try {
          S.inspect = (await api('GET', `/api/admin/vehicles/${x.id}`)).vehicle;
          gus.key = null;
          go('home');
        } catch (e) { snd.bad(); toast(e.message); }
      };
      const cars = d ? d.people.reduce((n, p) => n + p.vehicles.length, 0) : 0;
      const adminDo = async (fn, done) => { if (await act(fn)) { snd.ok(); toast(done); } };
      // Hand a vehicle to someone else: for when its owner has left.
      const giveTo = (p, x) => {
        const others = d.people.filter((o) => o.id !== p.id && !o.locked);
        if (!others.length) return null;
        const sel = h('select', { 'aria-label': `New owner for ${x.name}` }, others.map((o) => h('option', { value: o.id, text: o.name.toUpperCase() })));
        return h('div', { class: 'give' }, h('span', { class: 'hint', text: 'GIVE TO' }), sel,
          dangerBtn('GIVE', () => adminDo(() => api('POST', `/api/admin/vehicles/${x.id}/owner`, { user_id: Number(sel.value) }), `${x.name} NOW BELONGS TO ${sel.selectedOptions[0].text}`), `Give ${p.name}'s ${x.name} to the person chosen`));
      };
      return h('div', {}, head('ADMIN: ALL GARAGES'),
        ...(!d ? [h('p', { class: 'hint', text: 'LOADING...' })] : [
          d.error ? h('p', { class: 'notice', text: d.error.toUpperCase() }) : h('p', { class: 'hint', text: `${plural(d.people.length, 'PERSON').replace('PERSONs', 'PEOPLE')}, ${plural(cars, 'VEHICLE').replace('VEHICLEs', 'VEHICLES')}. LOOK AT ANY OF THEM. DELETE, GIVE AND SIGN OUT ARE THE ONLY CHANGES FROM HERE, AND THEY ARE LOGGED.` }),
          ...d.people.map((p) => h('section', { class: 'admin-person' },
            h('h3', {}, faceOf(p.avatar, p.name), p.name.toUpperCase(), p.admin ? h('span', { class: 'badge', text: 'ADMIN' }) : null, p.locked ? h('span', { class: 'badge bad', text: 'LOCKED OUT' }) : null),
            h('div', { class: 'hint', text: [p.email, p.signed_in ? 'SIGNED IN' : 'NOT SIGNED IN', p.has_token ? 'HAS API TOKEN' : null].filter(Boolean).join(' / ') }),
            h('div', { class: 'card-actions' },
              p.signed_in || p.has_token ? dangerBtn('SIGN OUT', () => adminDo(() => api('POST', `/api/admin/users/${p.id}/revoke`), `${p.name.toUpperCase()} SIGNED OUT EVERYWHERE`), `Sign ${p.name} out everywhere`) : null,
              p.id === S.state.me.id ? null : dangerBtn('DELETE PERSON', () => adminDo(() => api('DELETE', `/api/admin/users/${p.id}`), `${p.name.toUpperCase()} DELETED`), `Delete ${p.name} and their vehicles`,
                p.vehicles.length ? `DELETE + THEIR ${plural(p.vehicles.length, 'VEHICLE')}?`.toUpperCase() : null)),
            p.vehicles.length
              ? h('ul', { class: 'cards' }, p.vehicles.map((x) => h('li', { class: 'card' },
                h('div', { class: 'card-top' }, h('span', { class: 'card-title' }, thumb(x), ' ' + x.name),
                  x.overdue ? h('span', { class: 'badge bad', text: `${x.overdue} OVERDUE` }) : x.soon ? h('span', { class: 'badge warn', text: `${x.soon} SOON` }) : h('span', { class: 'badge ok', text: 'OK' })),
                h('div', { class: 'card-meta', text: [[x.year, x.make, x.model, x.trim].filter(Boolean).join(' ').toUpperCase(), x.odometer ? `${mi(x.odometer)} ${unitOf(x).U}` : null, `HP ${x.hp}`, x.last_log ? 'LAST JOB ' + fdate(x.last_log) : 'NO JOBS LOGGED'].filter(Boolean).join(' / ') }),
                x.shared_with.length ? h('div', { class: 'card-meta', text: 'SHARED WITH ' + x.shared_with.join(', ').toUpperCase() }) : null,
                h('div', { class: 'card-actions' }, h('button', { type: 'button', class: 'btn', text: 'LOOK', 'aria-label': `Look at ${p.name}'s ${x.name}`, onclick: () => open(x) }),
                  dangerBtn('DELETE', () => adminDo(() => api('DELETE', `/api/admin/vehicles/${x.id}`), `${x.name} DELETED`), `Delete ${p.name}'s ${x.name} and its records`, 'DELETE IT + ITS RECORDS?')),
                giveTo(p, x))))
              : h('p', { class: 'hint', text: 'NO VEHICLES OF THEIR OWN.' }))),
          h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: 'SYSTEM', onclick: () => go('admin-system') }), h('button', { type: 'button', class: 'btn', text: 'REFRESH', onclick: () => { S.adminData = null; render(); } })),
        ]));
    },
    // Pick who runs your shop. Shown once to a new player, and from OPTIONS after that.
    crew() {
      const st = S.state, cur = st.settings.mechanic;
      const leave = () => { try { sessionStorage.setItem('gb.crewLater', '1'); } catch { /* ignore */ } go('home'); };
      const choose = async (id) => {
        if (!(await act(() => api('PUT', '/api/me/settings', { mechanic: id })))) return;
        try { sessionStorage.setItem('gb.crewLater', '1'); } catch { /* ignore */ }
        snd.fanfare(); LS.set('briefed', null);
        go('home');
        toast(`${G.NAME} IS ON THE JOB`);
      };
      return h('div', {},
        h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: cur ? 'YOUR SHOP MECHANIC' : 'WHO RUNS YOUR SHOP?' }),
          h('button', { type: 'button', class: 'btn back', text: cur ? '< BACK' : 'LATER', onclick: cur ? () => go('options') : leave })),
        h('ul', { class: 'cards' }, Object.entries(G.CREW).map(([id, m]) => {
          const c = h('canvas', { class: 'crew-face', width: 16, height: 16, 'aria-hidden': 'true' });
          Sprites.crew.face(c.getContext('2d'), id);
          return h('li', { class: 'card crew-card' + (cur === id ? ' active' : '') }, c,
            h('div', { class: 'crew-who' }, h('div', { class: 'card-title', text: m.name }), h('p', { class: 'hint', text: m.blurb })),
            h('button', { type: 'button', class: 'btn' + (cur === id ? '' : ' primary'), text: cur === id ? 'HIRED' : 'PICK', disabled: cur === id, onclick: () => choose(id) }));
        })));
    },
    // The character creator. Shown once to a new player, and from OPTIONS after that.
    look() {
      const st = S.state, first = !st.me.avatar, N = Sprites.player.NAMES;
      const a = S.look = S.look || { ...(st.me.avatar || Sprites.player.random()) };
      const LABEL = { skin: 'SKIN', hair: 'HAIR', hair_color: 'HAIR COLOR', shirt: 'SHIRT', extra: 'EXTRA' };
      const big = h('canvas', { class: 'look-face', width: 16, height: 16, role: 'img', 'aria-label': 'Your mechanic' });
      const body = h('canvas', { class: 'look-body', width: 12, height: 17, 'aria-hidden': 'true' });
      const paint = () => {
        Sprites.player.face(big.getContext('2d'), a);
        const bc = body.getContext('2d');
        bc.clearRect(0, 0, 12, 17);
        Sprites.player.body(bc, a, 0, 0, false);
        drawScene();
      };
      const react = (k) => { S.lookLine = k === 'hair' || k === 'extra' ? G.LOOK[k][a[k]] : G.pick(G.LOOK[k], k + a[k]); gusBrain(); };
      const vals = {};
      const rows = Object.keys(N).map((k) => {
        vals[k] = h('span', { class: 'look-val', 'aria-live': 'polite', text: N[k][a[k]] });
        const step = (d) => () => { a[k] = (a[k] + d + N[k].length) % N[k].length; vals[k].textContent = N[k][a[k]]; paint(); react(k); };
        return h('div', { class: 'opt-row' }, h('span', { text: LABEL[k] }), h('span', { class: 'stepper' },
          h('button', { type: 'button', class: 'btn mini', text: '<', 'aria-label': `Previous ${LABEL[k].toLowerCase()}`, onclick: step(-1) }), vals[k],
          h('button', { type: 'button', class: 'btn mini', text: '>', 'aria-label': `Next ${LABEL[k].toLowerCase()}`, onclick: step(1) })));
      });
      const leave = () => { S.look = null; S.lookLine = null; try { sessionStorage.setItem('gb.lookLater', '1'); } catch { /* ignore */ } go('home'); };
      const save = async () => {
        if (!(await act(() => api('PUT', '/api/me/avatar', a)))) return;
        S.look = null; S.lookLine = null;
        S.cheer = frame + 24;
        snd.fanfare();
        go('home');
        remark(st.me.call_me ? G.line(G.LOOK.done, 'look' + frame, { name: st.me.call_me }) : G.pick(G.LOOK.doneAnon, 'look' + frame));
      };
      paint();
      return h('div', {},
        h('div', { class: 'view-head' }, h('h2', { tabindex: '-1', text: first ? 'MAKE YOUR MECHANIC' : 'YOUR LOOK' }),
          h('button', { type: 'button', class: 'btn back', text: first ? 'LATER' : '< BACK', onclick: leave })),
        h('div', { class: 'look-preview' }, big, body), ...rows,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', text: 'SURPRISE ME', onclick: () => { Object.assign(a, Sprites.player.random()); for (const k of Object.keys(N)) vals[k].textContent = N[k][a[k]]; paint(); react('hair'); } }),
          h('button', { type: 'button', class: 'btn primary', text: first ? "THAT'S ME" : 'SAVE', onclick: save })),
      );
    },
    home() {
      const v = vehicle();
      const item = (label, view, badge) => h('button', { type: 'button', class: 'menu-item', onclick: () => go(view) }, h('span', { text: label }), badge ? h('span', { class: 'badge bad', text: badge }) : null);
      const admin = S.state.me.admin ? item('ADMIN', 'admin') : null;
      if (!v) return h('nav', { class: 'menu', 'aria-label': 'Main menu' }, item('SHOP', 'shop'), item('OPTIONS', 'options'), admin);
      const n = v.schedule.filter((s) => s.status === 'overdue' || s.status === 'soon').length;
      return h('nav', { class: 'menu', 'aria-label': 'Main menu' },
        item('QUESTS', 'quests', n || null),
        S.inspect ? item('< BACK TO ADMIN', 'admin') : null,
        can(v, 'log') ? item('LOG SERVICE', 'log') : null,
        item('FUEL', 'fuel'),
        can(v, 'meter') ? item(unitOf(v).METER, 'odometer') : null,
        item('HISTORY', 'history'),
        item('SCHEDULE', 'schedule'),
        item('GLOVEBOX', 'glovebox', v.dates.filter((d) => d.status !== 'ok').length + v.recall.open + O.alerts(v) || null),
        item('STATS', 'stats'),
        // Looking at someone else's vehicle as an admin: the screens that are about you are left off, because
        // opening one ends the look without saying so.
        S.inspect ? null : item('TROPHIES', 'trophies'),
        S.inspect ? null : item('SHOP', 'shop'),
        F.grimy(v) ? item('WASH BAY', 'wash') : null,
        S.inspect ? null : item('GARAGE', 'garage'),
        S.inspect ? null : item('OPTIONS', 'options'),
        S.inspect ? null : admin, // while looking at someone's vehicle the way back is above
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
            s.parts.length ? h('div', { class: 'card-meta parts', text: M.partsLine([s]) }) : null,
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
          h('p', { class: 'hint parts', id: 'log-parts', text: M.partsLine(v.schedule.filter((s) => checked.has(s.id))) }),
        ),
        field('OTHER WORK', inp('title', log && !autoTitle ? log.title : '', { maxlength: 120, placeholder: 'E.G. NEW TIRES, ALIGNMENT' }), 'Optional if you checked something above.'),
        h('div', { class: 'row2' },
          field('COST $', inp('cost', log ? (log.cost_cents / 100).toFixed(2) : '', { inputmode: 'decimal', placeholder: '0.00' })),
          field('SHOP', inp('shop', log?.shop, { maxlength: 60, placeholder: 'DIY, DEALER...' })),
        ),
        field('NOTES', h('textarea', { name: 'notes', rows: '3', maxlength: '2000' }, log?.notes || '')),
        log || !S.state.features.receipt ? null : field('READ A RECEIPT', h('input', { type: 'file', name: 'receipt', accept: 'image/*,application/pdf' }),
          'Optional. A photo or PDF of the shop receipt fills in this form for you to check. It is sent to Claude, an AI service run by Anthropic, to be read.'),
        log ? null : field('RECEIPTS / PHOTOS', h('input', { type: 'file', name: 'files', multiple: true, accept: 'image/*,application/pdf' }), 'Optional. Photos or PDFs, up to 10 MB each.'),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: log ? 'SAVE CHANGES' : 'SAVE RECORD' })),
      );
      form.addEventListener('change', (e) => {
        if (e.target.name !== 'item') return;
        const on = new Set([...form.querySelectorAll('input[name=item]:checked')].map((c) => Number(c.value)));
        form.querySelector('#log-parts').textContent = M.partsLine(v.schedule.filter((s) => on.has(s.id)));
      });
      // READ A RECEIPT (only when the server has it set up): the answer fills the fields for the person to check.
      // Nothing is saved here, and the receipt is added to RECEIPTS / PHOTOS so it is kept with the record.
      form.querySelector('input[name=receipt]')?.addEventListener('change', async (e) => {
        const input = e.target, file = input.files[0];
        if (!file) return;
        input.disabled = true;
        toast('READING THE RECEIPT...');
        try {
          const send = await receiptFile(file);
          const res = await fetch(`/api/vehicles/${v.id}/receipt`, { method: 'POST', headers: { 'Content-Type': send.type, 'X-Filename': encodeURIComponent(file.name), ...adminHeader() }, body: send }).catch(() => null);
          if (!res) throw new Error('NO SIGNAL. FILL THE FORM IN BY HAND.');
          const r = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(r.error || 'THE RECEIPT COULD NOT BE READ');
          const set = (name, val) => { if (val !== '' && val != null) form.querySelector(`[name=${name}]`).value = val; };
          set('date', r.date);
          set('odometer', r.odometer);
          set('title', r.title);
          set('cost', r.cost);
          set('shop', r.shop);
          set('notes', r.notes);
          if (r.item_ids.length) {
            form.querySelectorAll('input[name=item]').forEach((c) => { c.checked = r.item_ids.includes(Number(c.value)); });
            form.querySelector('input[name=item]').dispatchEvent(new Event('change', { bubbles: true }));
          }
          try { // keep the receipt with the record
            const keep = new DataTransfer(), files = form.querySelector('input[name=files]');
            for (const f of files.files) keep.items.add(f);
            keep.items.add(file);
            files.files = keep.files;
          } catch { /* a browser without DataTransfer(): attach it by hand */ }
          snd.ok();
          toast(r.problem ? `CHECK IT: ${r.problem}`.toUpperCase() : r.odometer == null ? `RECEIPT READ. IT SHOWS NO ${u.METER}: CHECK THAT, THEN SAVE.` : 'RECEIPT READ. CHECK IT, THEN SAVE.');
        } catch (err) {
          snd.bad();
          toast(String(err.message).toUpperCase());
        } finally {
          input.disabled = false;
          input.value = '';
        }
      });
      const submit = async (sure) => {
        const d = formData(form);
        if (!sure && !meterOk(d.odometer, d.date, () => submit(true), { field: form.querySelector('[name=odometer]'), skip: log ? (r) => r.log_id === log.id : null })) return;
        d.item_ids = [...form.querySelectorAll('input[name=item]:checked')].map((c) => Number(c.value));
        delete d.item;
        delete d.files;
        delete d.receipt;
        const files = log ? [] : [...form.querySelector('input[name=files]').files];
        const before = S.state.xp, lvBefore = S.state.level;
        S.view = log ? 'history' : 'home';
        const ok = await act(() => api(log ? 'PUT' : 'POST', log ? `/api/logs/${log.id}` : `/api/vehicles/${v.id}/logs`, d));
        if (!ok) { S.view = 'log'; return; }
        if (ok.queued) return;
        if (log) { snd.ok(); toast('RECORD UPDATED'); return; }
        if (files.length && (await uploadFiles(ok.id, files))) { await load(); render(); }
        const gained = S.state.xp - before, lvUp = S.state.level > lvBefore;
        snd.fanfare();
        gus.key = null;
        const nv = vehicle(), done = nv.schedule.filter((x) => (d.item_ids || []).includes(x.id));
        S.cheer = frame + 24; // high five
        S.hood = frame + 40; // and the hood stays up for a moment
        const seed = 'log' + ok.id, kinds = done.map((x) => G.kindOf(x.name)).filter((k) => G.PRAISE_KIND[k]);
        const bits = [nv.logs.length === 1 ? G.line(G.PRAISE_FIRST, seed, { name: nv.name }) : G.pick(G.PRAISE, seed)];
        if (kinds.length) bits.push(G.pick(G.PRAISE_KIND[kinds[0]], seed));
        if (done.length >= 3) bits.push(G.line(G.PRAISE_BIG, seed, { n: done.length }));
        if (/^(diy|me|myself|self|home)$/i.test(String(d.shop || '').trim())) bits.push(G.pick(G.PRAISE_DIY, seed));
        else if (Number(d.cost) >= 400) bits.push(G.line(G.PRAISE_PRICEY, seed, { cost: money(Math.round(Number(d.cost) * 100)) }));
        if (done.length && nv.schedule.length && nv.schedule.every((x) => x.status === 'ok')) bits.push(G.line(G.PRAISE_CLEAN, seed, { name: nv.name }));
        bits.push(`+${gained} XP.`);
        if (lvUp) bits.push(`LEVEL ${S.state.level}: ${G.LEVEL_UP[Math.min(S.state.level, G.LEVEL_UP.length) - 1] || levelTitle(S.state.level) + '!'}`);
        say({ lock: true, face: 'happy', text: bits.join(' '), choices: [{ label: 'OK', primary: true, fn: unlock }] });
        window.scrollTo(0, 0);
      };
      form.addEventListener('submit', (e) => { e.preventDefault(); submit(false); });
      return h('div', {}, head(log ? 'EDIT RECORD' : 'LOG SERVICE', log ? 'history' : 'home'), form);
    },

    odometer() {
      const v = vehicle(), u = unitOf(v);
      const form = h('form', { class: 'form' },
        field(`CURRENT ${u.METER}`, inp('miles', '', { inputmode: u.mode, required: true, placeholder: v.odometer ? `LAST: ${mi(v.odometer)}` : u.METER }),
          v.odometer_date ? `Last reading: ${mi(v.odometer)} ${u.u} on ${fdate(v.odometer_date)}.` + (v.estimate ? ` You average about ${v.estimate.per_day} ${u.u} a day.` : '') : null),
        h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary', text: 'UPDATE' })),
      );
      form.addEventListener('submit', (e) => { e.preventDefault(); submitOdometer(formData(form).miles); });
      // The readings on file, here where a wrong one is noticed. One that came with a service record or a fill-up
      // is corrected there.
      const fix = (r) => (r.log_id ? h('button', { type: 'button', class: 'btn mini', text: 'SERVICE', 'aria-label': `From a service record of ${fdate(r.date)}: open HISTORY`, onclick: () => go('history') })
        : r.fuel_id ? h('button', { type: 'button', class: 'btn mini', text: 'FUEL', 'aria-label': `From the fill-up of ${fdate(r.date)}: open FUEL`, onclick: () => go('fuel') })
        : dangerBtn('X', () => act(() => api('DELETE', `/api/readings/${r.id}`)), `Delete the reading of ${fdate(r.date)}, ${mi(r.miles)}`));
      const n = S.pages?.readings || 5;
      return h('div', {}, head(u.METER), form,
        v.readings.length ? h('div', {}, h('h3', { text: 'READINGS ON FILE' }),
          h('p', { class: 'hint', text: 'Typed one wrong? Remove it with X. One that came with a service record or a fill-up is fixed there.' }),
          h('ul', { class: 'rows' }, v.readings.slice(0, n).map((r) => h('li', {},
            h('span', { text: `${fdate(r.date)}  ${mi(r.miles)} ${u.U}` }),
            r.source === 'obd' ? h('span', { class: 'hint', text: 'DONGLE' }) : null,
            fix(r)))),
          v.readings.length > n ? h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn', text: `SHOW OLDER (${v.readings.length - n} MORE)`, onclick: () => { S.pages.readings = n + 25; const y = window.scrollY; render(); window.scrollTo(0, y); } })) : null,
        ) : null);
    },

    history() {
      const v = vehicle(), u = unitOf(v);
      const total = v.logs.reduce((t, l) => t + l.cost_cents, 0);
      const shared = v.members.length > 1;
      return h('div', {}, head('HISTORY'),
        h('div', { class: 'summary' }, h('span', { text: `${plural(v.logs.length, 'record').toUpperCase()}  TOTAL ${money(total)}` }),
          h('span', { class: 'summary-actions' },
            can(v, 'log') ? h('button', { type: 'button', class: 'btn', text: 'IMPORT', onclick: () => go('import') }) : null,
            v.logs.length ? h('a', { class: 'btn', href: `/api/vehicles/${v.id}/logs.csv`, download: '', text: 'CSV' }) : null)),
        v.logs.length ? null : h('p', { class: 'empty', text: 'NOTHING LOGGED YET.' }),
        ...pager('history', v.logs, (l) => h('li', { class: 'card' },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title', text: l.title }), l.cost_cents ? h('span', { class: 'cost', text: money(l.cost_cents) }) : null),
          h('div', { class: 'card-meta' }, `${fdate(l.date)} @ ${mi(l.odometer)} ${u.U}${l.shop ? ' / ' + l.shop.toUpperCase() : ''}${shared && l.by ? ' / BY ' + l.by.toUpperCase() + ' ' : ''}`,
            shared && l.by ? faceOf(v.members.find((m) => m.id === l.by_id)?.avatar, l.by) : null),
          l.notes ? h('p', { class: 'notes', text: l.notes }) : null,
          l.attachments.length ? h('div', { class: 'thumbs' }, l.attachments.map((a) => {
            const url = `/api/attachments/${a.id}`;
            const x = dangerBtn('X', () => act(() => api('DELETE', url)), `Remove ${a.filename}`);
            x.classList.add('mini');
            return h('span', { class: 'thumb' },
              /^image\/(jpeg|png|webp)$/.test(a.mime)
                ? h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: a.filename, loading: 'lazy' }))
                : h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener', text: a.filename }),
              x);
          })) : null,
          h('div', { class: 'card-actions' },
            h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit ${l.title}, ${fdate(l.date)}`, onclick: () => go('log', { log: l }) }),
            h('label', { class: 'btn', for: `file-${l.id}`, text: '+ FILE' }),
            h('input', { type: 'file', id: `file-${l.id}`, class: 'sr-only', multiple: true, accept: 'image/*,application/pdf', onchange: async (e) => {
              const n = await uploadFiles(l.id, [...e.target.files]);
              await load(); render();
              if (n) { snd.ok(); toast(`${plural(n, 'FILE')} ATTACHED`.toUpperCase()); }
            } }),
            dangerBtn('DELETE', () => act(() => api('DELETE', `/api/logs/${l.id}`)), `Delete ${l.title}, ${fdate(l.date)}`),
          ),
        )),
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
        !S.state.features.manual ? null : field('READ THE MANUAL', h('input', { type: 'file', accept: 'image/*,application/pdf', onchange: readManual }),
          'Optional. A photo or PDF of the maintenance schedule in the owner\'s manual becomes a list to review; nothing changes until you say so. It is sent to Claude, an AI service run by Anthropic, to be read.'),
      );

      // The page is read into a list of items; MANUAL REVIEW shows it and only what is ticked there is saved.
      async function readManual(e) {
        const input = e.target, file = input.files[0];
        if (!file) return;
        input.disabled = true;
        toast('READING THE MANUAL...');
        try {
          const send = await receiptFile(file, 2000); // small print: keep more of the photo than a receipt needs
          const res = await fetch(`/api/vehicles/${v.id}/manual`, { method: 'POST', headers: { 'Content-Type': send.type, 'X-Filename': encodeURIComponent(file.name), ...adminHeader() }, body: send }).catch(() => null);
          if (!res) throw new Error('NO SIGNAL. ADD THE ITEMS BY HAND.');
          const r = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(r.error || 'THE MANUAL COULD NOT BE READ');
          snd.ok();
          go('manual-review', r, true);
        } catch (err) {
          snd.bad();
          toast(String(err.message).toUpperCase());
          input.value = '';
          input.disabled = false;
        }
      }
    },

    // What READ THE MANUAL found. Ticked lines are saved through the ordinary schedule routes: a line matched to an
    // item you already have changes that item's intervals (its name and history stay), any other line is added.
    'manual-review'() {
      const v = vehicle(), u = unitOf(v), r = S.arg || { items: [] };
      const every = (s) => [s.interval_miles && `${mi(s.interval_miles)} ${u.U}`, s.interval_months && `${s.interval_months} MO`].filter(Boolean).join(' / ') || 'NO INTERVAL';
      const form = h('form', { class: 'form' },
        h('p', { class: 'hint', text: 'READ BY AN AI FROM YOUR PHOTO. IT CAN MISREAD A TABLE: CHECK EACH LINE AGAINST THE MANUAL BEFORE YOU SAVE.' }),
        r.problem ? h('p', { class: 'hint', text: 'NOTE: ' + r.problem.toUpperCase() }) : null,
        h('ul', { class: 'cards' }, r.items.map((it, i) => h('li', { class: 'card' },
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'pick', value: String(i), checked: !it.same }), h('span', { class: 'card-title', text: it.name })),
          h('div', { class: 'card-detail', text: 'EVERY ' + every(it) }),
          h('div', { class: 'card-detail', text: it.same ? `SAME AS YOUR ${it.match.name}` : it.match ? `CHANGES YOUR ${it.match.name} (NOW EVERY ${every(it.match)})` : 'NEW ITEM' }),
          it.notes ? h('p', { class: 'notes', text: it.notes }) : null,
        ))),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: 'SAVE TICKED' }),
          h('button', { type: 'button', class: 'btn', text: 'CANCEL', onclick: () => go('schedule', null, true) }),
        ),
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const picked = [...form.querySelectorAll('input[name=pick]:checked')].map((c) => r.items[Number(c.value)]);
        if (!picked.length) { toast('NOTHING TICKED'); return; }
        S.view = 'schedule';
        const ok = await act(async () => {
          for (const it of picked) {
            const body = { interval_miles: it.interval_miles ?? '', interval_months: it.interval_months ?? '' };
            if (it.match) {
              const cur = v.schedule.find((s) => s.id === it.match.id);
              await api('PUT', `/api/schedule/${it.match.id}`, { ...body, name: it.match.name, notes: it.notes || cur?.notes || '' });
            } else await api('POST', `/api/vehicles/${v.id}/schedule`, { ...body, name: it.name, notes: it.notes });
          }
        });
        if (!ok) { S.view = 'manual-review'; render(); } else snd.ok();
      });
      return h('div', {}, head('FROM THE MANUAL', 'schedule'), form);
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
      const thumb = (x) => { const c = h('canvas', { class: 'thumb-car', width: 56, height: 34, 'aria-hidden': 'true' }); Sprites.thumb(c, x); return c; };
      const typeLabel = (x) => (x.type !== 'car' ? S.state.types[x.type]?.label : null);
      const sharing = (x) => {
        if (x.members.length < 2 && !x.invites.length) return null;
        if (x.role !== 'owner') return 'OWNER: ' + (x.members.find((m) => m.role === 'owner')?.name || '?').toUpperCase() + ' / YOU: ' + (presetName(x.perms) === 'CUSTOM' ? x.perms.map((p) => PERM_LABEL[p]).join(', ') : presetName(x.perms));
        const names = [...x.members.filter((m) => m.id !== me.id).map((m) => m.name), ...x.invites.map((e) => e + ' (invited)')];
        return 'SHARED WITH ' + names.join(', ').toUpperCase();
      };
      return h('div', {}, head('GARAGE'),
        h('ul', { class: 'cards' }, S.state.vehicles.map((x) => h('li', { class: 'card' + (x.id === S.vid ? ' active' : '') },
          h('div', { class: 'card-top' }, h('span', { class: 'card-title' }, thumb(x), ' ' + (ownerFirst(x) ? `${ownerFirst(x)}'S ` : '') + x.name), x.id === S.vid ? h('span', { class: 'badge ok', text: 'ACTIVE' }) : null),
          h('div', { class: 'card-meta', text: [typeLabel(x), [x.year, x.make, x.model, x.trim].filter(Boolean).join(' ').toUpperCase(), x.odometer ? `${mi(x.odometer)} ${unitOf(x).U}` : null, x.plate || null].filter(Boolean).join(' / ') }),
          x.vin ? h('div', { class: 'card-meta', text: (x.type === 'boat' ? 'HIN ' : 'VIN ') + x.vin }) : null,
          sharing(x) ? h('div', { class: 'card-meta', text: sharing(x) }) : null,
          h('div', { class: 'card-actions' },
            x.id !== S.vid ? h('button', { type: 'button', class: 'btn primary', text: 'SELECT', onclick: () => selectVehicle(x.id) }) : null,
            can(x, 'edit') ? h('button', { type: 'button', class: 'btn', text: 'EDIT', 'aria-label': `Edit ${x.name}`, onclick: () => go('vehicle-form', { vehicle: x }) }) : null,
            sso() && can(x, 'share') ? h('button', { type: 'button', class: 'btn', text: 'SHARE', 'aria-label': `Share ${x.name}`, onclick: () => go('vehicle-form', { vehicle: x, share: true }) }) : null,
            x.role !== 'owner' ? dangerBtn('LEAVE', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { user_id: me.id }))) : null,
          ),
        ))),
        h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn primary', text: '+ ADD VEHICLE', onclick: () => go('vehicle-form', {}) })),
      );
    },

    'vehicle-form'() {
      const x = S.arg?.vehicle && S.state.vehicles.find((y) => y.id === S.arg.vehicle.id);
      const st = S.state;
      const UNIT_NAMES = { mi: 'MILES', km: 'KILOMETERS', hr: 'ENGINE HOURS' };
      // Types you can add: cars always, the rest only with their DLC pack switched on.
      const types = Object.entries(st.types).filter(([, t]) => !t.dlc || st.settings.dlc[t.dlc]);
      const typeSel = h('select', { name: 'type' }, types.map(([k, t]) => h('option', { value: k, text: t.label })));
      const unitSel = h('select', { name: 'unit' });
      const typeField = field('TYPE', typeSel), unitField = field('TRACK BY', unitSel);
      const styleSel = h('select', { name: 'style' });
      const styleField = field('LOOKS LIKE', styleSel);
      const preview = h('canvas', { class: 'preview', width: 56, height: 34, role: 'img', 'aria-label': 'Preview' });
      const odoLabel = h('span', { class: 'field-label', text: 'ODOMETER' });
      const odoInput = inp('odometer', '', { inputmode: 'decimal', placeholder: 'MILES' });
      const vinLabel = h('span', { class: 'field-label', text: 'VIN' });
      const plateLabel = h('span', { class: 'field-label', text: 'PLATE' });
      const decodeBtn = h('button', { type: 'button', class: 'btn', text: 'DECODE', title: 'Look the VIN up at NHTSA and fill in year, make and model' });
      const sync = (typeChanged) => {
        const t = x ? x.type : typeSel.value;
        if (!x) {
          if (typeChanged) unitSel.replaceChildren(...st.types[t].units.map((k) => h('option', { value: k, text: UNIT_NAMES[k], selected: k === st.instance.unit })));
          typeField.hidden = types.length < 2;
          unitField.hidden = st.types[t].units.length < 2;
          odoLabel.textContent = unitSel.value === 'hr' ? 'ENGINE HOURS' : 'ODOMETER';
          odoInput.placeholder = unitSel.value === 'hr' ? 'HOURS' : UNIT_NAMES[unitSel.value];
        }
        if (typeChanged) styleSel.replaceChildren(...Sprites.STYLES[t].map(([k, l]) => h('option', { value: k, selected: x?.style === k, text: l })));
        decodeBtn.hidden = t !== 'car';
        Sprites.thumb(preview, { type: t, style: styleSel.value, color: form?.querySelector('[name=color]')?.value || x?.color || 'red' });
        vinLabel.textContent = t === 'boat' ? 'HULL ID' : 'VIN';
        plateLabel.textContent = t === 'boat' ? 'REG NO.' : 'PLATE';
      };
      typeSel.addEventListener('change', () => sync(true));
      unitSel.addEventListener('change', () => sync(false));
      styleSel.addEventListener('change', () => sync(false));
      let form = null;
      form = h('form', { class: 'form' },
        h('div', { class: 'preview-box' }, preview),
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
          field('PAINT', h('select', { name: 'color', onchange: () => sync(false) }, Object.keys(Sprites.PAINT).map((c) => h('option', { value: c, selected: (x?.color || 'red') === c, text: Sprites.PAINT_NAMES[c] || c.toUpperCase() })))),
        ),
        h('div', { class: 'row2' },
          styleField,
          x ? null : h('label', { class: 'field' }, odoLabel, odoInput),
        ),
        x ? null : h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'std', checked: true }), h('span', { text: 'START WITH THE STANDARD SCHEDULE' })),
        h('div', { class: 'form-actions' },
          h('button', { type: 'submit', class: 'btn primary', text: x ? 'SAVE' : 'ADD TO GARAGE' }),
          x && x.role === 'owner' ? dangerBtn('DELETE', async () => { S.view = 'garage'; if (!(await act(() => api('DELETE', `/api/vehicles/${x.id}`)))) S.view = 'vehicle-form'; else if (!S.state.vehicles.length) go('home'); },
            `Delete ${x.name} and everything recorded for it`, `DELETE IT + ${plural(x.logs.length + x.fuel.entries.length, 'RECORD')}?`.toUpperCase()) : null,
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

      // Sharing (needs sign-in). Each person gets their own set of permissions; only the owner can delete or hand the vehicle over.
      let share = null;
      if (x && sso() && can(x, 'share') && (S.arg.share || !can(x, 'edit'))) {
        // The level chosen here stays chosen while you add people: it used to fall back to the default after each one.
        const level = S.shareLevel?.[x.id] ?? presetName(S.state.instance.share_perms);
        const preset = h('select', { 'aria-label': 'What a new person may do', onchange: (e) => { S.shareLevel = { ...S.shareLevel, [x.id]: e.target.selectedOptions[0].dataset.name }; } },
          PRESETS.map(([name, p]) => h('option', { value: p.join(','), 'data-name': name, text: `${name}${p.length ? '' : ' (LOOK, NOT TOUCH)'}`, selected: level === name })));
        S.sharePerms = () => preset.value.split(',').filter((p) => p && can(x, p));
        S.shareAs = () => presetName(S.sharePerms());
        // One switch per permission. You cannot hand out, or take away, what you do not hold yourself.
        const chips = (perms, target, locked) => h('div', { class: 'perms', role: 'group', 'aria-label': 'Permissions' }, Object.keys(PERM_LABEL).map((p) => {
          const on = perms.includes(p);
          return h('button', {
            type: 'button', class: 'chip' + (on ? ' on' : ''), text: PERM_LABEL[p], role: 'switch', 'aria-checked': String(on), title: `Can ${PERM_HELP[p]}`,
            disabled: locked || !can(x, p),
            onclick: () => act(() => api('PUT', `/api/vehicles/${x.id}/perms`, { ...target, perms: on ? perms.filter((k) => k !== p) : [...perms, p] })),
          });
        }));
        const email = h('input', { type: 'email', placeholder: 'THEIR EMAIL', 'aria-label': 'Email to share with', autocomplete: 'off' });
        const send = async () => {
          if (!email.value.trim()) return;
          const who = email.value.trim(), as = S.shareAs();
          const r = await act(() => api('POST', `/api/vehicles/${x.id}/share`, { email: who, perms: S.sharePerms() }));
          if (r) { snd.ok(); toast(r.status === 'added' ? `SHARED WITH ${who.toUpperCase()}: ${as}` : `${who.toUpperCase()} WILL GET IT AS ${as} WHEN THEY FIRST SIGN IN`); }
        };
        email.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
        share = h('div', {}, h('h3', { text: 'SHARED WITH' }),
          h('ul', { class: 'rows' },
            x.members.map((m) => h('li', { class: 'person' }, h('span', {}, faceOf(m.avatar, m.name), `${m.name.toUpperCase()}${m.email ? ' ' + m.email : ''}`),
              m.role === 'owner' ? h('span', { class: 'hint', text: 'OWNER: EVERYTHING' }) : [
                h('span', { class: 'hint', text: m.id === S.state.me.id ? 'YOU' : presetName(m.perms) }),
                x.role !== 'owner' ? null : dangerBtn('MAKE OWNER', async () => {
                  S.view = 'garage';
                  if (await act(() => api('POST', `/api/vehicles/${x.id}/transfer`, { user_id: m.id }))) { snd.ok(); toast(`${m.name.toUpperCase()} NOW OWNS ${x.name.toUpperCase()}`); } else S.view = 'vehicle-form';
                }),
                m.id === S.state.me.id ? null : dangerBtn('X', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { user_id: m.id })), `Stop sharing with ${m.name}`),
                chips(m.perms, { user_id: m.id }, m.id === S.state.me.id),
              ])),
            x.invites.map((em) => h('li', { class: 'person' }, h('span', { text: em }), h('span', { class: 'hint', text: (x.invites_by_email || []).includes(em) && S.state.features.directory ? 'INVITED BY EMAIL: NOT IN THE DIRECTORY' : 'INVITED' }),
              dangerBtn('X', () => act(() => api('POST', `/api/vehicles/${x.id}/unshare`, { email: em })), `Withdraw the invite for ${em}`),
              chips(x.invite_perms[em] || [], { email: em }, false))),
          ),
          h('p', { class: 'hint', text: 'EVERYONE CAN LOOK. SWITCHES ADD: METER (READINGS, FUEL), LOG (SERVICE RECORDS), SCHEDULE, GLOVEBOX, EDIT (VEHICLE DETAILS), RESHARE (THIS LIST).' }),
          field('NEW PEOPLE JOIN AS', preset),
          directoryPicker(x),
          // With the directory connected people are picked from it; an address is typed only where there is no list.
          S.state.features.directory ? null : h('div', { class: 'share-row' }, email, h('button', { type: 'button', class: 'btn primary', text: 'SHARE', onclick: send })),
          h('p', { class: 'hint', text: `Nobody is sent a message. Tell them to open ${location.host} and sign in.` }),
        );
      }
      return h('div', {}, head(!x ? 'NEW VEHICLE' : share ? 'SHARE ' + x.name.toUpperCase() : 'EDIT VEHICLE', S.state.vehicles.length ? 'garage' : 'home'), share || (!x || can(x, 'edit') ? form : null));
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
        S.inspect ? null : h('div', { class: 'form-actions' }, h('button', { type: 'button', class: 'btn', text: 'GARAGE COSTS', onclick: () => go('costs') })),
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
        if (!st.features.reminders) return h('p', { class: 'hint', text: st.me.admin || !sso() ? 'Not set up on this server. Set NTFY_URL to turn reminders on.' : 'Push reminders are switched off here. Ask whoever runs this GarageBoy.' });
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
            h('button', { type: 'button', class: 'btn', text: 'SIGN OUT', onclick: async () => { await api('POST', '/auth/logout').catch(() => {}); forgetSaved(); location.reload(); } })) : null,
          field('CONSOLE', h('select', { onchange: async (e) => {
            const console_ = e.target.value;
            if (await act(() => api('PUT', '/api/me/settings', { console: console_ }))) { snd.ok(); toast(`GARAGEBOY ${console_.toUpperCase()}`); }
          } }, [['color', 'GARAGEBOY COLOR'], ['advance', 'GARAGEBOY ADVANCE'], ['classic', 'GARAGEBOY CLASSIC']].map(([k, label]) => h('option', { value: k, selected: (st.settings.console || 'color') === k, text: label })))),
          field(st.settings.console === 'classic' ? 'SCREEN (CLASSIC IS ALWAYS GREEN)' : 'SCREEN', h('select', { disabled: st.settings.console === 'classic', onchange: (e) => { LS.set('theme', e.target.value); applyTheme(); } },
            Object.entries(themes).map(([k, label]) => h('option', { value: k, selected: LS.get('theme', 'gbc') === k, text: label })))),
          h('div', { class: 'opt-row' }, h('span', { text: 'SOUND' }), h('button', { type: 'button', class: 'btn', text: snd.on ? 'ON' : 'OFF', onclick: () => { toggleSound(); render(); } })),
          h('div', { class: 'opt-row' }, h('span', { text: 'MUSIC' }), h('button', { type: 'button', class: 'btn', text: LS.get('music', false) ? 'ON' : 'OFF', onclick: () => {
            const on = !LS.get('music', false);
            LS.set('music', on);
            if (on) X.music.start(); else X.music.stop();
            render();
          } })),
          field('RADIO STATION', h('select', { onchange: (e) => {
            const i = Number(e.target.value);
            LS.set('station', i); X.music.set(i);
            remark(G.pick(G.RADIO[i], 'radio' + frame));
          } }, G.STATIONS.map((name, i) => h('option', { value: i, selected: LS.get('station', 0) === i, text: name }))), LS.get('music', false) ? null : 'Turn MUSIC on to hear it.'),
          h('div', { class: 'opt-row' }, h('span', { text: 'BACKUP (JSON)' }), h('a', { class: 'btn', href: '/api/export', download: '', text: 'DOWNLOAD' })),
          h('div', { class: 'opt-row' }, h('span', { text: 'RESTORE BACKUP' }), file, h('label', { class: 'btn', for: 'import-file', text: 'CHOOSE FILE' })),
        ),
        h('h3', { text: 'YOUR MECHANIC' }),
        h('div', { class: 'opt-row' }, h('span', {}, faceOf(st.me.avatar, st.me.name), st.me.name.toUpperCase()),
          h('button', { type: 'button', class: 'btn', text: st.me.avatar ? 'CHANGE LOOK' : 'MAKE ONE', onclick: () => go('look') })),
        h('div', { class: 'opt-row' }, h('span', { text: `MECHANIC: ${G.NAME}` }), h('button', { type: 'button', class: 'btn', text: 'CHANGE', onclick: () => go('crew') })),
        h('h3', { text: `${G.NAME} CALLS YOU` }),
        (() => {
          const name = h('input', { type: 'text', value: st.settings.call_me, maxlength: 24, 'aria-label': `What ${G.NAME} calls you`, placeholder: (st.me.nickname || st.me.first || 'YOUR NAME').toUpperCase(), autocomplete: 'off' });
          return h('div', { class: 'form' },
            h('div', { class: 'share-row' }, name, h('button', { type: 'button', class: 'btn primary', text: 'SAVE', onclick: async () => {
              if (await act(() => api('PUT', '/api/me/settings', { call_me: name.value.trim() }))) { snd.ok(); LS.set('briefed', null); toast(S.state.me.call_me ? `${G.NAME}: "GOT IT, ${S.state.me.call_me.toUpperCase()}."` : 'GUS WILL KEEP IT FORMAL'); }
            } })),
            sso() ? h('p', { class: 'hint', text: 'Leave it blank to use the nickname from your sign-in provider, or your first name.' }) : null);
        })(),
        h('h3', { text: 'PUSH REMINDERS' }),
        reminders(),
        h('h3', { text: 'DASHBOARD TOKEN' }),
        h('p', { class: 'hint', text: 'A read-only key for /api/summary, for Home Assistant and other dashboards.' }),
        S.token ? secret(S.token) : null,
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', text: st.features.api_token ? 'REPLACE TOKEN' : 'CREATE TOKEN', onclick: async () => {
            const out = await act(() => api('POST', '/api/me/token'));
            if (out) { S.token = out.token; snd.ok(); render(); }
          } }),
          st.features.api_token ? dangerBtn('REVOKE', async () => { S.token = null; await act(() => api('DELETE', '/api/me/token')); }) : null,
        ),
        O.options(),
        ...M.options(),
        h('h3', { text: 'DLC PACKS' }),
        h('ul', { class: 'cards' }, packs.filter((p) => st.instance.packs[p.key]).map((p) => {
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

  const O = window.GBObd({ h, api, act, go, S, vehicle, unitOf, mi, plural, head, field, inp, formData, dangerBtn, snd, toast, can, load, secret, render: () => render() });
  const X = window.GBExtras({ obdSection: O.section, codeSection: O.codeSection, h, api, act, go, S, vehicle, unitOf, mi, money, fdate, plural, head, field, inp, formData, dangerBtn, bar, snd, toast, remark, G, meterOk, pager: (...a) => pager(...a) });
  const M = window.GBMore({ h, api, act, go, S, vehicle, unitOf, mi, money, fdate, plural, head, dangerBtn, bar, snd, toast, outbox, flush, secret, render: () => render() });
  const F = window.GBFun({ h, api, act, go, S, vehicle, unitOf, mi, head, snd, toast, remark, G, LS, addDays, levelTitle, sceneOpts: () => sceneOpts() });
  Object.assign(views, X.views, O.views, M.views, F.views);
  X.music.station = LS.get('station', 0);
  // The old cheat code: flames on every car until tomorrow. On a phone, tap the GARAGEBOY badge seven times.
  const CODE = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
  let codeAt = 0, taps = [];
  const cheat = () => {
    if (!S.state) return;
    LS.set('flames', S.state.today);
    snd.fanfare();
    const v = vehicle();
    remark(G.fmt(G.pick(G.KONAMI, 'code' + frame), { name: v ? v.name : 'the shop' }));
    drawScene();
  };
  document.addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea, select')) return;
    codeAt = e.key.toLowerCase() === CODE[codeAt].toLowerCase() ? codeAt + 1 : e.key === CODE[0] ? 1 : 0;
    if (codeAt === CODE.length) { codeAt = 0; cheat(); }
  });
  $('.brand').addEventListener('click', () => {
    const now = Date.now();
    taps = [...taps.filter((t) => now - t < 3000), now];
    if (taps.length >= 7) { taps = []; cheat(); }
  });
  // Browsers only allow audio after a click or key press, so the music waits for one.
  const startMusic = () => { if (LS.get('music', false)) X.music.start(); };
  document.addEventListener('pointerdown', startMusic, { once: true });
  document.addEventListener('keydown', startMusic, { once: true });

  function render() {
    if (!S.state) return;
    const needsVehicle = !['home', 'vehicle-form', 'options', 'look', 'crew', 'shop', 'admin', 'admin-system', 'costs', 'outbox'].includes(S.view);
    if (S.inspect && ['garage', 'options', 'trophies', 'vehicle-form', 'look', 'crew', 'shop', 'card', 'wash', 'costs', 'outbox'].includes(S.view)) { S.inspect = null; S.adminEdit = false; } // those screens are about you
    // A new player makes their sprite first (LATER puts it off until the next visit).
    let later = false;
    try { later = sessionStorage.getItem('gb.lookLater') === '1'; } catch { /* ignore */ }
    let crewLater = false;
    try { crewLater = sessionStorage.getItem('gb.crewLater') === '1'; } catch { /* ignore */ }
    if (!S.state.settings.mechanic && !crewLater && !S.offline && S.view === 'home') S.view = 'crew'; // first, who runs your shop
    else if (!S.state.me.avatar && !later && S.view === 'home') S.view = 'look';
    if (needsVehicle && !vehicle()) S.view = 'home';
    renderHud();
    $('#view').replaceChildren((views[S.view] || views.home)());
    syncHistory();
    // No signal, or entries still waiting to go: say so above whatever is on screen.
    const waiting = outbox.mine().length;
    if (S.offline || waiting) {
      $('#view').prepend(h('p', { class: 'notice offline' },
        h('span', { text: [S.offline ? 'NO SIGNAL. THIS IS YOUR GARAGE AS I LAST SAW IT.' : '', waiting ? `${waiting} ${waiting === 1 ? 'ENTRY' : 'ENTRIES'} WAITING TO SEND.` : ''].filter(Boolean).join(' ') }),
        waiting && S.view !== 'outbox' ? h('button', { type: 'button', class: 'btn mini', text: 'VIEW', onclick: () => go('outbox') }) : null));
    }
    // On a shared vehicle you may only look at: say so, and switch the controls off.
    const need = VIEW_NEEDS[S.view], cur = vehicle();
    if (need && cur && !can(cur, need)) {
      for (const el of $('#view').querySelectorAll('button:not(.back), input, select, textarea')) el.disabled = true;
      $('#view').querySelector('.view-head')?.after(h('p', { class: 'notice', text: cur.role === 'admin' ? 'ADMIN VIEW: LOOK ONLY.' : `LOOK ONLY: ${(cur.members.find((m) => m.role === 'owner')?.name || 'THE OWNER').toUpperCase()} HAS NOT LET YOU ${PERM_HELP[need].toUpperCase()}.` }));
    }
    if (S.at) { const el = document.getElementById(S.at); S.at = null; el?.scrollIntoView({ block: 'start', behavior: 'instant' }); }
    S.formSnap = formState(); // after the look-only pass, so switched-off fields are not counted as changes
    gusBrain();
    drawScene();
  }

  // ---------- chrome ----------
  // Whoever you picked does the talking and stands in the bay.
  function applyMechanic() {
    const id = S.state?.settings.mechanic || 'gus';
    if (G.who === id && Sprites.crew.id === id) return;
    Sprites.crew.set(id);
    G.use(id);
    $('#dlg-name').textContent = G.NAME;
    $('#portrait').title = G.NAME;
    gus.key = null;
  }
  function applyTheme() { document.documentElement.dataset.theme = LS.get('theme', 'gbc'); }
  // The console is saved on the account; this browser remembers the last answer so the page opens in the right one.
  function applyConsole() {
    const c = LS.get('console', 'color');
    window.GBAdvance.set(c);
    document.documentElement.dataset.console = window.GBAdvance.mode;
  }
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
    if (e.key === 'Escape' && S.view !== 'home') {
      e.preventDefault();
      const back = $('#view .back'); // the same place < BACK goes, one screen up
      return back ? back.click() : go('home');
    }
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
    Sprites.scene($('#title-art').getContext('2d'), { color: vehicle()?.color || 'red', style: vehicle()?.style, type: vehicle()?.type, frame: 0, mood: 'great', showCar: true, level: S.state?.level, player: S.state?.me.avatar });
    $('#tagline').textContent = G.pick(G.TAGLINES, new Date().toDateString());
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
  applyConsole();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  load().then(() => { render(); titleScreen(); if (!S.offline) flush(); }).catch((e) => {
    if (S.signedOut) return;
    $('#view').replaceChildren(h('p', { class: 'empty', text: 'COULD NOT REACH THE SERVER. ' + e.message }));
  });
})();
