// The shelf and the living view: saved models to look at, with what moves over the place right now, and to print.
import { Preview } from './preview.js';
import { Live } from './live.js';
import { listShelf, saveShelf, loadShelf, removeShelf, renameShelf } from './shelf.js';
import { toUsdz, lightened } from './core/usdz.js';
import { gather } from './core/export.js';
import { isApp, netFetch, openAR, tap } from './bridge.js';
import { t, getLang } from './i18n.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const PREFS = 'plastico.live', DEFAULT = { planes: true, transit: true, boats: true, traffic: true, weather: true };
const prefs = () => { try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(PREFS)) }; } catch { return { ...DEFAULT }; } };
const num = (v) => v.toLocaleString(getLang());
const WEATHER = [[0, 'w_clear'], [2, 'w_few'], [3, 'w_cloudy'], [48, 'w_fog'], [57, 'w_drizzle'], [67, 'w_rain'], [77, 'w_snow'], [82, 'w_rain'], [86, 'w_snow'], [99, 'w_storm']];

let host = null, open = null;      // open: { item, model, pv, live }
if (new URLSearchParams(location.search).has('map')) window.__vivo = { get live() { return open && open.live; } };     // for the tests

/** host: { state, preview(), exportModel(model, off, fmt, name, say), printerLine(), colourFormat() } */
export function initVivo(h) {
  host = h;
  $('openShelf').addEventListener('click', showShelf);
  $('shelfClose').addEventListener('click', () => { $('shelf').hidden = true; });
  $('shelfNew').addEventListener('click', () => { $('shelf').hidden = true; });
  $('saveShelf').addEventListener('click', saveCurrent);
  $('liveBack').addEventListener('click', () => { closeLive(); showShelf(); });
  $('liveClock').addEventListener('click', () => sheet('liveTime'));
  $('liveMore').addEventListener('click', () => sheet('liveMenu'));
  $('livePrint').addEventListener('click', () => { $('printFor').textContent = host.printerLine(); $('printSay').textContent = ''; sheet('livePrintSheet'); });
  $('liveAR').addEventListener('click', showAR);
  for (const b of document.querySelectorAll('#live [data-close]')) b.addEventListener('click', () => sheet(null));
  $('timeRange').addEventListener('input', () => { const d = new Date(); d.setHours(0, Number($('timeRange').value), 0, 0); open.live.setTime(d); });
  $('timeNow').addEventListener('click', () => { open.live.setTime(null); sheet(null); });
  for (const b of document.querySelectorAll('#livePrintSheet [data-fmt]')) b.addEventListener('click', () => host.exportModel(open.model, new Set(open.item.off || []), b.dataset.fmt === 'colour' ? host.colourFormat() : 'solid', open.item.name, (m) => { $('printSay').textContent = m; }));
  for (const c of document.querySelectorAll('#liveMenu input[data-on]')) c.addEventListener('change', () => { const p = prefs(); p[c.dataset.on] = c.checked; localStorage.setItem(PREFS, JSON.stringify(p)); restart(); });
  $('aisUrl').addEventListener('change', () => { const v = $('aisUrl').value.trim(); if (v) localStorage.setItem('plastico.ais', v); else localStorage.removeItem('plastico.ais'); restart(); });
  $('liveRename').addEventListener('click', async () => { const name = (prompt(t('renameAsk'), open.item.name) || '').trim(); if (!name) return; open.item.name = name; await renameShelf(open.item.id, name); $('liveName').textContent = name; });
  $('liveDelete').addEventListener('click', async () => { if (!confirm(t('deleteAsk', { name: open.item.name }))) return; const id = open.item.id; closeLive(); await removeShelf(id); showShelf(); });
  document.addEventListener('visibilitychange', () => { if (open && !document.hidden) open.live.applyLight(); });
  countShelf().then((n) => { if (n && (isApp || new URLSearchParams(location.search).has('shelf'))) showShelf(); });
}
async function countShelf() { const n = (await listShelf()).length; $('shelfCount').textContent = n || ''; $('shelfCount').hidden = !n; return n; }

