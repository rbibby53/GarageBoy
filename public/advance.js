/* GarageBoy Advance: the same pixel art, drawn at twice the resolution with shading.
   Wraps the sprite renderer, so every vehicle, scene, outfit and holiday gets it without being redrawn. */
window.GBAdvance = (() => {
  let on = false;
  const same = (d, a, b) => d[a] === d[b] && d[a + 1] === d[b + 1] && d[a + 2] === d[b + 2] && d[a + 3] === d[b + 3];

  // Scale2x: doubles the picture and rounds off the stair steps.
  function double(src) {
    const { width: w, height: h, data: s } = src, out = new ImageData(w * 2, h * 2), o = out.data;
    const at = (x, y) => 4 * (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x)));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const P = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
      const pick = [P, P, P, P];
      if (same(s, C, A) && !same(s, C, D) && !same(s, A, B)) pick[0] = A;
      if (same(s, A, B) && !same(s, A, C) && !same(s, B, D)) pick[1] = B;
      if (same(s, D, C) && !same(s, D, B) && !same(s, C, A)) pick[2] = C;
      if (same(s, B, D) && !same(s, B, A) && !same(s, D, C)) pick[3] = D;
      for (let k = 0; k < 4; k++) {
        const t = 4 * ((y * 2 + (k >> 1)) * w * 2 + x * 2 + (k & 1)), q = pick[k];
        o[t] = s[q]; o[t + 1] = s[q + 1]; o[t + 2] = s[q + 2]; o[t + 3] = s[q + 3];
      }
    }
    return out;
  }

  // Light from above. Each patch of flat colour gets a lit top edge and a shaded foot;
  // colours that cover a lot of a scene (wall, floor, sky) get one banded gradient instead.
  function shade(img, isScene) {
    const { width: w, height: h, data: d } = img, out = new ImageData(new Uint8ClampedArray(d), w, h), o = out.data;
    const key = (i) => (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    const count = new Map();
    if (isScene) for (let i = 0; i < d.length; i += 4) count.set(key(i), (count.get(key(i)) || 0) + 1);
    const mul = (i, k) => { o[i] = d[i] * k; o[i + 1] = d[i + 1] * k; o[i + 2] = d[i + 2] * k; };
    for (let x = 0; x < w; x++) for (let y = 0; y < h;) {
      let e = y;
      while (e + 1 < h && same(d, 4 * (e * w + x), 4 * ((e + 1) * w + x))) e++;
      const len = e - y + 1, i0 = 4 * (y * w + x);
      if (d[i0 + 3] && d[i0] + d[i0 + 1] + d[i0 + 2] >= 150) { // outlines and other darks stay as drawn
        if (isScene && count.get(key(i0)) > w * h * 0.04) {
          for (let j = y; j <= e; j++) { // four bands down the picture, dithered where they meet
            const f = j / h * 4, band = Math.floor(f) + ((f % 1) > 0.82 && (x + j) % 2 ? 1 : 0);
            mul(4 * (j * w + x), 1.07 - 0.045 * band);
          }
        } else if (len >= 3) {
          const edge = len >= 8 ? 2 : 1;
          for (let j = y; j <= e; j++) {
            const top = j - y, foot = e - j, i = 4 * (j * w + x);
            if (top < edge) mul(i, 1.16);
            else if (top === edge && len >= 8 && (x + j) % 2) mul(i, 1.08);
            else if (foot < edge) mul(i, 0.84);
            else if (foot === edge && len >= 8 && (x + j) % 2) mul(i, 0.92);
          }
        }
      }
      y = e + 1;
    }
    for (let i = 0; i < o.length; i += 4) { // a little more colour, like the brighter palettes of the time
      const g = (o[i] + o[i + 1] + o[i + 2]) / 3;
      for (let c = 0; c < 3; c++) o[i + c] = g + (o[i + c] - g) * 1.14;
    }
    return out;
  }

  // Draw with the original renderer on a canvas of the original size, then put the worked-up picture on the real one.
  function wrap(owner, name, isScene, takesCanvas) {
    const orig = owner[name];
    owner[name] = function (target, ...rest) {
      const cv = takesCanvas ? target : target.canvas;
      if (!cv.gbBase) cv.gbBase = [cv.width, cv.height];
      const [w, h] = cv.gbBase;
      if (!on) {
        if (cv.width !== w) { cv.width = w; cv.height = h; }
        return orig.call(this, target, ...rest);
      }
      // One scratch canvas per target, kept between frames: the scene is redrawn several times a second.
      const off = cv.gbOff || (cv.gbOff = Object.assign(document.createElement('canvas'), { width: w, height: h }));
      const octx = off.getContext('2d', { willReadFrequently: true });
      octx.clearRect(0, 0, w, h);
      const out = orig.call(this, takesCanvas ? off : octx, ...rest);
      if (cv.width !== w * 2) { cv.width = w * 2; cv.height = h * 2; }
      cv.getContext('2d').putImageData(shade(double(octx.getImageData(0, 0, w, h)), isScene), 0, 0);
      return out;
    };
  }

  function install(sprites) {
    wrap(sprites, 'scene', true);
    wrap(sprites, 'face', false);
    wrap(sprites, 'thumb', false, true);
    wrap(sprites.player, 'face', false);
    wrap(sprites.player, 'body', false);
  }
  return { install, set(v) { on = !!v; }, get on() { return on; } };
})();
window.GBAdvance.install(window.Sprites);
