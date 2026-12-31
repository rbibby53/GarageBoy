'use strict';
// The fun parts: the shop counter (decor, bumper stickers, share card) and the wash bay.
// app.js hands in its helpers and merges the views it gets back. None of this earns XP.
window.GBFun = (c) => {
  const { h, api, act, go, S, vehicle, unitOf, mi, head, snd, toast, remark, G, LS, addDays, levelTitle, sceneOpts } = c;
  const Sprites = window.Sprites;

  // ---- bumper stickers: earned by how a vehicle has actually been looked after ----
  function stickers(v) {
    const A = (id, name, desc, color, earned) => ({ id, name, desc, color, earned: !!earned });
    const high = { mi: 100000, km: 160000, hr: 1000 }[v.unit] || 100000;
    return [
      A('regular', 'REGULAR CUSTOMER', 'Ten services logged on this one.', '#f8d040', v.logs.length >= 10),
      A('clean', 'CLEAN SHEET', 'Five or more quests, and every one of them OK.', '#38a058', v.schedule.length >= 5 && v.schedule.every((s) => s.status === 'ok')),
      A('miler', 'HIGH MILER', `Past ${mi(high)} ${unitOf(v).U}.`, '#d83838', v.odometer >= high),
      A('logbook', 'FUEL LOGBOOK', 'Ten fill-ups written down.', '#3868d0', (v.fuel?.entries?.length || 0) >= 10),
      A('papers', 'PAPERS IN ORDER', 'A renewal date on file, and none of them late.', '#f868b0', v.dates.length > 0 && v.dates.every((d) => d.status !== 'overdue')),
      A('recalls', 'RECALL CLEAR', 'Checked for recalls, with none left open.', '#f8f8f0', v.recall.checked && !v.recall.open),
    ];
  }
  const stuck = (v) => stickers(v).filter((s) => s.earned);
  /** Say so when a vehicle has earned a sticker since this browser last looked. */
  function announce() {
    const seen = LS.get('stickers', {}), now = {}, fresh = [];
    for (const v of S.state.vehicles) {
      now[v.id] = stuck(v).map((s) => s.id);
      if (seen[v.id]) for (const s of stuck(v)) if (!seen[v.id].includes(s.id)) fresh.push(G.fmt(G.STICKER_NEW[0], { name: v.name, sticker: s.name }));
    }
    LS.set('stickers', now);
    if (fresh.length) setTimeout(() => { snd.ok(); toast(fresh[0].toUpperCase()); }, 3200);
  }

  // ---- the wash bay: scrub the grime off. It comes back in a week if the car is still neglected. ----
  const washed = (v) => { const d = LS.get('wash', {})[v.id]; return !!d && d > addDays(S.state.today, -7); };
  const grimy = (v) => !!v && !S.inspect && v.hp < 35 && !washed(v) && Sprites.plainCar(v);
  const flames = () => !!S.state && LS.get('flames', '') === S.state.today;

  function washView() {
    const v = vehicle(), K = 4;
    const car = document.createElement('canvas'); car.width = 56; car.height = 34;
    const cctx = car.getContext('2d');
    Sprites.vehicle(cctx, 2, 10, v);
    // dirt goes wherever there is car
    const px = cctx.getImageData(0, 0, 56, 34).data, solid = [];
    for (let y = 2; y < 30; y += 2) for (let x = 2; x < 54; x += 2) if (px[(y * 56 + x) * 4 + 3]) solid.push([x, y]);
    let seed = v.id * 7919 + 13;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const spots = Array.from({ length: Math.min(22, solid.length) }, () => { const [x, y] = solid[Math.floor(rnd() * solid.length)]; return { x, y }; });
    const bubbles = [];
    const cv = h('canvas', { width: 56 * K, height: 34 * K, class: 'wash', role: 'img', 'aria-label': `${v.name}, in need of a wash. Rub the dirt off, or use the hose button.` });
    const ctx = cv.getContext('2d');
    let done = false, tick = 0;
    const status = h('p', { class: 'hint', text: '' });
    const draw = () => {
      ctx.imageSmoothingEnabled = false;
      ctx.fillStyle = '#a8dcf8'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.fillStyle = '#8890a0'; ctx.fillRect(0, 31 * K, cv.width, 3 * K);
      ctx.drawImage(car, 0, 0, 56, 34, 0, 0, cv.width, cv.height);
      for (const s of spots) { ctx.fillStyle = '#806040'; ctx.fillRect((s.x - 1) * K, (s.y - 1) * K, 3 * K, 2 * K); ctx.fillStyle = '#5c4428'; ctx.fillRect(s.x * K, s.y * K, K, K); }
      for (const b of bubbles) { ctx.fillStyle = '#f8f8f0'; ctx.fillRect(b.x * K, (b.y - b.t / 3) * K, K, K); ctx.fillStyle = '#d8f0f8'; ctx.fillRect((b.x + 1) * K, (b.y - 1 - b.t / 3) * K, K, K); }
      if (done) for (const [x, y] of [[10, 8], [30, 5], [46, 11], [20, 20], [40, 22]]) if ((tick + x) % 4 < 2) { ctx.fillStyle = '#f8f8f0'; ctx.fillRect(x * K, (y - 1) * K, K, 3 * K); ctx.fillRect((x - 1) * K, y * K, 3 * K, K); }
      status.textContent = done ? 'SPOTLESS.' : `${spots.length} DIRTY ${spots.length === 1 ? 'SPOT' : 'SPOTS'} LEFT`;
    };
    const finish = () => {
      if (done) return;
      done = true;
      LS.set('wash', { ...LS.get('wash', {}), [v.id]: S.state.today });
      snd.fanfare();
      remark(G.pick(G.WASH_DONE, 'wash' + v.id + S.state.today));
      draw();
    };
    const scrub = (e) => {
      if (done || (e.type === 'pointermove' && e.pointerType === 'mouse' && !e.buttons)) return;
      const box = cv.getBoundingClientRect(), x = (e.clientX - box.left) / box.width * 56, y = (e.clientY - box.top) / box.height * 34;
      let hit = false;
      for (let i = spots.length - 1; i >= 0; i--) if (Math.abs(spots[i].x - x) < 4 && Math.abs(spots[i].y - y) < 4) { spots.splice(i, 1); hit = true; }
      if (bubbles.length < 40) bubbles.push({ x: Math.round(x), y: Math.round(y), t: 0 });
      if (hit) snd.blip();
      if (!spots.length) finish(); else draw();
    };
    cv.addEventListener('pointerdown', scrub);
    cv.addEventListener('pointermove', scrub);
    const timer = setInterval(() => {
      if (!cv.isConnected) return clearInterval(timer);
      tick++;
      for (let i = bubbles.length - 1; i >= 0; i--) if (++bubbles[i].t > 9) bubbles.splice(i, 1);
      draw();
    }, 180);
    draw();
    return h('div', {}, head('WASH BAY'),
      h('p', { class: 'hint', text: 'Rub the dirt off with your finger or the mouse. Just for looks: it does not change HP or earn XP.' }),
      cv, status,
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'btn', text: 'USE THE HOSE', onclick: () => { spots.length = 0; finish(); } }),
        h('button', { type: 'button', class: 'btn primary', text: 'DONE', onclick: () => go('home') })));
  }

  // ---- share card: a picture of the car and its numbers, made on this device and never uploaded ----
  function drawCard(cv, v) {
    const st = S.state, ctx = cv.getContext('2d'), u = unitOf(v);
    const classic = document.documentElement.dataset.console === 'classic';
    const bg = classic ? '#9bbc0f' : '#202040', ink = classic ? '#0f380f' : '#f8f8f0', accent = classic ? '#0f380f' : '#f8d040', dim = classic ? '#306230' : '#a0a8c8';
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = bg; ctx.fillRect(0, 0, cv.width, cv.height);
    const sc = document.createElement('canvas'); sc.width = 160; sc.height = 56;
    Sprites.scene(sc.getContext('2d'), { ...sceneOpts(), frame: 0, act: null, visitor: null, odo: null, honk: false });
    ctx.fillStyle = ink; ctx.fillRect(12, 12, 616, 220);
    ctx.drawImage(sc, 0, 0, sc.width, sc.height, 16, 16, 608, 212);
    const text = (s, x, y, size, col, align = 'left') => { ctx.font = `${size}px "Press Start 2P", monospace`; ctx.fillStyle = col; ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.fillText(s, x, y); };
    const sub = [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ').toUpperCase();
    text(v.name.toUpperCase().slice(0, 24), 20, 250, 22, accent);
    if (sub && sub !== v.name.toUpperCase()) text(sub.slice(0, 44), 20, 282, 12, dim);
    text(`${u.u === 'hr' ? 'HRS' : 'ODO'} ${v.odometer ? mi(v.odometer) + ' ' + u.U : '------'}`, 20, 310, 14, ink);
    text(`HP ${v.hp}/100`, 620, 310, 14, ink, 'right');
    text(`LV${st.level} ${levelTitle(st.level)}`, 20, 336, 12, ink);
    const n = stuck(v).length, t = st.trophies.filter((x) => x.earned).length;
    text(`${t} ${t === 1 ? 'TROPHY' : 'TROPHIES'}  ${n} ${n === 1 ? 'STICKER' : 'STICKERS'}`, 620, 336, 12, ink, 'right');
    stuck(v).forEach((s, i) => { ctx.fillStyle = ink; ctx.fillRect(20 + i * 30, 360, 24, 16); ctx.fillStyle = s.color; ctx.fillRect(22 + i * 30, 362, 20, 12); });
    text(`MECHANIC: ${G.NAME}`, 20, 384, 10, dim);
    text('GARAGEBOY', 620, 380, 14, accent, 'right');
  }
  function cardView() {
    const v = vehicle();
    const cv = h('canvas', { width: 640, height: 404, class: 'share-card', role: 'img', 'aria-label': `Share card for ${v.name}` });
    drawCard(cv, v);
    document.fonts?.ready.then(() => { if (cv.isConnected) drawCard(cv, v); });
    const name = `garageboy-${v.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card'}.png`;
    const file = () => new Promise((res) => cv.toBlob((b) => res(b && new File([b], name, { type: 'image/png' })), 'image/png'));
    const save = async () => {
      const f = await file();
      if (!f) return toast('COULD NOT MAKE THE PICTURE');
      const url = URL.createObjectURL(f), a = h('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      snd.ok();
    };
    const share = async () => {
      const f = await file();
      if (f && navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: v.name }); } catch { /* closed the share sheet */ } } else save();
    };
    return h('div', {}, head('SHARE CARD', 'shop'),
      h('p', { class: 'hint', text: 'Made on this device in whichever console you are using. Nothing is uploaded: you choose where it goes.' }),
      cv,
      h('div', { class: 'form-actions' },
        h('button', { type: 'button', class: 'btn', text: 'SAVE PNG', onclick: save }),
        navigator.share ? h('button', { type: 'button', class: 'btn primary', text: 'SHARE', onclick: share }) : null));
  }

  // ---- the shop counter ----
  // The colour is set through the element, not an attribute: the page's content policy refuses inline styles.
  const dot = (s) => { const el = h('span', { class: 'sticker-dot' }); if (s.earned) el.style.background = s.color; return el; };
  function shopView() {
    const st = S.state, shop = st.shop, v = vehicle();
    const buy = async (it) => {
      if (shop.points < it.price) { snd.bad(); return remark(G.fmt(G.pick(G.SHOP_POOR, it.id), { n: it.price - shop.points }), 'worried'); }
      if (await act(() => api('PUT', '/api/me/settings', { decor_buy: it.id }))) { snd.fanfare(); remark(G.SHOP_BUY[it.id] || 'Sold.'); }
    };
    const toggle = async (it) => {
      const on = shop.items.filter((x) => x.on && x.id !== it.id).map((x) => x.id);
      if (!it.on) on.push(it.id);
      if (await act(() => api('PUT', '/api/me/settings', { decor_on: on }))) snd.select();
    };
    const list = v ? stickers(v) : [];
    return h('div', {}, head('THE SHOP'),
      h('div', { class: 'summary' }, h('span', { text: `POINTS: ${shop.points}` }), h('span', { class: 'hint', text: 'XP EARNED, MINUS WHAT YOU SPENT' })),
      h('h3', { text: 'DECOR' }),
      st.settings.dlc && v && v.type !== 'car' ? h('p', { class: 'hint', text: 'Decor goes in the garage, so it shows with a car or truck in the bay.' }) : null,
      h('ul', { class: 'trophies' }, shop.items.map((it) => h('li', { class: 'trophy ' + (it.owned ? 'earned' : '') },
        h('span', { class: 'trophy-name', text: it.name }),
        h('span', { class: 'trophy-desc', text: it.owned ? (it.on ? 'ON SHOW' : 'IN STORAGE') : `${it.price} POINTS` }),
        it.owned
          ? h('button', { type: 'button', class: 'btn mini', text: it.on ? 'PUT AWAY' : 'PUT OUT', onclick: () => toggle(it) })
          : h('button', { type: 'button', class: 'btn mini' + (shop.points >= it.price ? ' primary' : ''), text: 'BUY', onclick: () => buy(it) })))),
      v ? h('h3', { text: `STICKERS: ${v.name.toUpperCase()}` }) : null,
      v ? h('ul', { class: 'trophies' }, [...list].sort((a, b) => b.earned - a.earned).map((s) => h('li', { class: 'trophy ' + (s.earned ? 'earned' : 'locked') },
        h('span', { class: 'trophy-name' }, dot(s), s.name),
        h('span', { class: 'trophy-desc', text: s.desc })))) : null,
      v ? h('h3', { text: 'SHARE CARD' }) : null,
      v ? h('div', { class: 'opt-row' }, h('span', { text: `A PICTURE OF ${v.name.toUpperCase()}` }), h('button', { type: 'button', class: 'btn', text: 'MAKE ONE', onclick: () => { go('card'); remark(G.CARD[0]); } })) : null,
    );
  }

  return { views: { shop: shopView, wash: washView, card: cardView }, stickers, stuck, announce, washed, grimy, flames };
};