// ---- the shelf -------------------------------------------------------------------
export async function showShelf() {
  const list = await listShelf(), ul = $('shelfList');
  $('shelf').hidden = false; $('shelfEmpty').hidden = list.length > 0; countShelf();
  ul.replaceChildren(...list.map((it) => {
    const when = new Date(it.time).toLocaleDateString(getLang(), { day: 'numeric', month: 'short', year: 'numeric' });
    const b = el('button', { type: 'button', className: 'shelfCard' }, el('img', { src: it.thumb, alt: '' }), el('b', { textContent: it.name }), el('span', { textContent: `1:${num(Math.round(it.scale))} · ${Math.round(it.widthMm)} × ${Math.round(it.heightMm)} mm · ${when}` }));
    b.addEventListener('click', () => openLive(it.id));
    return el('li', {}, b);
  }));
}

async function placeName(bbox) {
  const lat = (bbox.s + bbox.n) / 2, lon = (bbox.w + bbox.e) / 2;
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lon=${lon.toFixed(5)}&lat=${lat.toFixed(5)}&lang=${getLang() === 'en' ? 'en' : 'default'}`, { signal: AbortSignal.timeout(4000) });
    const p = (await r.json()).features[0].properties, near = p.district || p.locality || p.street || p.name, town = p.city || p.town || p.village || p.county;
    const name = [near, town].filter((v, i, a) => v && a.indexOf(v) === i).join(', '); if (name) return name;
  } catch { /* the coordinates will do */ }
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}
function thumbOf(canvas) {
  const out = document.createElement('canvas'), w = 640, h = 480, k = Math.max(w / canvas.width, h / canvas.height); out.width = w; out.height = h;
  out.getContext('2d').drawImage(canvas, (w - canvas.width * k) / 2, (h - canvas.height * k) / 2, canvas.width * k, canvas.height * k);
  return out.toDataURL('image/jpeg', 0.82);
}
async function saveCurrent() {
  const st = host.state, m = st.model, pv = host.preview(); if (!m || !pv) return;
  const say = $('saveSay'); say.textContent = t('saving'); $('saveShelf').disabled = true;
  try {
    pv.render();
    const off = Object.entries(st.params.layers).filter(([, L]) => !L.on).map(([id]) => id), bbox = { ...st.bbox };
    const item = { id: Date.now().toString(36), name: await placeName(bbox), time: Date.now(), bbox, scale: m.info.scale, widthMm: m.info.widthMm, heightMm: m.info.heightMm, thumb: thumbOf(pv.renderer.domElement), off };
    await saveShelf(item, { layers: m.layers.map((l) => ({ id: l.id, k: l.k, key: l.key, name: l.name, color: l.color, positions: l.positions, indices: l.indices, glassFrom: l.glassFrom })), info: m.info });
    say.textContent = ''; tap(); countShelf(); await openLive(item.id);
  } catch (err) { say.textContent = t('saveFailed') + ' ' + String(err.message || err); }
  $('saveShelf').disabled = false;
}

// ---- the living view --------------------------------------------------------------
async function openLive(id) {
  const got = await loadShelf(id); if (!got) return;
  closeLive(); $('shelf').hidden = true; $('live').hidden = false; sheet(null); pick(null);
  const off = new Set(got.item.off || []), layers = got.model.layers.filter((l) => !off.has(l.id));
  const pv = new Preview($('liveView'), { interactive: true, moving: false });
  pv.setLayers(layers, got.model.info); pv.fit(-28, 30, 2.1);
  open = { item: got.item, model: got.model, pv };
  $('liveName').textContent = got.item.name; $('liveScale').textContent = `1:${num(Math.round(got.item.scale))}`;
  $('liveAR').hidden = false;
  const p = prefs(); for (const c of document.querySelectorAll('#liveMenu input[data-on]')) c.checked = p[c.dataset.on];
  $('aisUrl').value = localStorage.getItem('plastico.ais') || '';
  const now = new Date(); $('timeRange').value = now.getHours() * 60 + now.getMinutes();
  start();
}
function start() {
  open.live = new Live(open.pv, open.model, { bbox: open.item.bbox, fetch: netFetch, ais: localStorage.getItem('plastico.ais') || '', on: prefs(), onStatus: status, onPick: pick });
  open.live.start();
}
function restart() { if (!open) return; const when = open.live.when; open.live.stop(); start(); if (when) open.live.setTime(when); }
function closeLive() {
  if (!open) return;
  open.live.stop(); open.pv.dispose(); open = null; $('live').hidden = true; $('live').classList.remove('night');
}
function sheet(id) { for (const s of document.querySelectorAll('#live .liveSheet')) s.hidden = s.id !== id; }

function status(s) {
  const hm = s.time.toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });
  $('liveClock').textContent = s.live ? t('timeNowIs', { t: hm }) : hm;
  $('live').classList.toggle('night', s.dayness < 0.45);
  const w = s.weather, wx = $('liveWeather'); wx.hidden = !w;
  if (w) wx.textContent = `${Math.round(w.temp)}° · ${t((WEATHER.find(([c]) => w.code <= c) || WEATHER[0])[1])}` + (s.live ? '' : ' ' + t('weatherNow'));
  $('timeSun').textContent = s.sun.el > 0 ? t('sunUp', { el: Math.round(s.sun.el) }) : t('sunDown');
  const rows = [], row = (kind, text) => rows.push(el('li', { className: 'k-' + kind }, el('i'), text));
  const p = prefs();
  if (p.planes) { if (s.planes === null) row('none', t('s_planesNone')); else if (s.planes !== undefined) row('live', t('s_planes', { n: s.planes, m: s.planesNear }) + ' · adsb.lol'); }
  if (p.transit && s.feed) row(s.transit === null ? 'none' : 'live', s.transit === null ? t('s_transitNone', { by: s.feed }) : t('s_transit', { n: s.transit }) + ' · ' + s.feed);
  if (p.boats && s.boats) row(s.boatsLive ? 'live' : 'route', t(s.boatsLive ? 's_boatsLive' : 's_boatsRoute', { n: s.boats }));
  const sim = [p.traffic && s.cars ? t('s_cars', { n: s.cars }) : '', p.transit && s.trams ? t('s_trams', { n: s.trams }) : '', p.transit && s.trains ? t('s_trains', { n: s.trains }) : ''].filter(Boolean);
  if (sim.length) row('sim', t('simulated') + ': ' + sim.join(', '));
  $('liveSources').replaceChildren(...rows);
}
function pick(card) {
  const box = $('liveCard'); box.hidden = !card; if (!card) return;
  tap();
  const tag = { live: t('tagLive', { by: card.by || '' }), route: t('tagRoute'), sim: t('tagSim') }[card.source];
  const text = t('c_' + card.key, card.vars || {}).split('|').map((s) => s.trim()).filter((s) => s && !/^[·,\s]*$/.test(s));
  box.replaceChildren(el('b', { textContent: card.title || text.shift() || '' }), ...text.map((s) => el('span', { textContent: s })), ...(card.far ? [el('span', { textContent: t('c_far', card.vars) })] : []), el('em', { className: 'k-' + card.source, textContent: tag }));
}

async function showAR() {
  const b = $('liveAR'); b.disabled = true; $('arSay').textContent = t('arMaking'); $('arSay').hidden = false;
  await new Promise((r) => setTimeout(r, 40));
  try {
    const off = new Set(open.item.off || []);
    await openAR(toUsdz(lightened(gather(open.model.layers.filter((l) => !off.has(l.id)))), 'Plastico'), open.item.name.replace(/[^\p{L}\p{N} ._-]+/gu, '-'));
    $('arSay').hidden = true;
  } catch (err) { $('arSay').textContent = String(err.message || err); }
  b.disabled = false;
}
