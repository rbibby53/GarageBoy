'use strict';
// Draws the app icons and the link-preview card into public/, from the app's own sprites and font.
// Needs Playwright (not a dependency of the app):  node dev/make-icons.js
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const PUBLIC = path.join(__dirname, '..', 'public');
const font = fs.readFileSync(path.join(PUBLIC, 'fonts', 'press-start-2p.woff2')).toString('base64');
const sprites = fs.readFileSync(path.join(PUBLIC, 'sprites.js'), 'utf8');
const icon = fs.readFileSync(path.join(PUBLIC, 'icon.svg'), 'utf8');
const iconUrl = 'data:image/svg+xml;base64,' + Buffer.from(icon).toString('base64');
const PURPLE = '#5a3fa0', INK = '#202040', CREAM = '#f8f0d8';

// The 16 x 16 icon, scaled up with hard pixel edges. `inset` leaves room for a mask (Android's adaptive icons).
const iconPage = (size, inset = 0) => `<body style="margin:0;background:${PURPLE}">
  <img src="${iconUrl}" style="display:block;width:${size - 2 * inset}px;height:${size - 2 * inset}px;margin:${inset}px;image-rendering:pixelated"></body>`;

// The card shown when the link is sent in a message: 1200 x 630, the size chat apps and social sites expect.
const cardPage = `<style>
  @font-face { font-family: PS2P; src: url(data:font/woff2;base64,${font}); }
  body { margin: 0; width: 1200px; height: 630px; background: ${PURPLE}; font-family: PS2P; color: ${CREAM}; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  h1 { margin: 0 0 30px; font-size: 76px; font-weight: normal; letter-spacing: 4px; text-shadow: 6px 6px 0 ${INK}; }
  canvas { width: 960px; height: 336px; image-rendering: pixelated; border: 10px solid ${INK}; box-shadow: 10px 10px 0 rgba(0,0,0,.35); }
  p { margin: 34px 0 0; font-size: 26px; letter-spacing: 2px; }
</style>
<h1>GARAGEBOY</h1>
<canvas id="c" width="160" height="56"></canvas>
<p>CAR MAINTENANCE QUEST</p>`;

(async () => {
  const browser = await chromium.launch();
  const shot = async (name, width, height, html, after) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html);
    if (after) await after(page);
    await page.screenshot({ path: path.join(PUBLIC, name) });
    await page.close();
    console.log(`${name}  ${width} x ${height}`);
  };
  await shot('apple-touch-icon.png', 180, 180, iconPage(180));
  await shot('icon-192.png', 192, 192, iconPage(192));
  await shot('icon-512.png', 512, 512, iconPage(512));
  await shot('icon-maskable-512.png', 512, 512, iconPage(512, 56));
  await shot('favicon-32.png', 32, 32, iconPage(32));
  await shot('og.png', 1200, 630, cardPage, async (page) => {
    await page.addScriptTag({ content: sprites });
    await page.evaluate(async () => {
      await document.fonts.ready;
      // A fixed date and time, so the card does not pick up tonight's sky or a holiday.
      window.Sprites.scene(document.getElementById('c').getContext('2d'), { color: 'red', style: 'suv', type: 'car', frame: 0, mood: 'great', showCar: true, level: 5, month: 6, day: 14, year: 2025, hour: 13 });
    });
  });
  await browser.close();
})();
