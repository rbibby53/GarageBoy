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
  // Expressions change the brow and eye rows; talking and blinking are laid over whichever is showing.
  const MOODS = {
    idle: {},
    happy: { 7: '.KSSKKSSSSKKSSK.', 8: '.KsKSSKSSKSSKsK.', 11: '..KSHKSSSSKHSK..' },
    worried: { 6: '..KSSSKSSKSSSK..', 7: '.KSSKKSSSSKKSSW.', 8: '.KsSKWSSSSKWSsW.' },
    think: { 6: '..KSSSSSSKKKSK..', 7: '.KSSKKSSSSSSSSK.', 8: '.KsSKWSSSSKKSsK.' },
  };
  const FRAMES = {
    idle: {},
    talk: { 11: '..KSHHKKKKHHSK..' },
    blink: { 7: '.KSSSSSSSSSSSSK.', 8: '.KsSKKSSSSKKSsK.' },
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

  const GUS_WAVE = withRows(GUS_BODY, {
    4: '..KSSSSSSKKK', 5: '..KSHHHHSKSK', 6: '...KSSSSKKSK', 7: '.KKBGGGGBBK.', 8: 'KSKBBGGBBK..', 9: 'KSKBBBBBBK..', 10: 'KSKBBBBBBK..', 11: '.K.KBBBBK...',
  });

  function grid(ctx, rows, x, y, pal = PAL) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const col = pal[row[i]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(x + i, y + j, 1, 1);
      }
    });
  }

  // ---- the crew: three mechanics on the same frame as Gus. One of them keeps your books.
  // Faces share his eye and brow rows so the expressions work on all three; `sides` puts each one's hair back at the edges.
  const CREW = {
    gus: { name: 'GUS', face: GUS_FACE, body: GUS_BODY, wave: GUS_WAVE, pal: {}, moods: MOODS, frames: FRAMES },
    // Rosie: red spotted bandana, dark hair, no moustache.
    rosie: {
      name: 'ROSIE', ownHat: true, pal: { H: '#3c2838', L: '#c84858', B: '#284890', G: '#e8e0d0' },
      face: [
        '....KKKKKKKK....',
        '...KCCCCCCCCK...',
        '..KCWCCCCWCCCK..',
        '..KCCCWCCCCWCK..',
        '.KKccccccccccKK.',
        '.KHHHHKKKKHHHHK.',
        '.KHSSSSSSSSSSHK.',
        '.KHSKKSSSSKKSHK.',
        '.KHSKWSSSSKWSHK.',
        '.KHSSSSssSSSSHK.',
        '..KSSSSSSSSSSK..',
        '..KSSSLLLLSSSK..',
        '...KSSSSSSSSK...',
        '..KKKSSSSSSKKK..',
        '.KBBGKKKKKKGBBK.',
        '.KBBGGGGGGGGBBK.',
      ],
      sides: { 6: ['.KH', 'HK.'], 7: ['.KH', 'HK.'], 8: ['.KH', 'HK.'] },
      moods: { ...MOODS, happy: { ...MOODS.happy, 11: '..KSSLLLLLLSSK..' } },
      frames: { ...FRAMES, talk: { 11: '..KSSSKKKKSSSK..' } },
      body: withRows(GUS_BODY, { 1: '..KCWCCWCK..', 2: '..KccccccK..', 3: '.KHSKSSKSHK.', 4: '.KHSSSSSSHK.', 5: '..KSSLLSSK..' }),
    },
    // Abayomi: a head of curls, round wire glasses, a thin moustache and a big smile.
    abayomi: {
      name: 'ABAYOMI', pal: { S: '#b87850', s: '#946038', A: '#2c2030', a: '#4c3c54', M: '#3c2828', B: '#2c7a6c', G: '#f0f0e8' }, glasses: '#e0b860',
      face: [
        '..KKKKKKKKKKKK..',
        '.KAAaAAAAaAAAAK.',
        'KAAAAAaAAAAAaAAK',
        'KAaAAAAAAAAAAAAK',
        'KAAAAaAAAAaAAAAK',
        'KAAAASSSSSSAAAaK',
        'KAASSSSSSSSSSAAK',
        'KAASKKSSSSKKSAAK',
        '.KsSKWSSSSKWSsK.',
        '..KSSSSssSSSSK..',
        '..KSSMMMMMMSSK..',
        '..KSSSWWWWSSSK..',
        '...KSSSSSSSSK...',
        '..KKKSSSSSSKKK..',
        '.KBBGKKKKKKGBBK.',
        '.KBBGGGGGGGGBBK.',
      ],
      sides: { 6: ['KAA', 'AAK'], 7: ['KAA', 'AAK'] },
      moods: { ...MOODS, happy: { ...MOODS.happy, 11: '..KSKWWWWWWKSK..' } },
      frames: { ...FRAMES, talk: { 11: '..KSSSKKKKSSSK..' } },
      body: withRows(GUS_BODY, { 0: '..KKKKKKKK..', 1: '.KAAaAAaAAK.', 2: '.KAAAAAAAAK.', 3: '.KASKSSKSAK.', 5: '..KSMMMMSK..' }),
    },
  };
  // The wave only changes the arm, so each body keeps its own head and takes Gus's raised arm.
  for (const m of Object.values(CREW)) {
    if (!m.wave) m.wave = m.body.map((row, j) => (j >= 4 && j <= 6 ? row.slice(0, 9) + GUS_WAVE[j].slice(9) : j >= 7 && j <= 11 ? GUS_WAVE[j] : row));
  }
  let crewId = 'gus';
  const mech = () => CREW[crewId];
  /** 16 x 16 portrait of one of the crew. */
  function crewFace(ctx, id, frame = 'idle', mood = 'idle', pal) {
    const m = CREW[id] || CREW.gus;
    let rows = withRows(withRows(m.face, m.moods[mood] || {}), mood === 'happy' && frame === 'blink' ? {} : m.frames[frame] || {});
    if (m.sides) rows = rows.map((row, i) => (m.sides[i] ? m.sides[i][0] + row.slice(3, 13) + m.sides[i][1] : row));
    ctx.clearRect(0, 0, 16, 16);
    grid(ctx, rows, 0, 0, pal || { ...PAL, ...m.pal });
    if (m.glasses) {
      ctx.fillStyle = m.glasses;
      for (const x of [3, 9]) { ctx.fillRect(x, 6, 4, 1); ctx.fillRect(x, 9, 4, 1); ctx.fillRect(x, 7, 1, 2); ctx.fillRect(x + 3, 7, 1, 2); }
      ctx.fillRect(7, 7, 2, 1);
    }
  }

  const PAINT = {
    red: ['#d83838', '#982028'], blue: ['#3868d0', '#203c90'], green: ['#38a058', '#206038'],
    silver: ['#b8c0c8', '#808898'], white: ['#f0f0e8', '#b0b8c0'], black: ['#505868', '#303040'],
    gold: ['#e0b030', '#a07818'], charcoal: ['#6c727c', '#454a56'], iceblue: ['#b4cce0', '#7c98b8'], burgundy: ['#8c2838', '#641c28'],
    wrblue: ['#2c4cc0', '#182c80'],
  };
  const PAINT_NAMES = { iceblue: 'ICE BLUE', wrblue: 'RALLY BLUE' };

  const blank = (w, h) => Array.from({ length: h }, () => new Array(w).fill(null));
  const fill = (cells, x0, x1, y0, y1, col) => {
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) if (cells[j] && i >= 0 && i < cells[j].length) cells[j][i] = col;
  };
  // Paints a cell grid, outlining every cell that touches empty space.
  function paint(ctx, cells, x, y, noEdgeFrom = Infinity) {
    for (let j = 0; j < cells.length; j++) for (let i = 0; i < cells[j].length; i++) {
      const col = cells[j][i];
      if (!col) continue;
      const edge = !cells[j - 1]?.[i] || !cells[j + 1]?.[i] || !cells[j][i - 1] || !cells[j][i + 1];
      ctx.fillStyle = edge && j < noEdgeFrom ? PAL.K : col;
      ctx.fillRect(x + i, y + j, 1, 1);
    }
  }
  function wheel(cells, cx, cy, rad, knobby) {
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const d = dx * dx + dy * dy;
      if (d <= rad * rad + rad && cells[cy + dy]?.[cx + dx] !== undefined) cells[cy + dy][cx + dx] = d <= 4 ? '#c8d0d8' : d <= 10 ? '#687080' : '#282838';
    }
    if (knobby) for (const [dx, dy] of [[0, -rad - 1], [rad + 1, 0], [-rad - 1, 0], [rad - 1, -rad + 1], [-rad + 1, -rad + 1]]) {
      if (cells[cy + dy]?.[cx + dx] !== undefined) cells[cy + dy][cx + dx] = '#282838';
    }
  }
  const GLASS = '#88c8e8', SHINE = '#d8f0f8', DARK = '#303040', STEEL = '#687080', CHROME = '#a8b0c0', CREAM = '#f0f0e8', LAMP = '#f8e060';

  // ---- cars: side views facing right. Every style is a cabin sitting on the same 52 x 10 lower body,
  // so the wheels, lights and stance line up. Taller cabins simply grow upward.
  const BODY_ROWS = [[2, 50], [1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [2, 50]];
  const CABINS = {
    suv: { rows: [[10, 36], [9, 37], [8, 38], [8, 39], [7, 40], [7, 41], [7, 42], [6, 43]], glassFrom: 2, pillars: [20, 21, 31, 32], handles: [17, 18, 28, 29],
      extra(c, n) { fill(c, 13, 33, n - 9, n - 9, DARK); } }, // roof rails
    sedan: { rows: [null, null, [17, 33], [16, 34], [15, 35], [14, 37], [13, 39], [12, 41]], glassFrom: 3, pillars: [25, 26], handles: [22, 23, 30, 31] },
    hatch: { rows: [null, null, [9, 33], [8, 34], [7, 35], [7, 37], [6, 39], [6, 41]], glassFrom: 3, pillars: [19, 20], handles: [16, 17, 27, 28],
      extra(c, n, body) { fill(c, 5, 8, n - 6, n - 6, body); } }, // little roof spoiler
    coupe: { rows: [null, null, null, [20, 31], [17, 33], [14, 35], [11, 38], [8, 41]], glassFrom: 4, pillars: [], handles: [25, 26],
      extra(c, n, body, shade) { fill(c, 1, 5, n - 2, n - 2, body); fill(c, 2, 3, n - 1, n - 1, shade); fill(c, 6, 46, n + 5, n + 5, CREAM); } }, // wing + rocker stripe
    wagon: { rows: [null, null, [5, 35], [4, 36], [3, 37], [3, 39], [3, 41], [3, 42]], glassFrom: 3, pillars: [13, 14, 24, 25], handles: [18, 19, 29, 30],
      extra(c, n) { fill(c, 8, 30, n - 7, n - 7, DARK); fill(c, 10, 10, n - 7, n - 6, DARK); fill(c, 28, 28, n - 7, n - 6, DARK); } }, // roof rack
    van: { rows: [[7, 38], [6, 40], [5, 42], [4, 43], [4, 44], [3, 45], [3, 46], [3, 47]], glassFrom: 2, pillars: [15, 16, 28, 29], handles: [20, 21, 33, 34],
      extra(c, n, body, shade) { fill(c, 17, 27, n + 3, n + 3, shade); } }, // sliding door track
    truck: { rows: [[25, 37], [24, 38], [23, 39], [23, 40], [23, 41], [23, 42], [23, 43], [1, 44]], glassFrom: 2, pillars: [31, 32], handles: [33, 34],
      extra(c, n, body, shade) { fill(c, 3, 20, n + 1, n + 1, shade); } }, // bed crease
    jeep: { rows: [[9, 34], [9, 34], [9, 35], [9, 35], [9, 35], [9, 36], [9, 36], [8, 37]], glassFrom: 2, pillars: [21, 22], handles: [16, 17, 27, 28],
      extra(c, n) { // soft top, spare on the tailgate, fender flares
        fill(c, 9, 34, 0, 1, DARK);
        fill(c, 2, 7, n - 3, n + 4, '#282838'); fill(c, 4, 5, n, n + 1, CHROME);
      } },
    rv: { rows: [[4, 40], [3, 44], [3, 46], [3, 46], [3, 46], [3, 46], [3, 44], [3, 44], [3, 45], [3, 46], [3, 47], [3, 48], [3, 48], [3, 49]], glassFrom: null, pillars: [], handles: [],
      extra(c, n, body, shade) {
        fill(c, 4, 45, 1, 5, CREAM); fill(c, 4, 43, 6, 9, CREAM); fill(c, 4, 36, 10, 13, CREAM); // white coach, painted cab and stripe
        fill(c, 4, 36, 10, 11, body); fill(c, 4, 36, 12, 12, shade);
        fill(c, 8, 15, 4, 8, GLASS); fill(c, 8, 15, 4, 4, SHINE); fill(c, 19, 24, 4, 8, GLASS); fill(c, 19, 24, 4, 4, SHINE);
        fill(c, 28, 33, 3, 13, shade); fill(c, 29, 32, 4, 7, GLASS); fill(c, 32, 32, 9, 9, PAL.K); // door
        fill(c, 38, 43, 8, 11, GLASS); fill(c, 38, 43, 8, 8, SHINE); // cab glass
        fill(c, 12, 18, 0, 0, CHROME); // roof vent
      } },
  };
  // ---- family cars: particular models, drawn on the same 52-wide footprint as the generic styles.
  // A cabin may also give its own lower body rows (`body`), skip the stock lamps (`lamps: false`),
  // and add detail over the finished car, wheels included (`after`).
  const SQUARE_BODY = [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 50]];
  const BLACK = '#282838', TAIL = '#f84848';
  const TYRE = new Set(['#c8d0d8', STEEL, '#282838', PAL.K]);
  // A strip of trim along the body that stops at the wheels and arches.
  const trim = (c, x0, x1, y, col) => { for (let i = x0; i <= x1; i++) if (c[y]?.[i] && !TYRE.has(c[y][i])) c[y][i] = col; };
  const cladding = (c, n, from = 1, to = 50) => { trim(c, from, to, n + 8, '#3c4250'); trim(c, from, to, n + 9, '#3c4250'); }; // unpainted lower trim
  Object.assign(CABINS, {
    // 2013 Toyota RAV4: short nose, rising belt line, raked tailgate with a spoiler, black lower cladding.
    rav4: { wheels: ['#8890a0', '#3c4250'], rows: [[12, 34], [10, 36], [9, 37], [8, 39], [7, 40], [6, 41], [6, 42], [5, 44]], glassFrom: 2, pillars: [19, 20, 30, 31], handles: [16, 17, 27, 28],
      extra(c, n, body, shade) {
        fill(c, 9, 12, 0, 0, body); fill(c, 9, 10, 1, 1, shade); // tailgate spoiler
        fill(c, 15, 32, n - 9, n - 9, CHROME); // roof rails
        fill(c, 9, 12, 2, 4, body); fill(c, 8, 10, 5, 6, body); // thick rear pillar: the back glass is small
        fill(c, 4, 46, n + 4, n + 4, shade); // door crease
      },
      after(c, n) { cladding(c, n); fill(c, 48, 50, n + 2, n + 2, LAMP); fill(c, 1, 3, n + 1, n + 1, TAIL); fill(c, 49, 51, n + 6, n + 6, BLACK); } },
    // 2019 Infiniti QX60: long three-row body, flowing roof, chrome window surround and the kinked rear pillar.
    qx60: { rows: [[10, 35], [8, 37], [6, 39], [5, 40], [4, 42], [4, 43], [3, 45], [3, 46]], glassFrom: 2, pillars: [16, 17, 28, 29], handles: [20, 21, 32, 33],
      extra(c, n, body, shade) {
        fill(c, 6, 8, 2, 3, body); fill(c, 5, 9, 4, 4, body); fill(c, 5, 7, 5, 6, body); // crescent pillar eats into the rear glass
        fill(c, 6, 42, n - 1, n - 1, CHROME); // bright strip under the windows
        fill(c, 12, 34, n - 9, n - 9, CHROME); // roof rails
        fill(c, 3, 47, n + 5, n + 5, shade);
      },
      after(c, n) { trim(c, 6, 46, n + 8, CHROME); fill(c, 47, 50, n + 2, n + 2, SHINE); fill(c, 1, 4, n + 2, n + 2, TAIL); fill(c, 50, 51, n + 4, n + 6, CHROME); } },
    // 2011 Buick Enclave: big and rounded, chrome waterfall grille, portholes on the hood, bright rocker strip.
    enclave: { wheels: ['#f0f4f8', '#c0c8d4'], rows: [[13, 33], [10, 36], [8, 38], [6, 40], [5, 41], [4, 43], [4, 45], [3, 47]], glassFrom: 2, pillars: [17, 18, 29, 30], handles: [21, 22, 33, 34],
      body: [[2, 51], [1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [3, 49]],
      extra(c, n, body) {
        fill(c, 6, 8, 3, 4, body); fill(c, 5, 7, 5, 6, body); // rounded rear quarter
        fill(c, 14, 32, n - 9, n - 9, CHROME);
        fill(c, 10, 12, 0, 0, body); // tailgate spoiler
        fill(c, 8, 42, n - 1, n - 1, CHROME); // bright window surround
        fill(c, 44, 44, n, n, CHROME); fill(c, 46, 46, n, n, CHROME); fill(c, 48, 48, n, n, CHROME); // ventiports
      },
      after(c, n) { for (const i of [21, 22, 33, 34]) c[n + 1][i] = CHROME; trim(c, 7, 45, n + 8, CHROME); fill(c, 50, 51, n + 2, n + 6, CHROME); fill(c, 51, 51, n + 3, n + 3, DARK); fill(c, 51, 51, n + 5, n + 5, DARK); fill(c, 47, 49, n + 1, n + 1, LAMP); fill(c, 1, 2, n + 1, n + 3, TAIL); } },
    // 1968 Mustang GT fastback: long hood with a scoop, roof that runs straight down to the tail, louvres behind the door glass,
    // bright rocker moulding, chrome bumpers, red styled-steel wheels with trim rings.
    mustang68: { rows: [null, null, null, [17, 29], [12, 31], [8, 33], [4, 35], [1, 37]], glassFrom: null, pillars: [], handles: [22, 23], lamps: false, wheels: ['#d83838', '#e0e4ec'],
      body: [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [2, 50], [3, 49]],
      extra(c, n, body, shade) {
        fill(c, 21, 28, 4, 4, SHINE); fill(c, 20, 30, 5, 5, GLASS); fill(c, 20, 32, 6, 6, GLASS); // door glass and windscreen
        fill(c, 27, 27, 4, 6, body); // vent window post
        for (const i of [13, 15, 17]) fill(c, i, i, 5, 6, shade); // louvres on the sail panel
        fill(c, 40, 44, n - 1, n - 1, shade); // hood scoop
        fill(c, 3, 48, n + 3, n + 3, shade); // body line
        c[n + 4][44] = CHROME; c[n + 4][45] = CHROME; // GT badge on the fender
      },
      after(c, n) {
        trim(c, 17, 34, n + 8, CHROME); // rocker moulding
        fill(c, 49, 51, n + 5, n + 6, CHROME); fill(c, 0, 2, n + 5, n + 6, CHROME); // bumpers
        fill(c, 50, 51, n + 1, n + 2, LAMP); fill(c, 51, 51, n + 3, n + 3, BLACK); // headlight and grille
        fill(c, 0, 0, n + 1, n + 3, TAIL); fill(c, 1, 1, n + 2, n + 2, CHROME); // three-bar tail lights
        for (const cx of [11, 40]) { c[n + 9][cx] = CHROME; c[n + 5][cx - 2] = c[n + 5][cx + 2] = CREAM; } // hub cap, white lettering on the tyre
      } },
    // 2006 Silverado 2500HD crew cab: four doors, short bed, tall square hood, chrome front bumper, black tow mirrors,
    // sitting a little high on black wheels and all-terrain tyres.
    silverado: { rows: [[19, 37], [18, 38], [18, 39], [18, 39], [18, 40], [18, 40], [18, 41], [1, 46]], glassFrom: 2, pillars: [28, 29], handles: [24, 25, 34, 35], lamps: false,
      body: SQUARE_BODY, lift: 1, wheels: ['#a8b0c0', '#3c4250'],
      extra(c, n, body, shade) {
        fill(c, 42, 51, n - 1, n - 1, body); fill(c, 43, 51, n - 2, n - 2, body); fill(c, 46, 51, n - 2, n - 2, shade); // raised diesel hood
        fill(c, 1, 16, n + 1, n + 1, shade); fill(c, 17, 17, n - 1, n + 6, shade); // bed rail and cab gap
        fill(c, 30, 40, n, n + 5, '#b8a888'); fill(c, 30, 40, n + 6, n + 7, '#948468'); // the tan front door
        fill(c, 42, 44, n - 4, n - 2, BLACK); // tow mirror
      },
      after(c, n, body, shade, cy) {
        fill(c, 49, 51, n + 6, n + 8, CHROME); fill(c, 0, 2, n + 6, n + 8, STEEL); // chrome front bumper, plain rear
        fill(c, 50, 51, n + 1, n + 4, BLACK); fill(c, 50, 51, n + 3, n + 3, CHROME); c[n + 3][51] = '#e0b030'; // black grille, bright bar, gold bow tie
        fill(c, 48, 49, n + 1, n + 3, SHINE); fill(c, 0, 0, n + 1, n + 4, TAIL);
        fill(c, 4, 5, n + 9, n + 9, CHROME); // exhaust
        for (const cx of [11, 40]) for (const [dx, dy] of [[0, -6], [6, 0], [-6, 0], [4, -4], [-4, -4]]) if (c[cy + dy]?.[cx + dx] !== undefined) c[cy + dy][cx + dx] = '#282838'; // all-terrain tread
      } },
    // 2005 Ram 2500 regular cab, long bed: one door, eight feet of bed, tall hood and the big crosshair grille.
    ram: { rows: [[28, 40], [27, 41], [27, 42], [27, 42], [27, 43], [27, 43], [27, 44], [1, 47]], glassFrom: 2, pillars: [], handles: [35, 36], lamps: false,
      body: SQUARE_BODY,
      extra(c, n, body, shade) {
        fill(c, 45, 51, n - 1, n - 1, body); fill(c, 46, 51, n - 2, n - 2, body); fill(c, 48, 51, n - 2, n - 2, shade); // tall hood
        fill(c, 1, 25, n + 1, n + 1, shade); fill(c, 26, 26, n - 1, n + 6, shade); // bed rail and cab gap
        fill(c, 3, 47, n + 5, n + 5, shade); // body line
        fill(c, 45, 46, n - 3, n - 2, BLACK); // mirror
      },
      after(c, n) {
        fill(c, 49, 51, n + 6, n + 8, CHROME); fill(c, 0, 2, n + 6, n + 8, CHROME); // bumpers
        fill(c, 50, 51, n, n + 5, CHROME); fill(c, 51, 51, n + 1, n + 1, BLACK); fill(c, 51, 51, n + 4, n + 4, BLACK); // crosshair grille
        fill(c, 48, 49, n + 1, n + 3, LAMP); fill(c, 0, 0, n + 1, n + 4, TAIL);
        fill(c, 4, 5, n + 9, n + 9, CHROME); // exhaust
      } },
    // 1984 K5 Blazer with a 1973 windscreen, top off: roll cage, red seats, soft top folded at the back,
    // lifted on big mud tyres with bright wheels.
    k5: { rows: [null, null, null, null, null, null, null, [3, 41]], glassFrom: null, pillars: [], handles: [29, 30], lamps: false,
      body: SQUARE_BODY, lift: 2, big: 1, wheels: ['#f0f4f8', '#c0c8d4'],
      extra(c, n, body, shade) {
        const RED = '#b83030', CAGE = '#383848';
        fill(c, 37, 38, 1, n - 2, CAGE); fill(c, 34, 36, 2, n - 2, GLASS); fill(c, 34, 36, 2, 2, SHINE); // upright windscreen, seen edge on
        fill(c, 12, 36, 1, 1, CAGE); // cage: top rail,
        fill(c, 24, 24, 1, n - 2, CAGE); fill(c, 12, 12, 1, n - 2, CAGE); // hoops,
        for (let k = 0; k < 5; k++) c[2 + k][11 - k] = CAGE; // and a brace down to the bed
        fill(c, 26, 31, 3, n - 2, RED); fill(c, 27, 31, 2, 2, RED); // front seat and headrest
        fill(c, 14, 20, 4, n - 2, RED); // rear bench
        fill(c, 3, 8, n - 3, n - 2, '#404858'); // folded soft top
        fill(c, 33, 33, n - 3, n - 2, BLACK); // steering wheel
        fill(c, 3, 48, n + 5, n + 5, shade); // body line
      },
      after(c, n, body, shade, cy) {
        fill(c, 49, 51, n + 6, n + 8, BLACK); fill(c, 0, 2, n + 6, n + 8, BLACK); // black bumpers
        fill(c, 51, 51, n + 1, n + 4, CHROME); fill(c, 49, 50, n + 1, n + 2, LAMP); fill(c, 49, 50, n + 3, n + 4, CREAM); // grille, stacked square lamps
        fill(c, 0, 0, n + 1, n + 4, TAIL);
        for (const cx of [11, 40]) for (const [dx, dy] of [[0, -7], [7, 0], [-7, 0], [5, -5], [-5, -5]]) if (c[cy + dy]?.[cx + dx] !== undefined) c[cy + dy][cx + dx] = '#282838'; // mud lugs
      } },
    // 2016 Hyundai Sonata: low coupe-like roof, short deck, chrome line from the headlight along the windows.
    sonata: { rows: [null, null, [19, 31], [16, 34], [13, 36], [11, 38], [9, 40], [7, 43]], glassFrom: 3, pillars: [25, 26], handles: [22, 23, 31, 32],
      extra(c, n, body, shade) {
        fill(c, 10, 47, n - 1, n - 1, CHROME); // the bright belt line
        fill(c, 4, 47, n + 4, n + 4, shade);
      },
      after(c, n) { fill(c, 47, 50, n + 1, n + 1, SHINE); fill(c, 1, 4, n + 1, n + 1, TAIL); fill(c, 50, 51, n + 4, n + 6, DARK); trim(c, 9, 43, n + 8, CHROME); } },
    // Subaru WRX STI sedan: hood scoop, tall rear wing, white six-spoke wheels with bright calipers behind them, black lip and skirts.
    wrx: { rows: [null, null, [18, 32], [16, 34], [15, 35], [14, 37], [13, 39], [12, 41]], glassFrom: 3, pillars: [25, 26], handles: [22, 23, 30, 31], lamps: false,
      wheels: ['#585c68', '#f4f4ec'],
      extra(c, n, body, shade) {
        // Edges are drawn as outline, so each part is three cells thick to keep its colour.
        fill(c, 0, 10, n - 7, n - 5, body); // wing blade
        fill(c, 3, 5, n - 4, n - 1, body); fill(c, 4, 4, n - 5, n, body); // its upright, joined to blade and trunk
        fill(c, 42, 47, n - 2, n - 1, body); fill(c, 43, 45, n - 1, n - 1, shade); fill(c, 46, 46, n - 1, n - 1, BLACK); // hood scoop, open to the front
        fill(c, 4, 47, n + 4, n + 4, shade); // body line
        c[n + 3][44] = '#e84860'; c[n + 3][45] = '#e84860'; // STI badge on the fender
      },
      after(c, n) {
        fill(c, 47, 50, n + 1, n + 2, SHINE); c[n + 2][50] = LAMP; fill(c, 1, 3, n + 1, n + 2, TAIL); // swept headlights, tail lights
        fill(c, 50, 51, n + 4, n + 6, BLACK); fill(c, 48, 51, n + 8, n + 9, BLACK); // grille and front lip
        trim(c, 17, 34, n + 9, BLACK); // side skirts
        fill(c, 1, 3, n + 8, n + 9, BLACK); // rear diffuser
        for (const cx of [11, 40]) {
          for (const [dx, dy] of [[0, -2], [2, -1], [2, 1], [0, 2], [-2, 1], [-2, -1]]) c[n + 9 + dy][cx + dx] = '#f4f4ec'; // six spokes
          for (const [dx, dy] of [[1, -2], [2, 0], [1, 2], [-1, 2], [-2, 0], [-1, -2]]) c[n + 9 + dy][cx + dx] = '#383c48'; // the gaps between them
          c[n + 9 - 2][cx + 1] = '#c8e020'; // caliper showing through
        }
      } },

    // ---- famous cars. Real models, drawn plain: no liveries, logos or numbers.
    // 1967 Chevrolet Impala four-door hardtop: long, low and flat, chrome at both ends and along the sill, dog-dish hubcaps.
    impala67: { rows: [null, null, null, [15, 31], [14, 33], [13, 34], [12, 35], [11, 36]], glassFrom: 4, pillars: [24], handles: [20, 21, 28, 29], lamps: false, wheels: ['#e0e4ec', '#3c4250'],
      body: [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [3, 49]],
      extra(c, n, body, shade) { fill(c, 3, 48, n + 4, n + 4, shade); fill(c, 13, 35, n - 1, n - 1, CHROME); },
      after(c, n) {
        fill(c, 47, 50, n + 2, n + 3, SHINE); fill(c, 1, 3, n + 2, n + 2, TAIL); c[n + 3][1] = c[n + 3][3] = TAIL; // quad lamps, triple tails
        fill(c, 49, 51, n + 5, n + 7, CHROME); fill(c, 0, 2, n + 5, n + 7, CHROME); trim(c, 3, 48, n + 8, CHROME); // bumpers and rocker trim
      } },
    // DeLorean DMC-12: a brushed wedge with a black belt line, louvres over the engine and a gullwing seam.
    delorean: { rows: [null, null, null, null, [19, 30], [16, 33], [13, 36], [9, 39]], glassFrom: 5, pillars: [26], handles: [23, 24], lamps: false, wheels: ['#808898', '#c8d0d8'],
      body: [[2, 47], [1, 50], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [3, 49]],
      extra(c, n, body, shade) {
        for (const i of [10, 12, 14]) { c[n - 1][i] = DARK; c[n - 2][i + 4] = DARK; } // engine louvres
        fill(c, 1, 50, n + 5, n + 5, BLACK); fill(c, 27, 27, n + 1, n + 4, shade); fill(c, 19, 27, n, n, shade); // belt line, door seams
      },
      after(c, n) { fill(c, 48, 50, n + 2, n + 3, SHINE); fill(c, 1, 2, n + 2, n + 3, TAIL); c[n + 3][3] = LAMP; fill(c, 48, 51, n + 7, n + 8, BLACK); fill(c, 0, 2, n + 7, n + 8, BLACK); } },
    // 1977 Pontiac Trans Am: shaker scoop, T-top bar, ducktail spoiler, gold pinstripe and gold snowflake wheels.
    transam: { rows: [null, null, null, [18, 29], [16, 31], [14, 33], [13, 34], [12, 35]], glassFrom: 4, pillars: [23, 24], handles: [26, 27], lamps: false, wheels: ['#e0b030', '#a07818'],
      body: [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [3, 49]],
      extra(c, n, body, shade) {
        fill(c, 0, 5, n - 3, n - 1, body); // ducktail
        fill(c, 40, 43, n - 2, n - 1, body); // shaker
        fill(c, 3, 48, n + 4, n + 4, '#e0b030'); fill(c, 45, 47, n + 1, n + 1, '#e0b030'); // pinstripe, and a hint of the bird
      },
      after(c, n) { fill(c, 48, 50, n + 2, n + 2, SHINE); fill(c, 1, 4, n + 2, n + 2, TAIL); fill(c, 48, 51, n + 7, n + 9, BLACK); fill(c, 50, 51, n + 4, n + 5, DARK); } },
    // Classic Volkswagen Beetle: one curve from bumper to bumper, running boards, chrome hubcaps and blade bumpers.
    beetle: { rows: [[20, 30], [17, 33], [15, 35], [13, 37], [12, 38], [11, 39], [10, 40], [9, 41]], glassFrom: 2, pillars: [25, 26], handles: [28, 29], lamps: false, wheels: ['#e0e4ec', '#f0f0e8'],
      body: [[5, 46], [3, 48], [2, 50], [1, 50], [1, 50], [1, 50], [2, 49], [2, 49], [4, 47], [6, 45]],
      extra(c, n, body, shade) {
        for (let j = 2; j <= 6; j++) trim(c, 9, 17, j, body); // the back is all roof
        fill(c, 5, 45, n + 4, n + 4, shade);
      },
      after(c, n) {
        fill(c, 46, 48, n + 1, n + 2, SHINE); c[n + 2][3] = c[n + 3][3] = TAIL;
        trim(c, 17, 34, n + 8, CHROME); fill(c, 48, 51, n + 6, n + 7, CHROME); fill(c, 0, 3, n + 6, n + 7, CHROME);
      } },
    // Aston Martin DB5: fastback grand tourer, covered lamps, side strake, wire wheels, slim chrome bumpers.
    db5: { rows: [null, null, null, [19, 29], [15, 31], [12, 33], [9, 35], [7, 36]], glassFrom: 4, pillars: [24], handles: [26, 27], lamps: false, wheels: ['#f0f4f8', '#c0c8d4'],
      body: [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [2, 50], [3, 49]],
      extra(c, n, body, shade) { fill(c, 4, 47, n + 4, n + 4, shade); fill(c, 41, 42, n + 2, n + 3, DARK); },
      after(c, n) {
        fill(c, 47, 50, n + 1, n + 2, SHINE); fill(c, 1, 2, n + 1, n + 3, TAIL);
        fill(c, 49, 51, n + 5, n + 6, CHROME); fill(c, 0, 2, n + 5, n + 6, CHROME); trim(c, 9, 43, n + 8, CHROME);
        for (const cx of [11, 40]) for (const [dx, dy] of [[0, -2], [2, 0], [0, 2], [-2, 0]]) c[n + 9 + dy][cx + dx] = '#8890a0'; // wire spokes
      } },
    // 1959 Cadillac ambulance: a long tall wagon with tail fins, a red flash and a beacon on the roof.
    caddy59: { rows: [null, null, [9, 37], [8, 38], [7, 39], [7, 40], [6, 41], [5, 42]], glassFrom: 4, pillars: [15, 16, 25, 26, 33, 34], handles: [29, 30, 37, 38], lamps: false, wheels: ['#e0e4ec', '#f0f0e8'],
      body: [[1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [1, 50], [3, 49]],
      extra(c, n, body, shade) {
        fill(c, 0, 5, n - 4, n - 1, body); fill(c, 1, 4, n - 3, n - 1, '#d83838'); // fins
        fill(c, 27, 33, 0, 1, '#d83838'); fill(c, 28, 32, 1, 1, '#f86868'); // roof beacon
        fill(c, 3, 48, n + 5, n + 6, '#d83838'); // red flash down the side
      },
      after(c, n) {
        fill(c, 47, 50, n + 2, n + 3, SHINE); c[n - 2][1] = c[n - 2][2] = TAIL;
        fill(c, 49, 51, n + 5, n + 7, CHROME); fill(c, 0, 2, n + 6, n + 7, CHROME); trim(c, 3, 48, n + 8, CHROME);
      } },

    // Soft top down: just a windscreen, two headrests and the folded roof behind them.
    convertible: { rows: [null, null, null, null, null, [31, 35], [30, 37], [8, 41]], glassFrom: 5, pillars: [], handles: [24, 25],
      extra(c, n, body, shade) {
        fill(c, 9, 17, n - 2, n - 1, DARK); // folded top
        fill(c, 20, 22, n - 3, n - 1, '#806040'); fill(c, 26, 28, n - 3, n - 1, '#806040'); // headrests
        fill(c, 6, 46, n + 5, n + 5, shade);
      } },
  });

  function car(ctx, x, y, color, style) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cabin = CABINS[style] || CABINS.suv;
    const n = cabin.rows.length;
    const rows = [...cabin.rows, ...(cabin.body || BODY_ROWS)];
    const lift = cabin.lift || 0, big = cabin.big || 0; // ride height, and extra tyre radius
    const W = 52, H = n + 15 + lift + big;
    const cells = blank(W, H);
    rows.forEach((row, j) => {
      if (!row) return;
      for (let i = row[0]; i <= row[1]; i++) cells[j][i] = j >= n + 6 ? shade : body;
    });
    if (cabin.glassFrom != null) {
      for (let j = cabin.glassFrom; j <= n - 2; j++) {
        const [l, r] = rows[j];
        for (let i = l + 2; i <= r - 2; i++) if (!cabin.pillars.includes(i)) cells[j][i] = j === cabin.glassFrom ? SHINE : GLASS;
      }
    }
    if (cabin.extra) cabin.extra(cells, n, body, shade);
    // lights, door handles
    if (cabin.lamps !== false) {
      cells[n + 2][50] = cells[n + 3][50] = cells[n + 2][49] = LAMP;
      cells[n + 2][1] = cells[n + 3][1] = cells[n + 2][2] = '#f84848';
    }
    for (const i of cabin.handles) cells[n + 1][i] = PAL.K;
    // wheels and arches
    const cy = n + 9 + lift;
    const [hub, rim] = cabin.wheels || ['#c8d0d8', STEEL];
    const tyre = (5 + big) * (5 + big) + 5 + big, reach = 6 + big; // radius squared, roughly
    if (lift) fill(cells, 8, 44, n + 10, n + 9 + lift, '#3c4250'); // the frame shows under a lifted body
    for (const cx of [11, 40]) {
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const d = dx * dx + dy * dy, j = cy + dy, i = cx + dx;
        if (j < 0 || j >= H || i < 0 || i >= W) continue;
        if (d <= tyre) cells[j][i] = d <= 5 ? hub : d <= 12 + 4 * big ? rim : '#282838';
        else if (d <= tyre + 14 && j <= cy && j <= n + 9) cells[j][i] = cells[j][i] && PAL.K;
      }
    }
    if (cabin.after) cabin.after(cells, n, body, shade, cy);
    paint(ctx, cells, x, y - (n - 8) - lift - big, n + 10);
  }

  function moto(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 6, 26, 17, 18, CHROME); // exhaust
    fill(cells, 17, 32, 9, 16, STEEL); // engine
    fill(cells, 20, 29, 11, 14, '#404858');
    fill(cells, 4, 13, 7, 8, body); // rear fender
    fill(cells, 3, 4, 8, 9, '#f84848'); // tail light
    fill(cells, 10, 22, 5, 7, DARK); // seat
    fill(cells, 22, 33, 4, 8, body); // tank
    fill(cells, 22, 33, 8, 8, shade);
    for (let i = 0; i <= 12; i++) fill(cells, 35 + Math.floor(i / 2), 36 + Math.floor(i / 2), 3 + i, 3 + i, CHROME); // fork
    fill(cells, 31, 37, 1, 2, '#404858'); // bars
    fill(cells, 37, 40, 4, 7, LAMP); // headlight
    fill(cells, 37, 46, 8, 9, body); // front fender
    wheel(cells, 9, 16, 6);
    wheel(cells, 42, 16, 6);
    paint(ctx, cells, x, y);
  }


  function sportbike(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 6, 20, 15, 16, CHROME); // exhaust
    fill(cells, 18, 30, 10, 16, STEEL); // engine
    fill(cells, 4, 13, 5, 7, body); fill(cells, 4, 8, 4, 4, body); // raised tail
    fill(cells, 2, 3, 5, 6, '#f84848');
    fill(cells, 13, 21, 5, 8, DARK); // seat
    fill(cells, 20, 31, 5, 9, body); fill(cells, 20, 31, 9, 9, shade); // tank
    fill(cells, 28, 41, 7, 15, body); fill(cells, 30, 38, 13, 15, shade); // fairing
    fill(cells, 33, 39, 3, 6, GLASS); fill(cells, 33, 39, 3, 3, SHINE); // screen
    fill(cells, 40, 43, 8, 10, LAMP);
    fill(cells, 30, 34, 4, 5, '#404858'); // clip-ons
    fill(cells, 38, 47, 11, 12, body); // front fender
    wheel(cells, 9, 16, 6);
    wheel(cells, 42, 16, 6);
    paint(ctx, cells, x, y);
  }
  function scooter(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 8, 22, 8, 15, body); fill(cells, 8, 22, 14, 15, shade); // rear body
    fill(cells, 9, 21, 6, 7, DARK); // seat
    fill(cells, 6, 8, 9, 10, '#f84848');
    fill(cells, 22, 34, 14, 16, body); fill(cells, 22, 34, 16, 16, shade); // floorboard
    fill(cells, 33, 37, 5, 15, body); fill(cells, 37, 38, 8, 14, shade); // leg shield
    fill(cells, 34, 35, 1, 5, '#404858'); fill(cells, 30, 38, 0, 1, '#404858'); // bars
    fill(cells, 38, 40, 5, 7, LAMP);
    fill(cells, 37, 45, 12, 13, body); // front fender
    wheel(cells, 13, 18, 4);
    wheel(cells, 41, 18, 4);
    paint(ctx, cells, x, y);
  }
  // A travel trailer: white box with a stripe in the chosen paint, one axle, the hitch out front.
  function trailer(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 3, 40, 1, 15, CREAM); fill(cells, 4, 39, 0, 0, CREAM); fill(cells, 41, 42, 4, 15, CREAM);
    fill(cells, 3, 42, 9, 10, body); fill(cells, 3, 42, 11, 11, shade); // stripe
    fill(cells, 7, 15, 3, 7, GLASS); fill(cells, 7, 15, 3, 3, SHINE);
    fill(cells, 33, 38, 4, 7, GLASS); fill(cells, 33, 38, 4, 4, SHINE);
    fill(cells, 21, 27, 3, 15, '#c8d0d8'); fill(cells, 22, 26, 4, 7, GLASS); cells[10][26] = PAL.K; // door
    fill(cells, 2, 2, 5, 7, '#f84848');
    fill(cells, 43, 50, 14, 15, STEEL); fill(cells, 49, 50, 12, 13, STEEL); // tongue and coupler
    fill(cells, 44, 45, 16, 21, STEEL); // jack
    fill(cells, 12, 20, 0, 0, CHROME); // roof vent
    wheel(cells, 22, 17, 5);
    paint(ctx, cells, x, y);
  }
  // A centre-console fishing boat with a T-top and a rod in the holder.
  function fishing(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 44, 51, 10, 10, body); // bow rise
    for (let j = 11; j <= 19; j++) fill(cells, 4, 51 - (j - 11) * 2, j, j, j <= 12 ? CREAM : j >= 17 ? shade : body);
    fill(cells, 20, 31, 2, 2, CREAM); fill(cells, 19, 32, 1, 1, CREAM); // T-top
    fill(cells, 21, 21, 3, 10, STEEL); fill(cells, 30, 30, 3, 10, STEEL);
    fill(cells, 23, 28, 6, 10, CREAM); fill(cells, 24, 27, 4, 5, GLASS); // console
    fill(cells, 13, 17, 8, 10, CREAM); // seat
    fill(cells, 36, 36, 2, 10, '#704028'); fill(cells, 37, 40, 2, 2, '#704028'); // rod
    outboard(cells, 0, 5);
    paint(ctx, cells, x, y);
  }
  function snowmobile(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 4, 30, 15, 19, '#282838'); fill(cells, 6, 28, 16, 18, STEEL); fill(cells, 3, 4, 16, 18, '#282838'); // track
    for (let i = 7; i <= 27; i += 4) fill(cells, i, i, 19, 19, STEEL);
    fill(cells, 6, 26, 9, 11, DARK); fill(cells, 4, 7, 7, 9, DARK); // seat and backrest
    fill(cells, 6, 40, 12, 14, body); fill(cells, 6, 40, 14, 14, shade); // tunnel
    fill(cells, 27, 42, 7, 12, body); fill(cells, 40, 46, 10, 13, body); // cowl
    fill(cells, 30, 35, 3, 7, GLASS); fill(cells, 30, 35, 3, 3, SHINE); // screen
    fill(cells, 27, 30, 5, 6, '#404858'); // bars
    fill(cells, 44, 46, 9, 10, LAMP);
    fill(cells, 41, 42, 14, 18, STEEL); // ski leg
    fill(cells, 34, 50, 19, 20, body); fill(cells, 50, 51, 17, 19, body); // ski
    paint(ctx, cells, x, y);
  }

  // ---- boats: 52 px wide, waterline around row 18.
  function runabout(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 44, 51, 10, 10, body); // bow rise
    for (let j = 11; j <= 19; j++) fill(cells, 4, 51 - (j - 11) * 2, j, j, j <= 12 ? CREAM : j >= 17 ? shade : body);
    fill(cells, 22, 30, 7, 10, shade); // console
    fill(cells, 31, 33, 4, 10, GLASS); // windshield
    fill(cells, 31, 33, 4, 4, SHINE);
    fill(cells, 13, 19, 8, 10, CREAM); // seat
    fill(cells, 13, 14, 5, 7, CREAM);
    outboard(cells, 0, 5);
    fill(cells, 40, 41, 13, 14, CREAM); // bow number
    fill(cells, 43, 43, 13, 14, CREAM);
    paint(ctx, cells, x, y);
  }
  // The family bowrider: white hull with a band in the chosen paint, open bow with a rail, wraparound screen, sterndrive.
  function bowrider(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.burgundy;
    const cells = blank(52, 23);
    fill(cells, 45, 51, 10, 10, CREAM); // bow rise
    for (let j = 11; j <= 19; j++) fill(cells, 3, 51 - (j - 11) * 2, j, j, j === 13 ? body : j === 14 ? shade : j >= 18 ? '#b0b8c0' : CREAM);
    fill(cells, 20, 28, 8, 10, CREAM); // console and helm seat
    fill(cells, 29, 31, 5, 10, GLASS); fill(cells, 29, 31, 5, 5, SHINE); fill(cells, 32, 32, 7, 10, GLASS); // wraparound screen
    fill(cells, 8, 15, 8, 10, body); fill(cells, 8, 9, 6, 7, body); // stern bench in the stripe colour
    fill(cells, 36, 42, 9, 10, body); // bow cushions
    fill(cells, 36, 49, 8, 8, CHROME); cells[9][49] = CHROME; cells[9][36] = CHROME; // bow rail
    fill(cells, 0, 2, 12, 12, CREAM); // swim platform
    fill(cells, 1, 2, 15, 19, STEEL); fill(cells, 0, 3, 19, 20, STEEL); // sterndrive
    paint(ctx, cells, x, y);
  }
  function outboard(cells, x, top) {
    fill(cells, x, x + 5, top, top + 7, '#505868');
    fill(cells, x, x + 5, top + 2, top + 2, '#d83838');
    fill(cells, x + 2, x + 3, top + 8, top + 16, STEEL);
    fill(cells, x, x + 5, top + 15, top + 16, STEEL);
  }
  function pontoon(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 12, 36, 0, 1, body); fill(cells, 12, 36, 1, 1, shade); // bimini top
    fill(cells, 14, 14, 2, 7, STEEL); fill(cells, 34, 34, 2, 7, STEEL);
    fill(cells, 36, 40, 4, 7, '#505868'); fill(cells, 37, 38, 3, 3, DARK); // helm
    fill(cells, 6, 47, 8, 12, body); fill(cells, 6, 47, 8, 8, CREAM); fill(cells, 6, 47, 12, 12, shade); // fence
    fill(cells, 24, 27, 9, 12, CREAM); // gate
    fill(cells, 5, 48, 13, 14, '#e0c088'); // deck
    fill(cells, 6, 47, 15, 18, '#c8d0d8'); fill(cells, 48, 49, 16, 17, '#c8d0d8'); fill(cells, 6, 49, 18, 18, '#808898'); // tubes
    outboard(cells, 0, 6);
    paint(ctx, cells, x, y);
  }
  function sailboat(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 31), o = 8; // the mast needs the extra height
    fill(cells, 26, 26, 0, o + 11, '#704028'); // mast
    for (let j = 2; j <= o + 8; j++) fill(cells, 25 - Math.floor((j - 1) * 0.95), 25, j, j, CREAM); // mainsail
    for (let j = 5; j <= o + 8; j++) fill(cells, 27, 27 + Math.floor((j - 4) * 1.4), j, j, j % 4 === 0 ? shade : body); // jib
    fill(cells, 9, 26, o + 9, o + 9, '#704028'); // boom
    fill(cells, 17, 31, o + 10, o + 11, CREAM); fill(cells, 20, 23, o + 10, o + 10, GLASS); fill(cells, 26, 29, o + 10, o + 10, GLASS); // cabin
    fill(cells, 46, 51, o + 11, o + 11, body);
    for (let j = 12; j <= 19; j++) fill(cells, 5 + (j - 12), 51 - (j - 12) * 2, o + j, o + j, j === 12 ? CREAM : j >= 17 ? shade : body);
    fill(cells, 3, 5, o + 12, o + 17, '#704028'); // rudder
    paint(ctx, cells, x, y - o);
  }
  function jetski(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 29, 35, 7, 7, '#404858'); fill(cells, 31, 32, 8, 9, '#404858'); // bars
    fill(cells, 12, 27, 10, 12, DARK); fill(cells, 12, 14, 9, 9, DARK); // seat
    fill(cells, 28, 37, 10, 12, body); fill(cells, 36, 39, 11, 12, body); // cowl
    fill(cells, 8, 42, 13, 17, body); fill(cells, 43, 46, 14, 16, body); fill(cells, 47, 48, 15, 15, body);
    fill(cells, 8, 44, 14, 14, CREAM);
    fill(cells, 10, 42, 17, 18, shade); fill(cells, 12, 38, 19, 19, shade);
    paint(ctx, cells, x, y);
  }

  // ---- off-road: 52 x 23 px.
  function atv(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 2, 11, 4, 4, STEEL); fill(cells, 4, 4, 5, 6, STEEL); fill(cells, 9, 9, 5, 6, STEEL); // rear rack
    fill(cells, 40, 49, 5, 5, STEEL); fill(cells, 42, 42, 6, 6, STEEL); fill(cells, 47, 47, 6, 6, STEEL); // front rack
    fill(cells, 34, 35, 1, 5, '#404858'); fill(cells, 31, 37, 0, 1, '#404858'); // bars
    fill(cells, 13, 27, 5, 7, DARK); // seat
    fill(cells, 28, 34, 4, 7, body); // tank
    fill(cells, 14, 38, 8, 13, body);
    fill(cells, 14, 38, 12, 13, shade);
    fill(cells, 3, 18, 7, 9, body); // fenders
    fill(cells, 33, 48, 7, 9, body);
    fill(cells, 20, 31, 12, 15, STEEL); // engine
    fill(cells, 22, 30, 16, 16, DARK);
    fill(cells, 39, 40, 8, 9, LAMP);
    wheel(cells, 10, 16, 6, true);
    wheel(cells, 41, 16, 6, true);
    paint(ctx, cells, x, y);
  }
  function utv(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 15, 36, 0, 1, '#404858'); // roll cage
    fill(cells, 15, 16, 2, 8, '#404858'); fill(cells, 25, 26, 2, 8, '#404858');
    for (let i = 0; i <= 6; i++) fill(cells, 35 + Math.floor(i / 2), 36 + Math.floor(i / 2), 2 + i, 2 + i, '#404858');
    fill(cells, 18, 23, 4, 8, DARK); // seat
    fill(cells, 31, 32, 5, 8, '#404858'); fill(cells, 29, 32, 5, 5, '#404858'); // wheel
    fill(cells, 2, 14, 6, 8, shade); fill(cells, 2, 14, 6, 6, body); // bed
    fill(cells, 38, 48, 7, 8, body); // hood
    fill(cells, 2, 49, 9, 13, body); fill(cells, 2, 49, 12, 13, shade);
    fill(cells, 17, 34, 9, 9, PAL.K); // door sill
    fill(cells, 48, 49, 9, 10, LAMP);
    fill(cells, 49, 50, 12, 13, STEEL); // bumper
    wheel(cells, 10, 16, 6, true);
    wheel(cells, 41, 16, 6, true);
    paint(ctx, cells, x, y);
  }
  function dirtbike(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const cells = blank(52, 23);
    fill(cells, 7, 22, 9, 10, CHROME); // high pipe
    fill(cells, 18, 31, 9, 15, STEEL); fill(cells, 21, 28, 11, 14, '#404858'); // engine
    fill(cells, 2, 12, 4, 5, body); // rear fender, up in the air
    fill(cells, 10, 27, 5, 6, DARK); // long flat seat
    fill(cells, 12, 19, 7, 10, CREAM); fill(cells, 14, 16, 8, 9, PAL.K); // number plate
    fill(cells, 26, 33, 3, 8, body); fill(cells, 26, 33, 8, 8, shade); // tank and shrouds
    for (let i = 0; i <= 12; i++) fill(cells, 35 + Math.floor(i / 2), 36 + Math.floor(i / 2), 3 + i, 3 + i, CHROME); // fork
    fill(cells, 30, 36, 1, 2, '#404858'); // bars
    fill(cells, 36, 39, 3, 6, CREAM); // front plate
    fill(cells, 38, 48, 7, 8, body); // high front fender
    wheel(cells, 9, 16, 6, true);
    wheel(cells, 42, 16, 6, true);
    paint(ctx, cells, x, y);
  }

  // What you can pick for each vehicle type. The first one is the default.
  const STYLES = {
    car: [['suv', 'SUV / CROSSOVER'], ['sedan', 'SEDAN'], ['hatch', 'HATCHBACK'], ['coupe', 'COUPE / SPORTS'], ['wagon', 'WAGON'], ['van', 'MINIVAN'],
      ['truck', 'PICKUP'], ['jeep', '4X4'], ['rv', 'RV / CAMPER'], ['moto', 'MOTORCYCLE'],
      ['convertible', 'CONVERTIBLE'], ['sportbike', 'SPORT BIKE'], ['scooter', 'SCOOTER'], ['trailer', 'TRAVEL TRAILER'],
      ['rav4', "TOYOTA RAV4 ('13)"], ['qx60', 'INFINITI QX60'], ['enclave', 'BUICK ENCLAVE'], ['mustang68', "'68 MUSTANG FASTBACK"], ['silverado', 'SILVERADO HD CREW CAB'], ['sonata', 'HYUNDAI SONATA'], ['wrx', "SUBARU WRX STI ('19)"],
      ['ram', "RAM 2500 REG CAB ('05)"], ['k5', 'K5 BLAZER'],
      ['impala67', "'67 CHEVY IMPALA"], ['delorean', 'DELOREAN DMC-12'], ['transam', "'77 TRANS AM"], ['beetle', 'VW BEETLE (CLASSIC)'], ['db5', 'ASTON MARTIN DB5'], ['caddy59', "'59 CADILLAC AMBULANCE"]],
    boat: [['runabout', 'RUNABOUT'], ['pontoon', 'PONTOON'], ['sail', 'SAILBOAT'], ['jetski', 'JET SKI'], ['fishing', 'FISHING BOAT'], ['bowrider', 'BOWRIDER (WHITE, STRIPED)']],
    offroad: [['atv', 'ATV / QUAD'], ['utv', 'UTV / SIDE-BY-SIDE'], ['dirtbike', 'DIRT BIKE'], ['snowmobile', 'SNOWMOBILE']],
  };
  const DRAW = { moto, sportbike, scooter, trailer, fishing, snowmobile, runabout, bowrider, pontoon, sail: sailboat, jetski, atv, utv, dirtbike };
  /** Draws a vehicle with its 52 x 23 base box at x, y. Tall ones (RV, sailboat) rise above it. */
  function vehicle(ctx, x, y, { type = 'car', style, color } = {}) {
    const list = STYLES[type] || STYLES.car;
    const id = list.some(([k]) => k === style) ? style : list[0][0];
    (DRAW[id] || car)(ctx, x, y, color, id);
  }
  /** A small portrait of one vehicle, for lists and the style picker. Canvas should be 56 x 34. */
  function thumb(canvas, v) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = v.type === 'boat' ? '#3878c8' : v.type === 'offroad' ? '#c89858' : '#8890a0';
    ctx.fillRect(0, v.type === 'boat' ? 28 : 31, canvas.width, canvas.height);
    vehicle(ctx, 2, 10, v);
    if (v.type === 'boat') { ctx.fillStyle = '#3878c8'; ctx.fillRect(0, 30, canvas.width, 4); }
  }

  // ---- sky: follows the clock on the wall, so the scene matches the time you open it.
  const SKY = {
    day: { sky: '#a8dcf8', cloud: '#f8f8f0', water: '#3878c8', ripple: '#88b8f0', deep: '#2858a0', hill: '#58a868', hill2: '#489058' },
    dusk: { sky: '#f8b080', cloud: '#f8d8b8', water: '#5868b0', ripple: '#f8b080', deep: '#404888', hill: '#508860', hill2: '#407050' },
    night: { sky: '#182048', cloud: '#303868', water: '#182c68', ripple: '#4860a8', deep: '#101c48', hill: '#285040', hill2: '#204034' },
  };
  const phase = (hour) => (hour < 6 || hour >= 20 ? 'night' : hour < 8 || hour >= 18 ? 'dusk' : 'day');
  const season = (month) => (month === 12 || month <= 2 ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'fall');
  function skyBody(r, ph, x, y) { // sun or moon
    if (ph === 'night') { r(x + 1, y, 8, 10, '#f0f0d8'); r(x, y + 1, 10, 8, '#f0f0d8'); r(x + 4, y, 6, 7, SKY.night.sky); }
    else { const c = ph === 'dusk' ? '#f87840' : '#f8e060'; r(x + 2, y + 2, 10, 10, c); r(x, y + 4, 14, 6, c); r(x + 4, y, 6, 14, c); }
  }
  function stars(r, frame, spots) { spots.forEach(([x, y], i) => { if ((frame + i) % 7) r(x, y, 1, 1, '#f8f8f0'); }); }

  // Holidays that redecorate the scene and put a different hat on Gus.
  function easter(year) { // Gregorian computus: [month, day] of Easter Sunday
    const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    return [Math.floor((h + l - 7 * m + 114) / 31), ((h + l - 7 * m + 114) % 31) + 1];
  }
  function festive(month, day, year) {
    if ((month === 12 && day === 31) || (month === 1 && day === 1)) return 'newyear';
    if (month === 12 && day <= 26) return 'xmas';
    if (month === 10 && day >= 15) return 'halloween';
    if (month === 7 && day <= 7) return 'july4';
    if (month === 3 && day === 17) return 'stpat';
    if (month === 2 && day === 14) return 'valentine';
    if (month === 11) { // US Thanksgiving: fourth Thursday, and the day after
      const first = new Date(year, 10, 1).getDay(), thu = 1 + ((4 - first + 7) % 7) + 21;
      if (day === thu || day === thu + 1) return 'thanksgiving';
    }
    const [em, ed] = easter(year), gap = Math.round((new Date(year, month - 1, day) - new Date(year, em - 1, ed)) / 864e5);
    if (gap >= -1 && gap <= 1) return 'easter';
    return null;
  }
  /** Where and when we are: { ph: day|dusk|night, season, event, type }. */
  function envFor(o = {}) {
    const now = new Date(), month = o.month ?? now.getMonth() + 1, day = o.day ?? now.getDate();
    const year = o.year ?? now.getFullYear(), ssn = season(month);
    // Weather is made up from the date, so it is the same all day and needs no lookup: about one day in five is wet.
    const wet = o.wet ?? (ssn !== 'winter' && (Math.imul(year * 372 + month * 31 + day, 2654435761) >>> 0) % 5 === 0);
    return { ph: phase(o.hour ?? now.getHours()), season: ssn, event: festive(month, day, year), type: o.showCar === false ? 'car' : o.type || 'car', month, day, wet };
  }
  // Gus dresses for the job and the time of year. C/c = hat and brim, B = overalls, G = shirt.
  const WORKWEAR = {
    car: {},
    boat: { C: '#f8f8f0', c: '#203c90', B: '#f08030', G: '#f8f8f0' }, // captain's cap, life vest
    offroad: { C: '#38a058', c: '#202040', B: '#806040', G: '#f8c020' }, // helmet, riding gear
  };
  const SEASONAL = {
    xmas: { C: '#d83838', c: '#f8f8f0', pom: '#f8f8f0', G: '#38a058' }, // santa hat, green scarf
    halloween: { C: '#403058', c: '#f08020', B: '#f08020' },
    july4: { C: '#3860c0', c: '#f8f8f0', G: '#d83838' },
    stpat: { C: '#38a058', c: '#206038' },
    newyear: { C: '#e0b030', c: '#202040', pom: '#f868b0' }, // party hat
    valentine: { C: '#f868b0', c: '#f8f8f0' },
    easter: { C: '#c8a8e8', c: '#f8f8f0', ears: true },
    thanksgiving: { C: '#a05820', c: '#e0b030', G: '#d87830' },
    winter: { C: '#2890a0', c: '#f8f8f0', pom: '#f8f8f0', G: '#d83838' }, // beanie and scarf
    summer: { C: '#e0c088', c: '#a07840' }, // straw hat
  };
  function outfit(env) {
    const extra = SEASONAL[env.event] || (env.type === 'car' ? SEASONAL[env.season] : env.season === 'winter' ? { G: '#d83838' } : null) || {};
    // Rosie's bandana is hers: it changes for a holiday, not for the weather.
    const worn = mech().ownHat && !SEASONAL[env.event] ? { ...extra, C: undefined, c: undefined, pom: undefined } : extra;
    const pal = { ...PAL, ...mech().pal, ...WORKWEAR[env.type] };
    for (const [k, v] of Object.entries(worn)) if (v !== undefined) pal[k] = v;
    if (mech().ownHat && !SEASONAL[env.event]) { pal.C = PAL.C; pal.c = PAL.c; }
    return pal;
  }

  // 3 x 5 digits for the wall calendar
  const DIGITS = ['111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001', '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111'];
  function digit(r, d, x, y, col) { for (let i = 0; i < 15; i++) if (DIGITS[d][i] === '1') r(x + (i % 3), y + Math.floor(i / 3), 1, 1, col); }

  // The backdrop depends on what is parked in it: garage, dock or trailhead.
  // opts: color, type, style, frame, mood, showCar, hour, month, day, level, trophies, music, cat, hp
  // People who wander into the shop. The other mechanics drop by too.
  const VISITOR_LOOKS = { driver: { skin: 2, hair: 1, hair_color: 0, shirt: 5, extra: 3 }, neighbor: { skin: 1, hair: 3, hair_color: 3, shirt: 2, extra: 0 } };
  const VISIT_LEN = 64;
  function visitor(ctx, r, v) {
    const walk = 13, t = v.t, x = Math.round(t < walk ? 160 - (t + 1) * 4 : t >= VISIT_LEN - walk ? 104 + (t - (VISIT_LEN - walk) + 1) * 4 : 104);
    const moving = t < walk || t >= VISIT_LEN - walk, y = 34 + (moving ? t % 2 : 0);
    r(x - 1, 51, 14, 2, STEEL);
    if (CREW[v.id]) grid(ctx, CREW[v.id].body, x, y, { ...PAL, ...CREW[v.id].pal });
    else playerBody(ctx, VISITOR_LOOKS[v.id] || VISITOR_LOOKS.neighbor, x, y, !moving && t % 8 < 4 && v.id === 'neighbor');
    if (v.id === 'driver' && t < VISIT_LEN - walk) { r(x - 5, y + 7, 6, 6, PAL.K); r(x - 4, y + 8, 4, 4, '#c89858'); r(x - 4, y + 9, 4, 1, '#f0e8d0'); } // the parcel stays behind
    if (v.id === 'driver' && t >= VISIT_LEN - walk) { r(99, 46, 6, 6, PAL.K); r(100, 47, 4, 4, '#c89858'); r(100, 48, 4, 1, '#f0e8d0'); }
    if (v.id === 'neighbor') { r(x - 4, y + 11, 5, 4, PAL.K); r(x - 3, y + 12, 3, 2, '#d83838'); } // borrowed tools, coming back
  }
  const plainCar = (o) => (o.type || 'car') === 'car' && !['moto', 'sportbike', 'scooter', 'trailer'].includes(o.style);

  /** The scene, plus anything laid over the top of it: the meter rolling past a milestone. */
  function scene(ctx, o) {
    sceneBase(ctx, o);
    if (!o.odo) return;
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    const digits = String(Math.round(o.odo.value)).padStart(6, '0').split('').map(Number), n = digits.length, t = o.odo.t;
    const w = n * 8 + 4, x0 = Math.floor((160 - w) / 2);
    r(x0 - 1, 2, w + 2, 16, '#f8f8f0'); r(x0, 3, w, 14, '#101018');
    digits.forEach((d, i) => {
      const settled = t >= 6 + i * 3, show = settled ? d : (d + t * 3 + i * 7) % 10, last = i === n - 1;
      if (last) r(x0 + 2 + i * 8, 4, 7, 12, '#f8f8f0');
      for (let k = 0; k < 15; k++) if (DIGITS[show][k] === '1') r(x0 + 3 + i * 8 + (k % 3) * 2, 5 + Math.floor(k / 3) * 2 + (settled ? 0 : t % 2), 2, 2, last ? '#101018' : '#f8f8f0');
    });
    if (t >= 6 + n * 3 && t % 4 < 2) { r(x0 - 4, 9, 2, 2, LAMP); r(x0 + w + 2, 9, 2, 2, LAMP); r(x0 - 7, 6, 1, 1, LAMP); r(x0 + w + 6, 12, 1, 1, LAMP); }
  }

  function sceneBase(ctx, o) {
    const { type = 'car', frame = 0, mood = 'ok', showCar = true } = o;
    const decor = new Set(o.decor || []);
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    const now = new Date();
    const env = envFor(o);
    if (showCar && type === 'boat') return dock(ctx, r, o, env);
    if (showCar && type === 'offroad') return trail(ctx, r, o, env);
    const level = o.level || 1, lit = env.ph !== 'day';
    r(0, 0, 160, 56, lit ? '#b8c8dc' : '#c8d8e8');
    for (let x = 0; x < 160; x += 16) r(x, 0, 1, 38, '#b0c4d8'); // wall panels
    r(0, 36, 160, 2, '#202040');
    r(0, 38, 160, 18, '#8890a0');
    if (decor.has('checker')) for (let y = 38; y < 50; y += 4) for (let x = ((y - 38) / 4 % 2) * 8; x < 160; x += 16) r(x, y, 8, 4, '#7a8294');
    for (let x = 0; x < 160; x += 8) r(x + ((x / 8) % 2 ? 0 : 4), 44, 3, 1, '#a0a8b8'); // floor specks
    r(0, 50, 160, 1, '#70788a');
    // pegboard with tools; it fills up as you level
    r(6, 6, 30, 18, '#e0c088'); r(6, 6, 30, 1, '#202040'); r(6, 23, 30, 1, '#202040'); r(6, 6, 1, 18, '#202040'); r(35, 6, 1, 18, '#202040');
    r(11, 10, 2, 9, STEEL); r(10, 9, 4, 2, STEEL); // wrench
    if (level >= 2) { r(18, 9, 2, 6, '#d83838'); r(18, 15, 2, 5, CHROME); } // screwdriver
    if (level >= 3) { r(24, 10, 7, 3, STEEL); r(27, 13, 1, 7, '#704028'); } // hammer
    if (level >= 5) { r(14, 20, 5, 1, STEEL); r(22, 20, 3, 1, STEEL); r(31, 16, 2, 5, '#3860c0'); } // sockets, pliers
    // hanging lamp
    r(56, 0, 1, 4, '#202040'); r(52, 4, 9, 2, '#404858'); r(51, 6, 11, 1, '#202040'); r(55, 7, 3, 2, lit ? LAMP : '#f0f0d8');
    if (lit) { r(53, 9, 7, 1, '#f8f0a0'); }
    // wall calendar, turned to today
    const dom = o.day ?? now.getDate();
    r(64, 8, 11, 12, '#202040'); r(65, 9, 9, 10, CREAM); r(65, 9, 9, 3, '#d83838');
    digit(r, Math.floor(dom / 10), 66, 13, '#202040'); digit(r, dom % 10, 70, 13, '#202040');
    // shelf: radio and whatever trophies you have earned
    r(80, 21, 28, 1, '#202040'); r(82, 22, 1, 2, '#202040'); r(105, 22, 1, 2, '#202040');
    if (level >= 2) {
      r(82, 15, 9, 6, '#404858'); r(83, 16, 3, 3, CHROME); r(87, 17, 3, 1, '#d83838'); r(89, 11, 1, 4, '#202040');
      if (o.music) { const up = frame % 2; r(93, 9 - up, 1, 4, '#202040'); r(92, 12 - up, 2, 2, '#202040'); r(97, 12 + up, 1, 4, '#202040'); r(96, 15 + up, 2, 2, '#202040'); }
    }
    for (let i = 0; i < Math.min(3, Math.floor((o.trophies || 0) / 3)); i++) {
      const tx = 94 + i * 4 + (o.music && level >= 2 ? 6 : 0);
      if (tx > 104) break;
      r(tx, 15, 3, 3, '#e0b030'); r(tx + 1, 18, 1, 2, '#e0b030'); r(tx, 20, 3, 1, '#a07818');
    }
    // neon sign for the top ranks
    if (level >= 6) {
      const on = frame % 8 !== 7, c = on ? '#f868b0' : '#904868';
      r(40, 6, 20, 1, c);
      if (crewId === 'gus') { // G U S, 1 px strokes
        const G = [[0, 0, 4, 1], [0, 0, 1, 7], [0, 6, 4, 1], [3, 3, 1, 4], [2, 3, 2, 1]], U = [[0, 0, 1, 7], [3, 0, 1, 7], [0, 6, 4, 1]], S2 = [[0, 0, 4, 1], [0, 0, 1, 4], [0, 3, 4, 1], [3, 3, 1, 4], [0, 6, 4, 1]];
        [G, U, S2].forEach((L, k) => L.forEach(([dx, dy, w, h]) => r(41 + k * 6 + dx, 9 + dy, w, h, c)));
      } else { r(45, 12, 11, 2, c); r(43, 9, 3, 2, c); r(43, 15, 3, 2, c); r(42, 11, 2, 4, c); r(55, 10, 3, 6, c); r(57, 12, 1, 2, lit ? '#b8c8dc' : '#c8d8e8'); } // a neon wrench
      r(40, 18, 20, 1, c);
    }
    // window: weather and time of day
    const sky = SKY[env.ph];
    r(112, 6, 26, 16, '#202040'); r(113, 7, 24, 14, sky.sky);
    if (env.ph === 'night') { stars(r, frame, [[115, 9], [121, 16], [128, 10], [133, 18], [118, 13]]); r(130, 9, 4, 4, '#f0f0d8'); r(132, 9, 2, 3, sky.sky); }
    else if (env.season === 'winter') { for (let i = 0; i < 6; i++) r(114 + ((i * 9 + frame) % 22), 8 + ((i * 5 + frame * 2) % 12), 1, 1, '#f8f8f0'); r(113, 20, 24, 1, '#f8f8f0'); }
    else if (env.season === 'fall') { r(115, 9, 4, 1, sky.cloud); for (let i = 0; i < 3; i++) r(116 + ((i * 8 + frame) % 20), 9 + ((i * 4 + frame) % 11), 2, 1, i % 2 ? '#d87830' : '#c84828'); }
    else { r(115, 9, 4, 1, sky.cloud); r(128, 16, 5, 1, sky.cloud); if (env.season === 'summer' && env.ph === 'day') r(131, 8, 4, 4, '#f8e060'); }
    if (env.wet) { if (env.ph !== 'night') r(113, 7, 24, 14, '#8c9cb0'); for (let i = 0; i < 7; i++) r(114 + ((i * 7 + frame * 2) % 22), 8 + ((i * 5 + frame * 3) % 11), 1, 2, '#d8e8f8'); }
    r(124, 7, 1, 14, '#202040'); r(113, 13, 24, 1, '#202040');
    if (level >= 10) { r(123, 2, 5, 1, '#e0b030'); r(125, 0, 1, 5, '#e0b030'); r(124, 1, 3, 3, '#f8e060'); } // a gold star over the window
    // things bought for the shop
    if (decor.has('poster')) { r(140, 3, 16, 13, '#202040'); r(141, 4, 14, 11, '#f8d040'); r(141, 4, 14, 2, '#3868d0'); r(143, 10, 10, 2, '#d83838'); r(145, 8, 5, 2, '#d83838'); r(144, 12, 2, 1, '#202040'); r(150, 12, 2, 1, '#202040'); }
    if (decor.has('clock')) {
      const hr = (o.hour ?? now.getHours()) % 12, q = Math.floor(hr / 3);
      r(101, 7, 7, 7, '#202040'); r(102, 8, 5, 5, CREAM); r(104, 8, 1, 3, '#202040');
      r(104 + [0, 0, 0, -1][q], 10 + [-1, 0, 0, 0][q], q % 2 ? 2 : 1, q % 2 ? 1 : 2, '#d83838');
    }
    // tire stack + toolbox
    for (let i = 0; i < 3; i++) { r(142, 30 - i * 5 + 3, 14, 5, '#282838'); r(145, 30 - i * 5 + 5, 8, 1, STEEL); }
    r(92, 30, 14, 8, '#d83838'); r(92, 30, 14, 1, '#202040'); r(92, 33, 14, 1, '#982028'); r(97, 34, 4, 1, '#f8f8f0');
    if (level >= 4) { r(127, 29, 8, 9, '#3868d0'); r(127, 31, 8, 1, '#202040'); r(127, 35, 8, 1, '#202040'); r(128, 28, 6, 1, STEEL); } // oil drum
    if (decor.has('pump')) { r(108, 37, 10, 1, '#202040'); r(109, 25, 8, 12, '#d83838'); r(109, 25, 8, 1, '#202040'); r(110, 27, 6, 4, CREAM); r(112, 28, 2, 2, '#202040'); r(110, 33, 6, 1, '#982028'); r(111, 22, 4, 3, '#f8f8f0'); r(111, 22, 4, 1, '#202040'); r(117, 28, 1, 7, '#202040'); r(116, 34, 1, 2, '#202040'); }
    if (decor.has('arcade')) { r(118, 22, 8, 16, '#202040'); r(119, 23, 6, 14, '#404858'); r(119, 23, 6, 2, '#f868b0'); r(119, 26, 6, 5, frame % 4 < 2 ? '#206038' : '#285c40'); r(120 + (frame % 4), 27 + (frame % 3), 1, 1, '#f8f8f0'); r(120, 30, 3, 1, '#48c070'); r(119, 32, 6, 1, '#d83838'); r(120, 32, 1, 1, LAMP); }
    if (decor.has('plant')) { r(137, 34, 4, 4, '#c86838'); r(137, 34, 4, 1, '#904820'); r(136, 30, 6, 4, '#38a058'); r(138, 28, 2, 2, '#38a058'); r(137, 31, 1, 1, '#206038'); r(140, 32, 1, 1, '#206038'); }
    if (level >= 8) { r(80, 2, 28, 4, '#f8f8f0'); for (let i = 0; i < 14; i++) r(80 + i * 2, 2 + (i % 2) * 2, 2, 2, '#202040'); } // chequered banner
    if (level >= 9) for (let x = 0; x < 160; x += 8) { r(x, 53, 4, 3, '#e0b030'); r(x + 4, 53, 4, 3, '#404858'); } // painted bay edge
    if (level >= 7 && showCar) { for (const x of [11, 67]) { r(x, 25, 2, 26, '#e0b030'); r(x - 1, 24, 4, 1, '#202040'); r(x - 1, 50, 4, 1, '#a07818'); } } // two-post lift
    const cat = o.cat === true ? 1 : o.cat || 0, CAT = '#505868';
    if (cat === 2) { // Lugnut sits on the tire stack and flicks her tail
      r(146, 18, 6, 5, CAT); r(150, 15, 4, 4, CAT); r(150, 14, 1, 1, CAT); r(153, 14, 1, 1, CAT); r(145, frame % 6 < 3 ? 20 : 19, 1, 3, CAT); r(152, 16, 1, 1, '#f8e060');
    } else if (cat === 3) { // or chases a lug nut across the floor
      const cx = 104 + (frame % 36), up = frame % 2;
      r(cx, 46, 7, 3, CAT); r(cx + 6, 44, 3, 3, CAT); r(cx + 6, 43, 1, 1, CAT); r(cx + 8, 43, 1, 1, CAT); r(cx - 1, 45 - up, 1, 2, CAT);
      r(cx + 1 + up, 49, 1, 1, CAT); r(cx + 5 - up, 49, 1, 1, CAT); r(cx + 12 + (frame % 3), 48, 2, 2, CHROME);
    }
    if (cat === 1) { // the shop cat naps on the toolbox some days
      r(94, 27, 9, 3, '#505868'); r(101, 25, 3, 3, '#505868'); r(101, 24, 1, 1, '#505868'); r(103, 24, 1, 1, '#505868'); r(93, 28, 1, 2, '#505868');
      if (frame % 6 < 3) { r(106, 22, 2, 1, '#202040'); r(107, 23, 1, 1, '#202040'); r(106, 24, 2, 1, '#202040'); } // z
    }
    if (showCar) {
      r(14, 50, 54, 2, STEEL); // shadow
      if ((o.hp ?? 100) < 35) { r(30, 51, 9, 1, '#202040'); r(32, 52, 5, 1, '#202040'); } // drip pan worth of trouble
      vehicle(ctx, 14, 29, o);
      if (o.honk) { r(66, 38, 6, 3, '#f8f0a0'); r(72, 37, 3, 1, '#f8f0a0'); r(72, 41, 3, 1, '#f8f0a0'); r(73, 39, 3, 1, '#f8f0a0'); } // headlights flash
      condition(r, o, frame, cat);
      if (plainCar(o)) {
        if (o.flames) for (let i = 0; i < 4; i++) { const fx = 47 - i * 4, f = (frame + i) % 2; r(fx - 3 + f, 40, 4, 1, '#f8a020'); r(fx - 5, 41, 6, 1, '#f86020'); r(fx - 2, 41, 2, 1, LAMP); r(fx - 4 + f, 42, 3, 1, '#f8a020'); }
        (o.stickers || []).slice(0, 4).forEach((c, i) => { r(20 + i * 3, 38, 2, 2, c); });
        if (o.plate) { r(15, 41, 4, 2, '#f8f8f0'); r(16, 41, 2, 1, '#3868d0'); }
      }
      if (mood === 'bad' && frame % 2) { r(8, 40, 3, 3, '#f8f8f0'); r(4, 36, 4, 4, '#e8e8e0'); r(1, 31, 4, 4, '#d8d8d0'); } // exhaust puffs
      if (mood === 'great') sparkle(r, frame, [[60, 27], [22, 22], [44, 24]]);
    }
    decorate(r, env, frame, { lights: [2, 0, 160], prop: [110, 38], bunting: [0, 160], pot: [127, 17], ghost: [46, 10], web: true, hearts: [90, 26], sky: 36 });
    if (showCar && env.event === 'xmas' && env.day >= 20 && o.style !== 'moto') r(65, (o.style === 'rv' ? 23 : 29) + (o.style === 'rv' ? 16 : 10), 2, 2, '#f83030'); // a red nose for the sleigh
    if (decor.has('dog')) { // asleep by the bench, tail going
      const D = '#c89858';
      r(127, 47, 9, 4, D); r(135, 45, 4, 4, D); r(135, 45, 1, 2, '#8c6030'); r(139, 47, 1, 1, '#202040'); r(137, 46, 1, 1, '#202040'); r(126, frame % 4 < 2 ? 45 : 46, 1, 3, D); r(128, 51, 2, 1, D); r(133, 51, 2, 1, D);
    }
    r(74, 51, 14, 2, STEEL);
    gusAt(ctx, r, 34, frame, mood, env, o);
    if (o.visitor) visitor(ctx, r, o.visitor);
  }

  // What the car in the bay is going through: hood up after a job, a flat when tires are overdue,
  // a warning light for a stored code, road grime when it has been neglected. Four-wheelers in the garage only.
  const NO_HOOD = ['moto', 'sportbike', 'scooter', 'trailer', 'rv', 'van'];
  function condition(r, o, frame, cat) {
    const two = ['moto', 'sportbike', 'scooter'].includes(o.style), plain = (o.type || 'car') === 'car' && !two;
    if (!plain) return;
    if ((o.hp ?? 100) < 35 && !o.washed) for (const [x, y] of [[30, 42], [33, 44], [37, 43], [41, 45], [45, 42], [22, 40], [48, 44], [58, 43], [61, 41]]) r(x, y, 1, 1, '#a08060');
    if (o.flat) { r(19, 50, 13, 2, '#282838'); r(21, 49, 9, 1, '#282838'); }
    if (o.style === 'trailer') return;
    const hood = o.hood && !NO_HOOD.includes(o.style);
    if (hood) {
      const body = (PAINT[o.color] || PAINT.red)[0];
      for (let i = 0; i < 8; i++) { r(55 + i, 34 - i, 3, 3, PAL.K); }
      for (let i = 0; i < 8; i++) { r(56 + i, 35 - i, 1, 1, body); }
      r(61, 31, 1, 6, STEEL); // prop rod
    } else if (o.cel && frame % 4 < 3) { // check-engine lamp over the hood
      r(57, 24, 7, 4, '#f0a020'); r(59, 23, 3, 1, '#f0a020'); r(56, 25, 1, 2, '#f0a020'); r(64, 25, 1, 2, '#f0a020'); r(59, 25, 3, 2, PAL.K);
    } else if (cat === 4 && !NO_HOOD.includes(o.style)) { // Lugnut asleep on the warm hood
      r(55, 34, 7, 3, '#505868'); r(61, 33, 3, 3, '#505868'); r(61, 32, 1, 1, '#505868'); r(63, 32, 1, 1, '#505868'); r(54, 35, 1, 2, '#505868');
    }
  }

  // Seasonal touches, placed by each scene.
  function decorate(r, env, frame, at) {
    if (env.event === 'xmas' && at.lights) {
      const [y, x0, x1] = at.lights, cols = ['#d83838', '#38a058', '#f8e060', '#3868d0'];
      r(x0, y, x1 - x0, 1, '#202040');
      for (let x = x0 + 3, i = 0; x < x1; x += 7, i++) { r(x, y + 1 + (i % 2), 2, 2, (i + Math.floor(frame / 2)) % 3 ? cols[i % 4] : '#f8f8f0'); }
    }
    const ev = env.event, W = '#f8f8f0', K = '#202040';
    if (at.prop) {
      const [x, b] = at.prop; // x = left edge, b = the ground line it stands on
      if (ev === 'xmas' && at.snowman) {
        r(x + 1, b - 6, 8, 6, W); r(x + 2, b - 7, 6, 1, W); r(x + 3, b - 11, 4, 4, W);
        r(x + 2, b - 12, 6, 1, K); r(x + 3, b - 14, 4, 2, K);
        r(x + 4, b - 10, 1, 1, K); r(x + 6, b - 10, 1, 1, K); r(x + 7, b - 9, 2, 1, '#f08020');
        r(x + 5, b - 5, 1, 1, K); r(x + 5, b - 3, 1, 1, K); r(x + 3, b - 8, 4, 1, '#d83838');
        r(x - 1, b - 6, 2, 1, '#704028'); r(x + 9, b - 7, 2, 1, '#704028');
      } else if (ev === 'xmas') {
        r(x + 4, b - 4, 3, 2, '#704028');
        r(x + 4, b - 14, 3, 3, '#206038'); r(x + 2, b - 11, 7, 3, '#206038'); r(x, b - 8, 11, 4, '#206038');
        r(x + 5, b - 15, 1, 1, LAMP);
        [[5, 13], [3, 10], [7, 9], [1, 6], [5, 7], [9, 6]].forEach(([dx, dy], i) => r(x + dx, b - dy, 1, 1, (i + Math.floor(frame / 2)) % 2 ? '#f84848' : LAMP));
        r(x - 1, b - 3, 4, 3, '#d83838'); r(x, b - 3, 1, 3, LAMP); r(x + 8, b - 2, 4, 2, '#3868d0'); r(x + 9, b - 2, 1, 2, W);
      } else if (ev === 'halloween') {
        const y = b - 7;
        r(x + 1, y, 8, 7, '#f08020'); r(x, y + 1, 10, 5, '#f08020'); r(x + 4, y - 2, 2, 2, '#206038');
        const glow = frame % 4 ? '#f8e060' : '#f8a030';
        r(x + 2, y + 2, 2, 1, glow); r(x + 6, y + 2, 2, 1, glow); r(x + 2, y + 4, 6, 1, glow); r(x + 3, y + 5, 1, 1, glow); r(x + 6, y + 5, 1, 1, glow);
      } else if (ev === 'thanksgiving') {
        ['#c84828', '#e0b030', '#d87830', '#c84828', '#e0b030', '#d87830', '#c84828'].forEach((c, i) => r(x + i, b - 9 + Math.abs(3 - i), 1, 6, c)); // tail fan
        r(x + 3, b - 6, 6, 5, '#704028'); r(x + 8, b - 9, 2, 4, '#704028'); r(x + 9, b - 8, 1, 1, K);
        r(x + 10, b - 8, 1, 1, LAMP); r(x + 10, b - 7, 1, 2, '#d83838'); r(x + 4, b - 1, 1, 1, '#f08020'); r(x + 7, b - 1, 1, 1, '#f08020');
      } else if (ev === 'easter') {
        [['#f868b0', 0], ['#88c8e8', 4], ['#f8e060', 8]].forEach(([c, dx], i) => { r(x + dx, b - 3, 3, 3, c); r(x + dx + 1, b - 4, 1, 1, c); r(x + dx, b - 2, 3, 1, i % 2 ? W : '#c8a8e8'); });
      } else if (ev === 'stpat') {
        r(x + 1, b - 5, 8, 5, K); r(x, b - 6, 10, 1, K); r(x + 2, b - 8, 6, 2, '#e0b030'); r(x + 3, b - 9, 3, 1, '#e0b030');
        if (frame % 2) r(x + 7, b - 10, 1, 1, W);
      } else if (ev === 'newyear') {
        r(x + 2, b - 9, 3, 7, '#206038'); r(x + 3, b - 12, 1, 3, '#206038'); r(x + 2, b - 2, 3, 2, '#206038'); r(x + 2, b - 6, 3, 2, '#e0b030'); // bubbly
        if (frame % 2) { r(x + 3, b - 14, 1, 1, W); r(x + 5, b - 15, 1, 1, W); r(x + 1, b - 15, 1, 1, W); }
      }
    }
    if (ev === 'halloween' && at.ghost) {
      const [x, y0] = at.ghost, y = y0 + [0, 1, 2, 1][frame % 4], gx = x + (Math.floor(frame / 4) % 6);
      r(gx + 1, y, 5, 1, W); r(gx, y + 1, 7, 6, W); r(gx, y + 7, 1, 1, W); r(gx + 3, y + 7, 1, 1, W); r(gx + 6, y + 7, 1, 1, W);
      r(gx + 2, y + 2, 1, 2, K); r(gx + 4, y + 2, 1, 2, K);
      if (env.ph !== 'day') { const bx = 20 + ((frame * 3) % 120), by = 4 + (frame % 3); r(bx + 2, by, 2, 2, K); r(bx, by - (frame % 2), 2, 1, K); r(bx + 4, by - (frame % 2), 2, 1, K); }
    }
    if (ev === 'halloween' && at.web) { r(148, 0, 12, 1, W); r(159, 0, 1, 10, W); for (let i = 1; i < 9; i++) r(159 - i, i, 1, 1, W); r(153, 3, 4, 1, W); r(156, 3, 1, 4, W); r(151, 6, 1, 1, K); }
    if (ev === 'valentine' && at.hearts) {
      const [x, y] = at.hearts;
      [[0, 0], [7, 5]].forEach(([dx, dy], i) => { const hx = x + dx, hy = y + dy - ((frame + i * 3) % 6); r(hx + 1, hy, 1, 1, '#f868b0'); r(hx + 3, hy, 1, 1, '#f868b0'); r(hx, hy + 1, 5, 1, '#f868b0'); r(hx + 1, hy + 2, 3, 1, '#f868b0'); r(hx + 2, hy + 3, 1, 1, '#f868b0'); });
    }
    if (ev === 'newyear' && at.sky) {
      const cols = ['#f868b0', '#f8e060', '#88c8f8', '#38a058'];
      for (let i = 0; i < 14; i++) r((i * 37 + frame * (1 + (i % 2))) % 160, (i * 11 + frame * 2) % at.sky, 1, 2, cols[i % 4]);
    }
    if (env.event === 'july4' && at.bunting) {
      const [x0, x1] = at.bunting, cols = ['#d83838', '#f8f8f0', '#3868d0'];
      for (let x = x0, i = 0; x < x1; x += 6, i++) { r(x, 0, 6, 1, '#202040'); r(x + 1, 1, 4, 2, cols[i % 3]); r(x + 2, 3, 2, 1, cols[i % 3]); }
    }
    if ((env.event === 'july4' || env.event === 'newyear') && at.fireworks && env.ph === 'night') {
      const [x, y] = at.fireworks[Math.floor(frame / 6) % at.fireworks.length], k = frame % 6, c = ['#f86868', '#f8e060', '#88c8f8'][Math.floor(frame / 6) % 3];
      if (k < 5) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) r(x + dx * (k + 1), y + dy * (k + 1), 1, 1, c);
    }
    if (env.season === 'spring' && !env.event && at.pot) {
      const [x, y] = at.pot;
      r(x, y + 2, 5, 2, '#c86838'); r(x + 2, y, 1, 2, '#38a058'); r(x + 1, y - 1, 3, 1, '#f868b0'); r(x + 2, y - 2, 1, 1, '#f8e060');
    }
  }

  function rain(r, frame, w, h) { for (let i = 0; i < 26; i++) r((i * 13 + frame * 3) % w, (i * 7 + frame * 5) % h, 1, 2, '#c8d8f0'); }
  function sparkle(r, frame, spots) {
    const [x, y] = spots[Math.floor(frame / 2) % spots.length];
    if (frame % 2) { r(x, y - 2, 1, 5, '#f8f8f0'); r(x - 2, y, 5, 1, '#f8f8f0'); } else r(x, y, 1, 1, '#f8f8f0');
  }

  // ---- antics: short bits of business the mechanic gets up to between jobs. Each is drawn around the body at x, y
  // (t counts frames since it began), and may nudge the body with `pose`. `who` keeps one to a single mechanic.
  const note = (r, x, y) => { r(x, y, 1, 4, PAL.K); r(x - 1, y + 3, 2, 2, PAL.K); };
  const glint = (r, x, y, big) => { if (big) { r(x, y - 2, 1, 5, '#f8f8f0'); r(x - 2, y, 5, 1, '#f8f8f0'); } else r(x, y, 1, 1, '#f8f8f0'); };
  const heart = (r, x, y) => { r(x + 1, y, 1, 1, '#f868b0'); r(x + 3, y, 1, 1, '#f868b0'); r(x, y + 1, 5, 1, '#f868b0'); r(x + 1, y + 2, 3, 1, '#f868b0'); r(x + 2, y + 3, 1, 1, '#f868b0'); };
  const ACTS = {
    // Gus
    coffee: { who: 'gus', len: 26, draw(r, t, x, y) {
      const up = t >= 8 && t < 16, mx = x - 3, my = up ? y + 4 : y + 8;
      r(mx, my, 3, 3, '#f8f8f0'); r(mx - 1, my + 1, 1, 1, '#f8f8f0'); r(mx, my, 3, 1, '#704028');
      if (!up) { r(mx + (t % 2), my - 2, 1, 1, '#f8f8f0'); r(mx + 1 - (t % 2), my - 4, 1, 1, '#e8e8e0'); }
    } },
    clipboard: { who: 'gus', len: 28, draw(r, t, x, y) {
      r(x - 6, y + 5, 6, 8, PAL.K); r(x - 5, y + 6, 4, 6, '#f0e8d0'); r(x - 4, y + 4, 2, 2, STEEL);
      for (let i = 0; i < 3; i++) { r(x - 3, y + 7 + i * 2, 2, 1, '#8890a0'); if (t > 6 + i * 6) r(x - 5, y + 7 + i * 2, 1, 1, '#38a058'); }
    } },
    socket: { who: 'gus', len: 26, draw(r, t, x, y) {
      if (t < 9) glint(r, x - 5, y + 15, t % 2);
      else { r(x - 3, y + 2, 3, 3, PAL.K); r(x - 2, y + 3, 1, 1, CHROME); glint(r, x - 2, y - 2, t % 2); r(x + 5, y - 8, 2, 4, '#e0b030'); r(x + 5, y - 3, 2, 2, '#e0b030'); }
    } },
    // Rosie
    spin: { who: 'rosie', len: 24, draw(r, t, x, y) {
      const cx = x - 4, cy = y + 5, k = t % 4;
      if (k === 0) { r(cx - 3, cy, 7, 1, STEEL); r(cx - 4, cy - 1, 2, 3, CHROME); }
      else if (k === 2) { r(cx, cy - 3, 1, 7, STEEL); r(cx - 1, cy - 4, 3, 2, CHROME); }
      else for (let i = -3; i <= 3; i++) r(cx + i, cy + (k === 1 ? i : -i), 1, 1, i === -3 ? CHROME : STEEL);
    } },
    stopwatch: { who: 'rosie', len: 24, draw(r, t, x, y) {
      r(x - 5, y + 6, 5, 5, PAL.K); r(x - 4, y + 7, 3, 3, '#f8f8f0'); r(x - 3, y + 5, 1, 1, PAL.K);
      r(x - 3, y + 8, 1, 1, PAL.K); r(x - 3 + [0, 1, 0, -1][t % 4], y + 8 + [-1, 0, 1, 0][t % 4], 1, 1, '#d83838');
      if (t > 15) { r(x + 4, y - 5, 1, 1, '#38a058'); r(x + 5, y - 4, 1, 1, '#38a058'); r(x + 6, y - 5, 1, 1, '#38a058'); r(x + 7, y - 6, 1, 1, '#38a058'); r(x + 8, y - 7, 1, 1, '#38a058'); }
    } },
    tire: { who: 'rosie', len: 30, draw(r, t, x, y) {
      const px = x + 62 - t * 3, py = y + 10;
      r(px + 1, py, 5, 7, '#282838'); r(px, py + 1, 7, 5, '#282838'); r(px + 2, py + 2, 3, 3, STEEL); r(px + (t % 2 ? 2 : 4), py + (t % 2 ? 2 : 4), 1, 1, '#282838');
    } },
    // Abayomi
    listen: { who: 'abayomi', len: 28, draw(r, t, x, y) {
      if (t < 18) for (let i = 0; i < 2; i++) { const ax = x - 3 - ((t + i * 2) % 4) * 2; r(ax, y + 3, 1, 3, PAL.K); r(ax + 1, y + 2, 1, 1, PAL.K); r(ax + 1, y + 6, 1, 1, PAL.K); }
      else { r(x + 4, y - 8, 4, 4, LAMP); r(x + 5, y - 9, 2, 1, LAMP); r(x + 5, y - 4, 2, 1, STEEL); if (t % 2) { r(x + 2, y - 7, 1, 1, LAMP); r(x + 9, y - 7, 1, 1, LAMP); r(x + 5, y - 11, 2, 1, LAMP); } }
    } },
    polish: { who: 'abayomi', len: 22, draw(r, t, x, y) {
      r(x - 3 + (t % 4 < 2 ? 0 : 1), y + 6, 3, 2, '#f8f8f0');
      glint(r, t % 4 < 2 ? x + 3 : x + 8, y + 3, false); if (t > 12) glint(r, x + 6, y - 4, t % 2);
    } },
    hum: { who: 'abayomi', len: 28, pose: (t) => ({ dx: [0, 1, 0, -1][t % 4] }), draw(r, t, x, y) {
      note(r, x - 4, y - 1 - (t % 8)); note(r, x + 14, y + 3 - ((t + 4) % 8));
    } },
    // anyone
    juggle: { len: 27, draw(r, t, x, y) {
      for (let i = 0; i < 3; i++) { const ph = (t + i * 3) % 9; r(x + 1 + ph, y - 3 - (4 - Math.abs(ph - 4)) * 2, 2, 2, CHROME); r(x + 1 + ph, y - 3 - (4 - Math.abs(ph - 4)) * 2, 1, 1, '#f8f8f0'); }
    } },
    toss: { len: 24, draw(r, t, x, y) {
      const h = [0, 4, 7, 9, 10, 11, 11, 10, 9, 7, 4, 0][t % 12], wy = y + 5 - h;
      if (t % 2) { r(x - 3, wy, 1, 5, STEEL); r(x - 4, wy, 3, 1, CHROME); } else { r(x - 5, wy + 2, 5, 1, STEEL); r(x - 5, wy + 1, 1, 3, CHROME); }
    } },
    sweep: { len: 28, draw(r, t, x, y) {
      const sw = t % 4 < 2 ? 0 : 2;
      for (let i = 0; i < 7; i++) r(x - 2 - Math.floor(i / 2) + Math.floor(sw / 2), y + 8 + i, 1, 1, '#704028');
      r(x - 8 + sw, y + 15, 5, 2, '#e0b030'); r(x - 8 + sw, y + 15, 5, 1, '#a07818');
      if (t % 4 === 1) { r(x - 11, y + 14, 1, 1, '#f8f8f0'); r(x - 12, y + 16, 1, 1, '#e8e8e0'); }
    } },
    cat: { len: 32, draw(r, t, x, y) { // Lugnut comes over for attention
      const fy = y + 17, cx = t < 10 ? x + 30 - t * 2 : x + 11 + (t % 6 < 3 ? 0 : 1), C = '#505868';
      r(cx, fy - 3, 7, 3, C); r(cx - 2, fy - 5, 3, 3, C); r(cx - 2, fy - 6, 1, 1, C); r(cx, fy - 6, 1, 1, C); r(cx + 7, fy - (t % 4 < 2 ? 6 : 5), 1, 3, C);
      if (t < 10) { r(cx + 1 + (t % 2), fy, 1, 1, C); r(cx + 5 - (t % 2), fy, 1, 1, C); } else if (t < 26) heart(r, x + 12, y - 2 - Math.floor((t - 10) / 3));
    } },
    bump: { needs: 'player', len: 16, pose: (t) => ({ wave: t >= 4 && t < 12 }), draw(r, t, x, y) {
      if (t >= 4 && t < 12) { glint(r, x + 12, y + 2, t % 2); if (t % 2) { r(x + 10, y - 1, 1, 1, LAMP); r(x + 14, y - 1, 1, 1, LAMP); } }
    } },
    yawn: { needs: 'night', len: 22, draw(r, t, x, y) {
      const k = Math.floor(t / 4) % 3;
      for (let i = 0; i <= k; i++) { const zx = x + 11 + i * 3, zy = y - 2 - i * 4; r(zx, zy, 3, 1, PAL.K); r(zx + 1, zy + 1, 1, 1, PAL.K); r(zx, zy + 2, 3, 1, PAL.K); }
    } },
  };
  /** The antics open to whoever is on shift right now: [{ id, len }]. */
  function actsFor({ player, hour } = {}) {
    const night = phase(hour ?? new Date().getHours()) === 'night';
    return Object.entries(ACTS).filter(([, a]) => (!a.who || a.who === crewId) && (a.needs !== 'player' || player) && (a.needs !== 'night' || night)).map(([id, a]) => ({ id, len: a.len, own: !!a.who }));
  }

  function gusAt(ctx, r, top, frame, mood, env, o = {}) {
    const pal = outfit(env);
    const act = o.act && ACTS[o.act.id], pose = (act && act.pose && act.pose(o.act.t)) || {};
    const gx = 75 + (pose.dx || 0), gy = top + (frame % 2) + (pose.dy || 0);
    // With a player in the scene the two of them high-five: when everything is in the green, and right after a job is logged.
    const wave = pose.wave ?? (o.cheer ? frame % 4 < 2 : !act && mood === 'great' && frame % 8 < 4);
    if (o.player) {
      r(87, top + 17, 14, 2, o.shadow || STEEL);
      playerBody(ctx, o.player, 88, top + ((frame + 1) % 2), wave);
      if (wave && o.cheer) { r(87, top + 1, 1, 1, '#f8f8f0'); r(85, top - 1, 1, 1, LAMP); r(89, top - 1, 1, 1, LAMP); r(87, top - 3, 1, 1, '#f8f8f0'); }
    }
    grid(ctx, wave ? mech().wave : mech().body, gx, gy, pal);
    if (pal.pom) r(gx + 7, gy - 1, 2, 2, pal.pom);
    if (pal.ears) { r(gx + 3, gy - 3, 2, 4, '#f8f8f0'); r(gx + 7, gy - 3, 2, 4, '#f8f8f0'); r(gx + 3, gy - 2, 1, 2, '#f868b0'); r(gx + 8, gy - 2, 1, 2, '#f868b0'); }
    if (act) { act.draw(r, o.act.t, gx, gy); return; }
    if (mood === 'bad') { r(80, gy - 9, 2, 5, '#d83030'); r(80, gy - 3, 2, 2, '#d83030'); } // "!"
  }

  function dock(ctx, r, o, env) {
    const { frame = 0, mood = 'ok' } = o, c = SKY[env.ph];
    r(0, 0, 160, 56, c.sky);
    if (env.ph === 'night') stars(r, frame, [[10, 6], [30, 14], [52, 4], [70, 10], [96, 5], [120, 16], [150, 8]]);
    skyBody(r, env.ph, 130, env.ph === 'dusk' ? 14 : 3);
    r(14, 7, 18, 3, c.cloud); r(18, 5, 10, 2, c.cloud); r(84, 11, 14, 3, c.cloud); r(88, 9, 7, 2, c.cloud);
    r(0, 29, 160, 4, c.hill); r(20, 27, 30, 2, c.hill); r(96, 26, 44, 3, c.hill); // far shore
    r(0, 33, 160, 23, c.water);
    const bob = frame % 4 < 2 ? 0 : 1;
    vehicle(ctx, 8, 15 + bob, o);
    r(0, 35, 68, 21, c.water); // water in front of the hull
    for (let x = 0; x < 160; x += 12) { r(x + (frame % 2 ? 2 : 6), 38, 5, 1, c.ripple); r(x + (frame % 2 ? 8 : 3), 46, 4, 1, c.ripple); r(x + 1, 52, 6, 1, c.deep); }
    if (frame % 40 > 34) { r(40, 44, 3, 1, '#f8f8f0'); r(41, 42, 1, 2, '#c8d0d8'); } // a fish jumps now and then
    // dock
    for (const x of [72, 100, 128, 154]) { r(x, 36, 4, 20, '#704028'); r(x, 36, 1, 20, '#202040'); }
    r(66, 36, 94, 5, '#c89858'); r(66, 36, 94, 1, '#202040'); r(66, 40, 94, 1, '#202040');
    for (let x = 76; x < 160; x += 10) r(x, 37, 1, 3, '#a07040');
    r(140, 26, 12, 10, '#d83838'); r(140, 26, 12, 1, '#202040'); r(140, 30, 12, 1, '#982028'); // cooler
    r(110, 22, 2, 14, '#704028'); r(104, 22, 14, 6, '#f8f8f0'); r(104, 22, 14, 1, '#202040'); r(104, 27, 14, 1, '#202040'); r(107, 24, 8, 1, '#3878c8'); // sign
    r(124, 30, 1, 6, '#704028'); r(124, 28, 1, 2, '#202040'); if (env.ph !== 'day') r(123, 27, 3, 2, LAMP); // dock light
    if (env.wet) rain(r, frame, 160, 34);
    decorate(r, env, frame, { lights: [34, 66, 160], prop: [127, 36], fireworks: [[30, 10], [84, 8], [112, 12]], ghost: [50, 4], hearts: [90, 11], sky: 30 });
    if (mood === 'great') sparkle(r, frame, [[48, 10], [20, 18]]);
    gusAt(ctx, r, 19, frame, mood, env, { ...o, shadow: '#a07040' });
  }

  function trail(ctx, r, o, env) {
    const { frame = 0, mood = 'ok' } = o, c = SKY[env.ph];
    r(0, 0, 160, 56, c.sky);
    if (env.ph === 'night') stars(r, frame, [[8, 5], [44, 9], [66, 3], [90, 14], [118, 6], [150, 11]]);
    skyBody(r, env.ph, 62, env.ph === 'dusk' ? 12 : 2);
    r(20, 6, 16, 3, c.cloud); r(24, 4, 8, 2, c.cloud); r(96, 9, 18, 3, c.cloud);
    for (let i = 0; i < 14; i++) { r(40 + i * 3, 37 - i, 90 - i * 6, 1, c.hill); } // big hill
    for (let i = 0; i < 9; i++) { r(i * 3 - 10, 37 - i, 60 - i * 6, 1, c.hill2); r(112 + i * 3, 37 - i, 60 - i * 6, 1, c.hill2); }
    if (env.season === 'winter') r(76, 24, 18, 1, '#f8f8f0'), r(79, 23, 12, 1, '#f8f8f0'); // snow cap
    r(0, 38, 160, 18, '#c89858'); r(0, 38, 160, 1, '#202040');
    for (let x = 0; x < 160; x += 10) { r(x + 3, 43, 3, 1, '#a07040'); r(x + 7, 49, 2, 1, '#e0b878'); r(x, 53, 4, 1, '#a07040'); }
    // pine tree
    r(133, 30, 3, 8, '#704028');
    for (let i = 0; i < 4; i++) { r(128 + i, 26 - i * 5, 13 - i * 2, 5, '#206038'); r(128 + i, 30 - i * 5, 13 - i * 2, 1, '#202040'); }
    // trail marker
    r(104, 26, 2, 12, '#704028'); r(98, 24, 14, 6, '#e0c088'); r(98, 24, 14, 1, '#202040'); r(98, 29, 14, 1, '#202040'); r(101, 26, 6, 1, '#202040'); r(106, 25, 1, 3, '#202040');
    if (env.ph !== 'day') { r(149, 36, 5, 2, '#704028'); r(150, 33 - (frame % 2), 3, 3, '#f87840'); r(151, 31 - (frame % 2), 1, 2, LAMP); } // campfire
    r(14, 51, 54, 2, '#a07040');
    vehicle(ctx, 14, 29, o);
    if (mood === 'bad' && frame % 2) { r(8, 40, 3, 3, '#f8f8f0'); r(4, 36, 4, 4, '#e8e8e0'); r(1, 31, 4, 4, '#d8d8d0'); }
    if (mood === 'great') sparkle(r, frame, [[60, 24], [24, 22]]);
    if (env.event === 'xmas') { r(134, 8, 1, 3, LAMP); r(133, 9, 3, 1, LAMP); for (let i = 0; i < 5; i++) r(130 + (i * 3) % 9, 14 + i * 3, 1, 1, (i + Math.floor(frame / 2)) % 2 ? '#d83838' : LAMP); } // the pine gets a star
    if (env.wet) rain(r, frame, 160, 38);
    decorate(r, env, frame, { prop: [113, 38], snowman: true, fireworks: [[24, 12], [100, 6], [140, 4]], ghost: [46, 8], hearts: [90, 26], sky: 30 });
    if (env.season === 'spring' && !env.event) for (const x of [6, 50, 92, 118]) { r(x, 36, 1, 2, '#38a058'); r(x - 1, 35, 3, 1, x % 4 ? '#f868b0' : '#f8e060'); }
    r(74, 51, 14, 2, '#a07040');
    gusAt(ctx, r, 34, frame, mood, env, { ...o, shadow: '#a07040' });
  }


  // ---- player sprites: put together from the parts picked in the character creator ----
  const P_SKIN = [['#f8dcc0', '#e0b890'], ['#f8c898', '#e0a070'], ['#d8a070', '#b07848'], ['#a86840', '#804828'], ['#704028', '#502818']];
  const P_HAIRC = [['#704028', '#502818'], ['#383850', '#202030'], ['#e8c050', '#b08828'], ['#c85028', '#903018'], ['#b8c0c8', '#808898'], ['#f868b0', '#b04078'], ['#3868d0', '#203c90']];
  const P_SHIRT = [['#d83838', '#982028'], ['#3868d0', '#203c90'], ['#38a058', '#206038'], ['#e0b030', '#a07818'], ['#9058c8', '#603890'], ['#f0f0e8', '#b0b8c0'], ['#505868', '#303040'], ['#e87830', '#a84818']];
  const P_NAMES = {
    skin: ['TONE 1', 'TONE 2', 'TONE 3', 'TONE 4', 'TONE 5'],
    hair: ['BUZZ', 'SHORT', 'LONG', 'MOHAWK', 'CURLY', 'BUN', 'BALD'],
    hair_color: ['BROWN', 'BLACK', 'BLONDE', 'RED', 'GREY', 'PINK', 'BLUE'],
    shirt: ['RED', 'BLUE', 'GREEN', 'GOLD', 'PURPLE', 'WHITE', 'BLACK', 'ORANGE'],
    extra: ['NONE', 'GLASSES', 'SHADES', 'CAP', 'BOW'],
  };
  const P_FACE = [
    '................',
    '.....KKKKKK.....',
    '...KKSSSSSSKK...',
    '..KSSSSSSSSSSK..',
    '..KSSSSSSSSSSK..',
    '.KSSSSSSSSSSSSK.',
    '.KSSSSSSSSSSSSK.',
    '.KSSKKSSSSKKSSK.',
    '.KsSKWSSSSKWSsK.',
    '..KSSSSssSSSSK..',
    '..KSSKSSSSKSSK..',
    '..KSSSKKKKSSSK..',
    '...KSSSSSSSSK...',
    '..KKKSSSSSSKKK..',
    '.KTTtKKKKKKtTTK.',
    '.KTTttttttttTTK.',
  ];
  const P_TOP = { 0: '....KKKKKKKK....', 1: '...KHHHHHHHHK...', 2: '..KHHHHHHHHHHK..', 3: '..KHHHhHHHHhHK..', 4: '..KHHSSSSSSHHK..', 5: '.KHSSSSSSSSSSHK.' };
  const P_HAIR_FACE = [
    { 2: '...KKHHHHHHKK...', 3: '..KHHHHHHHHHHK..', 4: '..KHSSSSSSSSHK..' }, // buzz
    P_TOP, // short
    { ...P_TOP, 5: 'KHHSSSSSSSSSSHHK', 6: 'KHSSSSSSSSSSSSHK', 7: 'KHSSKKSSSSKKSSHK', 8: 'KHsSKWSSSSKWSsHK', 9: 'KHKSSSSssSSSSKHK', 10: 'KHKSSKSSSSKSSKHK', 11: 'KHKSSSKKKKSSSKHK', 12: 'KHHKSSSSSSSSKHHK', 13: '.KKKKSSSSSSKKKK.' }, // long
    { 0: '......KKKK......', 1: '.....KHHHHK.....', 2: '...KKKHHHHKKK...', 3: '..KSSSHhhHSSSK..' }, // mohawk
    { 0: '...KKKKKKKKKK...', 1: '..KHHhHHHhHHHK..', 2: '.KHHHHhHHHHHhHK.', 3: '.KHhHHHHHhHHHHK.', 4: '.KHHHSSSSSSHHHK.', 5: '.KHSSSSSSSSSSHK.', 6: '.KHSSSSSSSSSSHK.' }, // curly
    { ...P_TOP, 0: '.....KHHHHK.....', 1: '...KKHHHHHHKK...' }, // bun
    {}, // bald
  ];
  const P_CAP_FACE = { 0: '....KKKKKKKK....', 1: '...KEEEEEEEEK...', 2: '..KEEEWWWWEEEK..', 3: '..KEEEEEEEEEEK..', 4: '.KKeeeeeeeeeeKK.', 5: '.KKKKKKKKKKKKKK.' };

  const P_BODY = [
    '...KKKKKK...',
    '..KSSSSSSK..',
    '..KSSSSSSK..',
    '..KSKSSKSK..',
    '..KSSSSSSK..',
    '..KSSKKSSK..',
    '...KSSSSK...',
    '.KKTTTTTTKK.',
    'KSKTTTTTTKSK',
    'KSKTTTTTTKSK',
    'KSKttttttKSK',
    '.K.KPPPPK.K.',
    '..KPPPPPPK..',
    '..KPPKKPPK..',
    '..KPK..KPK..',
    '..KPK..KPK..',
    '.KKKK..KKKK.',
  ];
  const P_HAIR_BODY = [
    { 1: '..KHHHHHHK..' },
    { 1: '..KHHHHHHK..', 2: '..KHHHHHHK..' },
    { 1: '..KHHHHHHK..', 2: '.KHHHHHHHHK.', 3: '.KHSKSSKSHK.', 4: '.KHSSSSSSHK.', 5: '.KHSSKKSSHK.', 6: '.KHKSSSSKHK.' },
    { 0: '....KHHK....', 1: '..KKKHHKKK..', 2: '..KSSHHSSK..' },
    { 0: '..KKKKKKKK..', 1: '.KHHHHHHHHK.', 2: '.KHHHHHHHHK.', 3: '.KHSKSSKSHK.' },
    { 0: '....KHHK....', 1: '..KHHHHHHK..', 2: '..KHHHHHHK..' },
    {},
  ];
  // Left arm up, toward Gus: a high five when he waves back.
  const P_WAVE = { 4: 'KKKSSSSSSK..', 5: 'KSKSSKKSSK..', 6: 'KSKKSSSSK...', 7: '.KTTTTTTTKK.', 8: '..KTTTTTTKSK', 9: '..KTTTTTTKSK', 10: '..KttttttKSK', 11: '...KPPPPK.K.' };

  function playerPal(a) {
    const sk = P_SKIN[a.skin] || P_SKIN[1], hc = P_HAIRC[a.hair_color] || P_HAIRC[0], sh = P_SHIRT[a.shirt] || P_SHIRT[0];
    return { K: '#202040', W: '#f8f8f0', S: sk[0], s: sk[1], H: hc[0], h: hc[1], T: sh[0], t: sh[1], E: sh[0], e: sh[1], P: '#505868' };
  }
  /** 16 x 16 portrait of a player. `a` is { skin, hair, hair_color, shirt, extra }. */
  function playerFace(ctx, a, blink) {
    const pal = playerPal(a), r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    let rows = withRows(P_FACE, P_HAIR_FACE[a.hair] || {});
    if (a.extra === 3) rows = withRows(rows, P_CAP_FACE);
    ctx.clearRect(0, 0, 16, 16);
    grid(ctx, rows, 0, 0, pal);
    if (blink) { r(4, 7, 2, 1, pal.S); r(10, 7, 2, 1, pal.S); r(4, 8, 2, 1, pal.K); r(10, 8, 2, 1, pal.K); }
    if (a.extra === 1) { for (const x of [3, 9]) { r(x, 6, 4, 1, pal.K); r(x, 9, 4, 1, pal.K); r(x, 7, 1, 2, pal.K); r(x + 3, 7, 1, 2, pal.K); } r(7, 7, 2, 1, pal.K); }
    if (a.extra === 2) { r(3, 7, 4, 2, pal.K); r(9, 7, 4, 2, pal.K); r(2, 7, 12, 1, pal.K); r(4, 7, 1, 1, '#8890a0'); r(10, 7, 1, 1, '#8890a0'); }
    if (a.extra === 4) { r(9, 0, 2, 3, pal.E); r(12, 0, 2, 3, pal.E); r(11, 1, 1, 1, pal.e); }
  }
  /** 12 x 17 standing figure for the scenes. */
  function playerBody(ctx, a, x, y, wave) {
    const pal = playerPal(a), r = (px, py, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x + px, y + py, w, h); };
    let rows = withRows(P_BODY, P_HAIR_BODY[a.hair] || {});
    if (a.extra === 3) rows = withRows(rows, { 0: '...KKKKKK...', 1: '..KEEEEEEK..', 2: '.KKKKKKKKKK.' });
    if (wave) rows = withRows(rows, P_WAVE);
    grid(ctx, rows, x, y, pal);
    if (a.extra === 1) r(3, 3, 6, 1, '#404858');
    if (a.extra === 2) r(3, 3, 6, 1, pal.K);
    if (a.extra === 4) { r(7, 0, 1, 2, pal.E); r(9, 0, 1, 2, pal.E); r(8, 0, 1, 1, pal.e); }
  }
  const randomLook = () => Object.fromEntries(Object.entries(P_NAMES).map(([k, v]) => [k, Math.floor(Math.random() * v.length)]));

  /** frame: idle | talk | blink. mood: idle | happy | worried | think. */
  function face(ctx, frame, mood, envOpts) {
    const pal = outfit(envFor(envOpts));
    crewFace(ctx, crewId, frame, mood, pal);
    if (pal.pom) { ctx.fillStyle = pal.pom; ctx.fillRect(12, 0, 3, 3); }
  }

  const crew = { face: (ctx, id) => crewFace(ctx, id), set(id) { crewId = CREW[id] ? id : 'gus'; }, get id() { return crewId; }, NAMES: Object.fromEntries(Object.entries(CREW).map(([k, m]) => [k, m.name])) };
  return { scene, face, crew, acts: actsFor, plainCar, VISIT_LEN, visitors: () => ['driver', 'neighbor', ...Object.keys(CREW).filter((id) => id !== crewId)], vehicle, thumb, env: envFor, STYLES, PAINT, PAINT_NAMES, player: { face: playerFace, body: playerBody, NAMES: P_NAMES, random: randomLook } };
})();
