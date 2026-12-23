// Dev tool: node tools/shots.mjs — retakes the landing-page pictures from the demo town.
// Needs `npm i puppeteer-core`, Chrome, and a local server on PORT (default 8080).
import puppeteer from 'puppeteer-core';

const PORT = process.env.PORT || 8080, base = `http://localhost:${PORT}`;
const out = new URL('../landing/shots/', import.meta.url).pathname;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ready = (page) => page.waitForFunction(() => window.__plastico && window.__plastico.state.model && !window.__plastico.state.busy && !window.__plastico.state.stale, { timeout: 240000 });

async function app(query, file, { w = 1440, h = 900, clip, run = [], type = 'webp' } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('  page error:', e.message.slice(0, 200)));
  await page.goto(`${base}/app/?demo&${query}`, { waitUntil: 'load' });
  await ready(page);
  for (const js of run) { await page.evaluate(js); await sleep(900); await ready(page); }
  await sleep(1200);
  await page.screenshot({ path: out + file, type, quality: type === 'png' ? undefined : 90, clip });
  await page.close();
  console.log('  ' + file);
}
const bare = "for (const s of ['.viewTools', '#readout', '#status']) document.querySelector(s).style.display = 'none'";

for (const lang of ['it', 'en']) {
  const town = `size=380&center=120,40&vehicles&lang=${lang}`;
  await app(`${town}&step=2`, `step2-${lang}.webp`, { run: ['window.__plastico.preview.fit(-38, 34, 1.75)'] });
  await app(`${town}&step=3`, `step3-${lang}.webp`, { run: ['window.__plastico.preview.fit(-40, 30, 1.5)'] });
  await app(`${town}&step=4`, `step4-${lang}.webp`, { run: ["document.querySelector('[data-bg=sky]').click()", "document.getElementById('sunEl').value = 24; document.getElementById('sunEl').dispatchEvent(new Event('input'))", 'window.__plastico.preview.fit(-62, 16, 1.25)'] });
  await app(`${town}&step=5`, `step5-${lang}.webp`, { run: ['window.__plastico.preview.fit(-20, 52, 1.9)'] });
}
const stage = { w: 1600, h: 800, clip: { x: 0, y: 0, width: 1200, height: 800 } };
await app('size=190&center=40,0&vehicles&step=3', 'scale-a.webp', { ...stage, run: [bare, 'window.__plastico.preview.fit(-52, 22, 1.2)'] });
await app('size=900&center=20,40&step=3', 'scale-b.webp', { ...stage, run: [bare, 'window.__plastico.preview.fit(-34, 32, 1.45)'] });
await app('size=12000&k=8&center=0,40&step=3', 'scale-c.webp', { ...stage, run: [bare,
  "window.__plastico.state.params.layers.terrain.colors = ['#d8d2c2', '#b9a98a', '#8c7a5e']; window.__plastico.state.stale = true; window.__plastico.generate()",
  'window.__plastico.preview.fit(-30, 30, 1.5)'] });

const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
await page.goto(`${base}/?lang=it`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__hero, { timeout: 60000 });
await sleep(1500);
await page.screenshot({ path: out + 'og.jpg', type: 'jpeg', quality: 88 });
console.log('  og.jpg');
await browser.close();
