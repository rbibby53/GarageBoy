'use strict';
// Pixel art, drawn in code so there are no image assets to ship.
window.Sprites = (() => {
  const PAL = {
    K: '#202040', C: '#d83838', c: '#982028', S: '#f8c898', s: '#e0a070', H: '#704028',
    W: '#f8f8f0', B: '#3860c0', G: '#a8b0c0',
  };

  const GUS_FACE = [
    '....KKKKKKKK....',
    '...KCCCCCCCCK...',
    '..KCCCWWWWCCCK..',
    '..KCCCWWWWCCCK..',
    '.KKccccccccccKK.',
    '.KKKKKKKKKKKKKK.',
    '..KSSSSSSSSSSK..',
    '.KSSKKSSSSKKSSK.',
    '.KsSKWSSSSKWSsK.',
    '..KSSSSssSSSSK..',
    '..KSHHHHHHHHSK..',
    '..KSHHSSSSHHSK..',
    '...KSSSSSSSSK...',
    '..KKKSSSSSSKKK..',
    '.KBBGKKKKKKGBBK.',
    '.KBBGGGGGGGGBBK.',
  ];
  const withRows = (base, rows) => base.map((r, i) => rows[i] || r);
  const FACE = {
    idle: GUS_FACE,
    talk: withRows(GUS_FACE, { 11: '..KSHHKKKKHHSK..' }),
    blink: withRows(GUS_FACE, { 7: '.KSSSSSSSSSSSSK.', 8: '.KsSKKSSSSKKSsK.' }),
  };

  const GUS_BODY = [
    '...KKKKKK...',
    '..KCCCCCCK..',
    '.KKKKKKKKKK.',
    '..KSKSSKSK..',
    '..KSSSSSSK..',
    '..KSHHHHSK..',
    '...KSSSSK...',
    '.KKBGGGGBKK.',
    'KSKBBGGBBKSK',
    'KSKBBBBBBKSK',
    'KSKBBBBBBKSK',
    '.K.KBBBBK.K.',
    '..KBBBBBBK..',
    '..KBBKKBBK..',
    '..KBK..KBK..',
    '..KBK..KBK..',
    '.KKKK..KKKK.',
  ];

  function grid(ctx, rows, x, y) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const col = PAL[row[i]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(x + i, y + j, 1, 1);
      }
    });
  }

  const PAINT = {
    red: ['#d83838', '#982028'], blue: ['#3868d0', '#203c90'], green: ['#38a058', '#206038'],
    silver: ['#b8c0c8', '#808898'], white: ['#f0f0e8', '#b0b8c0'], black: ['#505868', '#303040'],
    gold: ['#e0b030', '#a07818'],
  };

  // Side views facing right, 52 x 23 px. Each style is a cabin on the same lower body.
  const BODY_ROWS = [[2, 50], [1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [2, 50]];
  const CABINS = {
    suv: { rows: [[10, 36], [9, 37], [8, 38], [8, 39], [7, 40], [7, 41], [7, 42], [6, 43]], glassFrom: 2, pillars: [20, 21, 31, 32] },
    sedan: { rows: [null, null, [17, 33], [16, 34], [15, 35], [14, 37], [13, 39], [12, 41]], glassFrom: 3, pillars: [25, 26] },
    truck: { rows: [[25, 37], [24, 38], [23, 39], [23, 40], [23, 41], [23, 42], [23, 43], [1, 44]], glassFrom: 2, pillars: [31, 32] },
  };
  function car(ctx, x, y, color, style) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cabin = CABINS[style] || CABINS.suv;
    const rows = [...cabin.rows, ...BODY_ROWS];
    const W = 52, H = 23;
    const cells = Array.from({ length: H }, () => new Array(W).fill(null));
    rows.forEach((row, j) => {
      if (!row) return;
      for (let i = row[0]; i <= row[1]; i++) cells[j][i] = j >= 14 ? shade : body;
    });
    for (let j = cabin.glassFrom; j <= 6; j++) {
      const [l, r] = rows[j];
      for (let i = l + 2; i <= r - 2; i++) if (!cabin.pillars.includes(i)) cells[j][i] = j === cabin.glassFrom ? '#d8f0f8' : '#88c8e8';
    }
    if (style === 'truck') for (let i = 3; i <= 20; i += 1) cells[9][i] = shade; // bed side crease
    // lights, door handles
    cells[10][50] = cells[11][50] = cells[10][49] = '#f8e060';
    cells[10][1] = cells[11][1] = cells[10][2] = '#f84848';
    const handles = style === 'truck' ? [33, 34] : style === 'sedan' ? [22, 23, 30, 31] : [17, 18, 28, 29];
    for (const i of handles) cells[9][i] = PAL.K;
    // wheels
    for (const cx of [11, 40]) {
      for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
        const d = dx * dx + dy * dy, j = 17 + dy, i = cx + dx;
        if (j < 0 || j >= H || i < 0 || i >= W) continue;
        if (d <= 30) cells[j][i] = d <= 5 ? '#c8d0d8' : d <= 12 ? '#687080' : '#282838';
        else if (d <= 44 && j <= 17) cells[j][i] = cells[j][i] && PAL.K; // wheel arch
      }
    }
    // outline: any filled cell touching empty space
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const col = cells[j][i];
      if (!col) continue;
      const edge = !cells[j - 1]?.[i] || !cells[j + 1]?.[i] || !cells[j][i - 1] || !cells[j][i + 1];
      ctx.fillStyle = edge && j < 18 ? PAL.K : col;
      ctx.fillRect(x + i, y + j, 1, 1);
    }
  }

  function moto(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 6, 26, 17, 18, '#a8b0c0'); // exhaust
    fill(cells, 17, 32, 9, 16, '#687080'); // engine
    fill(cells, 20, 29, 11, 14, '#404858');
    fill(cells, 4, 13, 7, 8, body); // rear fender
    fill(cells, 10, 22, 5, 7, '#303040'); // seat
    fill(cells, 22, 33, 4, 8, body); // tank
    fill(cells, 22, 33, 8, 8, shade);
    for (let i = 0; i <= 12; i++) fill(cells, 35 + Math.floor(i / 2), 36 + Math.floor(i / 2), 3 + i, 3 + i, '#687080'); // fork
    fill(cells, 31, 37, 1, 2, '#404858'); // bars
    fill(cells, 37, 40, 4, 7, '#f8e060'); // headlight
    fill(cells, 37, 46, 8, 9, body); // front fender
    wheel(cells, 9, 16, 6);
    wheel(cells, 42, 16, 6);
    paint(ctx, cells, x, y);
  }

  const blank = (w, h) => Array.from({ length: h }, () => new Array(w).fill(null));
  const fill = (cells, x0, x1, y0, y1, col) => {
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) if (cells[j] && i >= 0 && i < cells[j].length) cells[j][i] = col;
  };
  // Paints a cell grid, outlining every cell that touches empty space.
  function paint(ctx, cells, x, y) {
    for (let j = 0; j < cells.length; j++) for (let i = 0; i < cells[j].length; i++) {
      const col = cells[j][i];
      if (!col) continue;
      const edge = !cells[j - 1]?.[i] || !cells[j + 1]?.[i] || !cells[j][i - 1] || !cells[j][i + 1];
      ctx.fillStyle = edge ? PAL.K : col;
      ctx.fillRect(x + i, y + j, 1, 1);
    }
  }
  function wheel(cells, cx, cy, rad) {
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const d = dx * dx + dy * dy;
      if (d <= rad * rad + rad && cells[cy + dy]?.[cx + dx] !== undefined) cells[cy + dy][cx + dx] = d <= 4 ? '#c8d0d8' : d <= 10 ? '#687080' : '#282838';
    }
  }

  // Open runabout with an outboard, facing right. 52 x 23 px; rows 18+ sit under the waterline.
  function boat(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 44, 51, 10, 10, body); // bow rise
    for (let j = 11; j <= 19; j++) fill(cells, 4, 51 - (j - 11) * 2, j, j, j <= 12 ? '#f0f0e8' : j >= 17 ? shade : body);
    fill(cells, 22, 30, 7, 10, shade); // console
    fill(cells, 31, 33, 4, 10, '#88c8e8'); // windshield
    fill(cells, 31, 33, 4, 4, '#d8f0f8');
    fill(cells, 13, 19, 8, 10, '#f0f0e8'); // seat
    fill(cells, 13, 14, 5, 7, '#f0f0e8');
    fill(cells, 0, 5, 5, 12, '#505868'); // outboard
    fill(cells, 0, 5, 7, 7, '#d83838');
    fill(cells, 2, 3, 13, 21, '#687080');
    fill(cells, 0, 5, 20, 21, '#687080');
    fill(cells, 40, 41, 13, 14, '#f0f0e8'); // bow number
    fill(cells, 43, 43, 13, 14, '#f0f0e8');
    paint(ctx, cells, x, y);
  }

  // Quad bike facing right. 52 x 23 px.
  function atv(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 2, 11, 4, 4, '#687080'); fill(cells, 4, 4, 5, 6, '#687080'); fill(cells, 9, 9, 5, 6, '#687080'); // rear rack
    fill(cells, 40, 49, 5, 5, '#687080'); fill(cells, 42, 42, 6, 6, '#687080'); fill(cells, 47, 47, 6, 6, '#687080'); // front rack
    fill(cells, 34, 35, 1, 5, '#404858'); fill(cells, 31, 37, 0, 1, '#404858'); // bars
    fill(cells, 13, 27, 5, 7, '#303040'); // seat
    fill(cells, 28, 34, 4, 7, body); // tank
    fill(cells, 14, 38, 8, 13, body);
    fill(cells, 14, 38, 12, 13, shade);
    fill(cells, 3, 18, 7, 9, body); // fenders
    fill(cells, 33, 48, 7, 9, body);
    fill(cells, 20, 31, 12, 15, '#687080'); // engine
    fill(cells, 22, 30, 16, 16, '#303040');
    fill(cells, 39, 40, 8, 9, '#f8e060');
    wheel(cells, 10, 16, 6);
    wheel(cells, 41, 16, 6);
    paint(ctx, cells, x, y);
  }

  const drawVehicle = { car: (ctx, x, y, color, style) => (style === 'moto' ? moto : car)(ctx, x, y, color, style), boat, offroad: atv };

  // The backdrop depends on what is parked in it: garage, dock or trailhead.
  function scene(ctx, { color, type = 'car', style = 'suv', frame = 0, mood = 'ok', showCar = true }) {
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    if (showCar && type === 'boat') return dock(ctx, r, { color, frame, mood });
    if (showCar && type === 'offroad') return trail(ctx, r, { color, frame, mood });
    r(0, 0, 160, 56, '#c8d8e8');
    for (let x = 0; x < 160; x += 16) r(x, 0, 1, 38, '#b0c4d8'); // wall panels
    r(0, 36, 160, 2, '#202040');
    r(0, 38, 160, 18, '#8890a0');
    for (let x = 0; x < 160; x += 8) r(x + ((x / 8) % 2 ? 0 : 4), 44, 3, 1, '#a0a8b8'); // floor specks
    r(0, 50, 160, 1, '#70788a');
    // pegboard with tools
    r(6, 6, 30, 18, '#e0c088'); r(6, 6, 30, 1, '#202040'); r(6, 23, 30, 1, '#202040'); r(6, 6, 1, 18, '#202040'); r(35, 6, 1, 18, '#202040');
    r(11, 10, 2, 9, '#687080'); r(10, 9, 4, 2, '#687080'); // wrench
    r(18, 9, 2, 6, '#d83838'); r(18, 15, 2, 5, '#a8b0c0'); // screwdriver
    r(24, 10, 7, 3, '#687080'); r(27, 13, 1, 7, '#704028'); // hammer
    // window
    r(112, 6, 26, 16, '#202040'); r(113, 7, 24, 14, '#a0e0f8'); r(124, 7, 1, 14, '#202040'); r(113, 13, 24, 1, '#202040');
    r(115, 9, 4, 1, '#f8f8f0'); r(128, 16, 5, 1, '#f8f8f0');
    // tire stack + toolbox
    for (let i = 0; i < 3; i++) { r(142, 30 - i * 5 + 3, 14, 5, '#282838'); r(145, 30 - i * 5 + 5, 8, 1, '#687080'); }
    r(92, 30, 14, 8, '#d83838'); r(92, 30, 14, 1, '#202040'); r(92, 33, 14, 1, '#982028'); r(97, 34, 4, 1, '#f8f8f0');
    if (showCar) {
      r(14, 50, 54, 2, '#687080'); // shadow
      drawVehicle.car(ctx, 14, 29, color, style);
      if (mood === 'bad' && frame % 2) { r(8, 40, 3, 3, '#f8f8f0'); r(4, 36, 4, 4, '#e8e8e0'); r(1, 31, 4, 4, '#d8d8d0'); } // exhaust puffs
      if (mood === 'great' && frame % 2) { r(60, 27, 1, 5, '#f8f8f0'); r(58, 29, 5, 1, '#f8f8f0'); r(22, 24, 1, 3, '#f8f8f0'); r(21, 25, 3, 1, '#f8f8f0'); } // sparkle
    }
    r(74, 51, 14, 2, '#687080');
    gusAt(ctx, r, 34, frame, mood);
  }

  function gusAt(ctx, r, top, frame, mood) {
    const gy = top + (frame % 2);
    grid(ctx, GUS_BODY, 75, gy);
    if (mood === 'bad') { r(80, gy - 9, 2, 5, '#d83030'); r(80, gy - 3, 2, 2, '#d83030'); } // "!"
  }

  function dock(ctx, r, { color, frame, mood }) {
    r(0, 0, 160, 56, '#a8dcf8');
    r(132, 5, 10, 10, '#f8e060'); r(130, 7, 14, 6, '#f8e060'); r(134, 3, 6, 14, '#f8e060'); // sun
    r(14, 7, 18, 3, '#f8f8f0'); r(18, 5, 10, 2, '#f8f8f0'); r(84, 11, 14, 3, '#f8f8f0'); r(88, 9, 7, 2, '#f8f8f0'); // clouds
    r(0, 29, 160, 4, '#58a868'); r(20, 27, 30, 2, '#58a868'); r(96, 26, 44, 3, '#58a868'); // far shore
    r(0, 33, 160, 23, '#3878c8');
    const bob = frame % 4 < 2 ? 0 : 1;
    boat(ctx, 8, 15 + bob, color);
    r(0, 35, 68, 21, '#3878c8'); // water in front of the hull
    for (let x = 0; x < 160; x += 12) { r(x + (frame % 2 ? 2 : 6), 38, 5, 1, '#88b8f0'); r(x + (frame % 2 ? 8 : 3), 46, 4, 1, '#88b8f0'); r(x + 1, 52, 6, 1, '#2858a0'); }
    // dock
    for (const x of [72, 100, 128, 154]) { r(x, 36, 4, 20, '#704028'); r(x, 36, 1, 20, '#202040'); }
    r(66, 36, 94, 5, '#c89858'); r(66, 36, 94, 1, '#202040'); r(66, 40, 94, 1, '#202040');
    for (let x = 76; x < 160; x += 10) r(x, 37, 1, 3, '#a07040');
    r(140, 26, 12, 10, '#d83838'); r(140, 26, 12, 1, '#202040'); r(140, 30, 12, 1, '#982028'); // cooler
    r(110, 22, 2, 14, '#704028'); r(104, 22, 14, 6, '#f8f8f0'); r(104, 22, 14, 1, '#202040'); r(104, 27, 14, 1, '#202040'); r(107, 24, 8, 1, '#3878c8'); // sign
    if (mood === 'great' && frame % 2) { r(48, 10, 1, 5, '#f8f8f0'); r(46, 12, 5, 1, '#f8f8f0'); }
    gusAt(ctx, r, 19, frame, mood);
  }

  function trail(ctx, r, { color, frame, mood }) {
    r(0, 0, 160, 56, '#a8dcf8');
    r(20, 6, 16, 3, '#f8f8f0'); r(24, 4, 8, 2, '#f8f8f0'); r(96, 9, 18, 3, '#f8f8f0');
    for (let i = 0; i < 14; i++) { r(40 + i * 3, 37 - i, 90 - i * 6, 1, '#58a868'); } // big hill
    for (let i = 0; i < 9; i++) { r(i * 3 - 10, 37 - i, 60 - i * 6, 1, '#489058'); r(112 + i * 3, 37 - i, 60 - i * 6, 1, '#489058'); }
    r(0, 38, 160, 18, '#c89858'); r(0, 38, 160, 1, '#202040');
    for (let x = 0; x < 160; x += 10) { r(x + 3, 43, 3, 1, '#a07040'); r(x + 7, 49, 2, 1, '#e0b878'); r(x, 53, 4, 1, '#a07040'); }
    // pine tree
    r(133, 30, 3, 8, '#704028');
    for (let i = 0; i < 4; i++) { r(128 + i, 26 - i * 5, 13 - i * 2, 5, '#206038'); r(128 + i, 30 - i * 5, 13 - i * 2, 1, '#202040'); }
    // trail marker
    r(104, 26, 2, 12, '#704028'); r(98, 24, 14, 6, '#e0c088'); r(98, 24, 14, 1, '#202040'); r(98, 29, 14, 1, '#202040'); r(101, 26, 6, 1, '#202040'); r(106, 25, 1, 3, '#202040');
    r(14, 51, 54, 2, '#a07040');
    atv(ctx, 14, 29, color);
    if (mood === 'bad' && frame % 2) { r(8, 40, 3, 3, '#f8f8f0'); r(4, 36, 4, 4, '#e8e8e0'); r(1, 31, 4, 4, '#d8d8d0'); }
    if (mood === 'great' && frame % 2) { r(60, 24, 1, 5, '#f8f8f0'); r(58, 26, 5, 1, '#f8f8f0'); }
    r(74, 51, 14, 2, '#a07040');
    gusAt(ctx, r, 34, frame, mood);
  }

  function face(ctx, frame) {
    ctx.clearRect(0, 0, 16, 16);
    grid(ctx, FACE[frame] || FACE.idle, 0, 0);
  }

  return { scene, face, drawVehicle, PAINT };
})();
