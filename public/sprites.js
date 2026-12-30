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

  // Side view of a compact SUV facing right. 52 x 23 px.
  const CAR_ROWS = [
    [10, 36], [9, 37], [8, 38], [8, 39], [7, 40], [7, 41], [7, 42], [6, 43],
    [2, 50], [1, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [0, 51], [1, 51], [2, 50],
  ];
  function car(ctx, x, y, color) {
    const [body, shade] = PAINT[color] || PAINT.red;
    const W = 52, H = 23;
    const cells = Array.from({ length: H }, () => new Array(W).fill(null));
    CAR_ROWS.forEach(([l, r], j) => {
      for (let i = l; i <= r; i++) cells[j][i] = j >= 14 ? shade : body;
    });
    // glass with two pillars
    for (let j = 2; j <= 6; j++) {
      const [l, r] = CAR_ROWS[j];
      for (let i = l + 2; i <= r - 2; i++) if (i !== 20 && i !== 21 && i !== 31 && i !== 32) cells[j][i] = j === 2 ? '#d8f0f8' : '#88c8e8';
    }
    // lights, door handles
    cells[10][50] = cells[11][50] = cells[10][49] = '#f8e060';
    cells[10][1] = cells[11][1] = cells[10][2] = '#f84848';
    cells[9][17] = cells[9][18] = cells[9][28] = cells[9][29] = PAL.K;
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

  // The garage: wall, floor, a few props, the car and Gus.
  function scene(ctx, { color, frame = 0, mood = 'ok', showCar = true }) {
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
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
      car(ctx, 14, 29, color);
      if (mood === 'bad' && frame % 2) { r(8, 40, 3, 3, '#f8f8f0'); r(4, 36, 4, 4, '#e8e8e0'); r(1, 31, 4, 4, '#d8d8d0'); } // exhaust puffs
      if (mood === 'great' && frame % 2) { r(60, 27, 1, 5, '#f8f8f0'); r(58, 29, 5, 1, '#f8f8f0'); r(22, 24, 1, 3, '#f8f8f0'); r(21, 25, 3, 1, '#f8f8f0'); } // sparkle
    }
    const gy = 34 + (frame % 2);
    r(74, 51, 14, 2, '#687080');
    grid(ctx, GUS_BODY, 75, gy);
    if (mood === 'bad') { r(80, gy - 9, 2, 5, '#d83030'); r(80, gy - 3, 2, 2, '#d83030'); } // "!"
  }

  function face(ctx, frame) {
    ctx.clearRect(0, 0, 16, 16);
    grid(ctx, FACE[frame] || FACE.idle, 0, 0);
  }

  return { scene, face, car, PAINT };
})();
