// Dev tool: node tools/shots.mjs — retakes the landing-page pictures from real map data (centre of Helsinki).
// Needs `npm i puppeteer-core`, Chrome, and a local server on PORT (default 8080).
// The app runs as usual; its map requests are answered with the extract in test/data and level ground.
import puppeteer from 'puppeteer-core';
import { deflateSync, crc32 } from 'node:zlib';
import { helsinki } from './place.mjs';

const PORT = process.env.PORT || 8080, base = `http://localhost:${PORT}`;
const out = process.env.OUT || new URL('../landing/shots/', import.meta.url).pathname;
const osm = JSON.stringify({ version: 0.6, ...helsinki() });
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
const flat = (() => {                                // a terrarium tile, 5 m everywhere
  const raw = Buffer.alloc(256 * (1 + 256 * 3)), head = Buffer.from([0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0]);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) raw.set([128, 5, 0], y * 769 + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
})();
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ready = (page) => page.waitForFunction(() => { const p = window.__plastico; return p && p.state.model && !p.state.busy && !p.state.stale; }, { timeout: 240000 });

/** One picture: `center` lon, lat and `size` metres; `step` 2 or 3; `view` turn, tilt, zoom of the camera. */
async function app(file, { center, size, step = 2, view, lang = 'it', w = 1440, h = 900, clip, bare }) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('  page error:', e.message.slice(0, 200)));
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = r.url(), headers = { 'Access-Control-Allow-Origin': '*' };
    if (/^(blob|data):|localhost/.test(u)) return r.continue();
    if (u.includes('interpreter')) return r.respond({ status: 200, headers, contentType: 'application/json', body: osm });
    if (u.includes('terrarium')) return r.respond({ status: 200, headers, contentType: 'image/png', body: flat });
    return r.abort();
  });
  await page.goto(`${base}/app/?map=blank&lang=${lang}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__plastico && window.__plastico.map && window.__plastico.map.loaded(), { timeout: 60000 });
  await page.evaluate(async (c, size) => {
    const { map, state } = window.__plastico;
    for (let i = 0; i < 3; i++) {
      map.jumpTo({ center: c }); await new Promise((r) => setTimeout(r, 300));
      const b = state.bbox, width = (b.e - b.w) * 111320 * Math.cos(c[1] * Math.PI / 180);
      map.jumpTo({ zoom: map.getZoom() + Math.log2(width / size) }); await new Promise((r) => setTimeout(r, 300));
    }
    const photo = document.getElementById('photo'); if (photo && photo.checked) photo.click();   // no photo in the extract
  }, center, size);
  await page.click('#next'); await sleep(600); await ready(page);
  if (step === 3) { await page.click('#next'); await sleep(600); await ready(page); }
  if (bare) await page.evaluate(() => { for (const s of ['.viewTools', '#readout', '#status', '#tip']) document.querySelector(s).style.display = 'none'; });
  await page.evaluate((v) => window.__plastico.preview.fit(...v), view);
  await sleep(1500);
  await page.screenshot({ path: out + file, type: 'webp', quality: 90, clip });
  await page.close();
  console.log('  ' + file);
}
const only = process.argv[2], stage = { w: 1600, h: 800, clip: { x: 112, y: 68, width: 1050, height: 700 }, bare: true };
const todo = [
  ...['it', 'en'].flatMap((lang) => [
    [`step2-${lang}.webp`, { center: [24.9445, 60.1705], size: 600, view: [-38, 34, 1.5], lang }],
    [`step3-${lang}.webp`, { center: [24.9445, 60.1705], size: 600, view: [-20, 52, 1.6], lang, step: 3 }]]),
  ['scale-a.webp', { ...stage, center: [24.9465, 60.1680], size: 200, view: [-52, 24, 1.2] }],
  ['scale-b.webp', { ...stage, center: [24.9445, 60.1705], size: 900, view: [-34, 32, 1.4] }],
];
for (const [file, opts] of todo) if (!only || file.includes(only)) await app(file, opts);

if (!only || only === 'og') {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
  await page.goto(`${base}/?lang=it`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__hero, { timeout: 60000 });
  await sleep(1500);
  await page.screenshot({ path: out + 'og.jpg', type: 'jpeg', quality: 88 });
  console.log('  og.jpg');
}
await browser.close();
