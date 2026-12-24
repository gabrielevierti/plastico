import { setLang, getLang, t } from './i18n.js';
import { makeProjection, pointInRing } from './core/geo.js';
import { DEFAULTS, LAYER_ORDER, MAX_COLORS, detailFor, fineness, DETAIL_FACTORS } from './core/build.js';
import { nearestColor } from './core/osm.js';
import { printAdvice, widestFit, fitsBed } from './core/advice.js';
import { FDM, RESIN, CUSTOM, printerBy } from './core/printers.js';
import { SketchTable } from './sketch.js';
import { initVivo } from './vivo.js';
import { shareFile } from './bridge.js';
import { loadOsm, saveOsm, forgetOsm, padded } from './store.js';
import { write3mf, writeStl, writeStlZip, filamentPlan, gather } from './core/export.js';
import { fetchOsm, fetchDem, fetchAerial, searchPlace, tierFor, LIMITS } from './data.js';
import { outlineFromFile, simplifyRing, simplifyPath } from './stencil.js';
import { Preview } from './preview.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]); return e; };
const QUERY = new URLSearchParams(location.search);
const WIDEST = 400;
const UI_LAYERS = ['terrain', 'buildings', 'roofs', 'roads', 'markings', 'paths', 'rails', 'green', 'trees', 'water', 'rivers', 'sea', 'urban', 'barriers', 'vehicles', 'furniture', 'boats', 'ferries'];
const CITY_ONLY = new Set(['buildings', 'roofs', 'trees', 'vehicles', 'barriers', 'markings', 'furniture', 'boats']);
const NEEDS = { trees: ['trees', 0.2], markings: ['markings', 0.33], vehicles: ['vehicles', 0.45], barriers: ['barriers', 0.4], furniture: ['furniture', 0.9], boats: ['boats', 0.1] };
const HINTS = new Set(['terrain', 'buildings', 'roofs', 'roads', 'markings', 'paths', 'rails', 'green', 'trees', 'water', 'urban', 'vehicles', 'barriers', 'furniture', 'boats', 'ferries']);
const SPARE = {
  terrain: ['#b9a98a', '#8c7a5e', '#6e6253'], buildings: ['#c9705a', '#f0efe9', '#b9b6ae', '#d9ab72'], roofs: ['#6f7378', '#7fa596', '#b5553a'],
  green: ['#5f8f5a', '#9dbf86'], trees: ['#3f6b45', '#4f7f4a'], vehicles: ['#b33a2e', '#e5b83b', '#3d5f8f'], rails: ['#8a7b68'], barriers: ['#8a7b68', '#4e6446'],
};
// Ready-made palettes sized for the filaments you actually have.
const GROUND = '#ddd8cb', DARK = '#6f7070', BLUE = '#7b9cac', LEAF = '#83966f', WHITE = '#ece9e1', SAND = '#dfd8ca', CLAY = '#99614c', MONO = '#e6e2d9';
const RAISE = Object.fromEntries(Object.entries(DEFAULTS.layers).filter(([, L]) => L.raise !== undefined).map(([id, L]) => [id, L.raise]));
// with one colour, height is the only thing that tells the layers apart
const RAISE_MONO = { ...RAISE, urban: 0.4, green: 0.6, rivers: -0.7, roads: -0.4, paths: 0.2 };
const PRESETS = {
  one: () => Object.fromEntries(LAYER_ORDER.map((id) => [id, [MONO]])),
  four: (wet) => ({ terrain: [GROUND], urban: [WHITE], paths: [GROUND], roads: [GROUND], markings: [WHITE], rails: [WHITE], buildings: [WHITE], roofs: [CLAY, WHITE],
    green: [LEAF], trees: [LEAF], water: [BLUE], rivers: [BLUE], sea: [BLUE], vehicles: [WHITE], barriers: [WHITE, WHITE, LEAF], furniture: [DARK], boats: [WHITE], ferries: [WHITE] }),
  eight: () => ({ terrain: [GROUND], urban: [SAND], paths: ['#b5b3ac'], roads: [DARK], markings: [SAND], rails: ['#b5b3ac'], buildings: [SAND], roofs: [CLAY, '#b5b3ac'],
    green: ['#9ca685'], trees: ['#5f7752'], water: [BLUE], rivers: [BLUE], sea: [BLUE], vehicles: [SAND, DARK], barriers: [DARK, SAND, '#5f7752'], furniture: [DARK], boats: [SAND, CLAY], ferries: [SAND] }),
  full: () => Object.fromEntries(Object.entries(DEFAULTS.layers).map(([id, L]) => [id, L.colors.slice()])),
};
// Four starting points: colours first, then the few settings that make the difference.
const NEUTRAL = { ...PRESETS.full(), terrain: ['#ddd8cb'], urban: ['#cdc5b8'], green: ['#8b9670', '#66774f'], water: ['#4f7c8c'], rivers: ['#4f7c8c'], sea: ['#43707f'], roads: ['#6b6a66'], paths: ['#c9c4b9'],
  buildings: ['#e8e3d8', '#d9d1c2', '#cbc6bc'], roofs: ['#8f5340', '#a5a29a', '#d6d2c8', '#5f6062'], trees: ['#53683f', '#3c5133', '#5b4a3a'] };
const CARD = '#f1efe9', FELT = '#dcdad3', LEAD = '#a9aaa7';
const LOOKS = {
  plastico: { colors: () => PRESETS.full(), facade: 'floors', off: [], dots: ['#e3c79a', '#ae6148', '#626c70', '#86a169', '#5a9ab2'] },
  real: { colors: () => NEUTRAL, facade: 'floors', off: [], tones: true, dots: ['#d9d1c2', '#8f5340', '#6b6a66', '#5c6f45', '#3f6876'] },
  studio: { colors: () => ({ terrain: [FELT], urban: [CARD], green: ['#cdd0c4'], water: ['#bcc6c9'], rivers: ['#bcc6c9'], sea: ['#bcc6c9'], roads: [LEAD], paths: [CARD], markings: [CARD], rails: [LEAD], buildings: [CARD], roofs: [CARD], trees: ['#b9bfae'],
    barriers: [LEAD], vehicles: [CARD, LEAD], furniture: [LEAD], boats: [CARD, LEAD], ferries: [CARD] }), facade: 'floors', off: [], dots: [CARD, FELT, LEAD, '#b9bfae', '#bcc6c9'] },
  land: { colors: () => ({ ...PRESETS.full(), terrain: ['#e3dccb', '#c9b790', '#a89470', '#efece4'] }), facade: 'plain', off: ['vehicles', 'barriers'], zExag: 2.2, dots: ['#e3dccb', '#c9b790', '#a89470', '#86a06f', '#7fadbf'] },
};
function applyLook(name) {
  const look = LOOKS[name], set = look.colors();
  state.mono = false; state.preset = name === 'plastico' ? 'full' : ''; state.look = name;
  for (const [id, L] of Object.entries(state.params.layers)) {
    if (set[id]) L.colors = set[id].slice();
    if (id !== 'boats' && id !== 'furniture') L.on = !look.off.includes(id);
    if (L.raise !== undefined) L.raise = RAISE[id];
  }
  state.params.facade = look.facade;
  state.tones = !!look.tones;
  setRefs(); wearTones();
  $('zExag').value = look.zExag || 1.5;
  updateSize(); renderLooks(); renderLayers(); markStale();
}
// ---- colours are a dress: changing them never makes the model again -------------
const GROUPED = new Set(['roofs', 'buildings', 'vehicles']);
/** Each kind of wall or roof goes to the colour of the palette that is closest to its own; `refs` remembers the
 *  palette as it was chosen, so that changing one colour afterwards does not shuffle the others. */
function setRefs(id) { for (const k of id ? [id] : Object.keys(state.params.layers)) state.refs[k] = state.params.layers[k].colors.slice(); }
function wearTones() {
  const m = state.model; if (!state.tones || !m) return;
  for (const [id, colors] of Object.entries(m.info.tones || {})) if (state.params.layers[id] && colors.length) state.params.layers[id].colors = colors.slice(0, MAX_COLORS[id]);
  const roofs = [...new Set(m.layers.filter((l) => l.id === 'roofs').map((l) => l.tone || l.ideal))]; if (roofs.length) state.params.layers.roofs.colors = roofs.slice(0, MAX_COLORS.roofs);
  setRefs();
}
function colorOf(part) {
  const L = state.params.layers[part.id]; if (!L) return part.color;
  const n = L.colors.length; if (n === 1 || !GROUPED.has(part.id) || !part.ideal) return L.colors[Math.min(part.k, n - 1)];
  const ref = (state.refs[part.id] || L.colors).slice(0, n);
  if (state.tones && part.tone) return L.colors[nearestColor(ref, part.tone)];
  const clay = nearestColor(ref, '#ae6148'); if (part.id !== 'roofs' || part.ideal === '#ae6148') return L.colors[nearestColor(ref, part.ideal)];
  const rest = ref.map((c, k) => k).filter((k) => k !== clay); return L.colors[rest[nearestColor(rest.map((k) => ref[k]), part.ideal)]];
}
function dress() {
  if (!state.model) return;
  for (const part of state.model.layers) part.color = colorOf(part);
  if (preview) preview.dress(state.model.layers, (id) => state.params.layers[id] && !state.params.layers[id].on);
}
/** What decides the shape of the model, and nothing else. */
const shapeKey = () => (state.bbox ? areaKey() + '|' + JSON.stringify(collectParams()) : '');
function show(entry) {
  const same = !!state.model && state.modelKey === entry.area;
  state.model = entry.model; state.modelKey = entry.area; state.shapeKey = entry.key; state.noOsm = entry.noOsm;
  cache.models.delete(entry.key); cache.models.set(entry.key, entry);                      // the last ones used stay at hand
  while (cache.models.size > 5) cache.models.delete(cache.models.keys().next().value);
  if (state.tones) { wearTones(); renderLayers(); }
  for (const part of state.model.layers) part.color = colorOf(part);
  ensurePreview();
  if (preview) { preview.setLayers(state.model.layers, state.model.info, same); dress(); }
}

function renderLooks() {
  $('looks').replaceChildren(...Object.entries(LOOKS).map(([id, look]) => {
    const dots = el('span', { className: 'dots' }, ...look.dots.map((c) => { const i = el('i'); i.style.background = c; return i; }));
    const b = el('button', { type: 'button' }, el('b', { textContent: t('look_' + id) }), el('small', { textContent: t('look_' + id + '_t') }), dots);
    b.setAttribute('aria-pressed', String(state.look === id));
    b.addEventListener('click', () => applyLook(id));
    return b;
  }));
}
function applyPreset(name) {
  state.look = name === 'full' ? 'plastico' : ''; state.tones = false; renderLooks();
  const wet = !!state.model && state.model.layers.some((l) => ['water', 'rivers', 'sea'].includes(l.id));
  const set = PRESETS[name](wet);
  state.mono = name === 'one';
  for (const [id, colors] of Object.entries(set)) {
    const L = state.params.layers[id];
    if (colors) { L.colors = colors.slice(); if (id !== 'vehicles' && id !== 'boats' && id !== 'furniture') L.on = true; } else L.on = false;
    if (L.raise !== undefined) L.raise = (state.mono ? RAISE_MONO : RAISE)[id];
  }
  state.preset = name; state.presetWet = wet; setRefs();
  renderLayers(); markStale();
}
const EXAMPLES = [
  { name: 'Milano, Castello Sforzesco', center: [9.1794, 45.4705], zoom: 15.4 },
  { name: 'Vernazza', center: [9.6836, 44.1352], zoom: 15.6 },
  { name: 'Como', center: [9.0832, 45.8105], zoom: 13.6 },
  { name: 'Bellagio', center: [9.2579, 45.9840], zoom: 13.4 },
  { name: 'Cervino', center: [7.6586, 45.9763], zoom: 11.4 },
  { name: 'Isola d\'Elba', center: [10.27, 42.78], zoom: 10.2 },
];
const STAGES = ['net', 'parse', 'terrain', 'footprints', 'green', 'rivers', 'roads', 'water', 'buildings', 'trees', 'barriers', 'vehicles', 'furniture', 'boats', 'assemble', 'meshes'];

const state = {
  step: 1,
  params: JSON.parse(JSON.stringify(DEFAULTS)),
  shapeKind: 'rect', draw: [], drawClosed: false, stencil: null,
  bbox: null, shape: null, tier: 'city', geo: null,
  model: null, modelKey: '', stale: true, busy: false, queued: false, failed: false, noOsm: false, progress: 0,
  scene: { az: 285, el: 38, shadows: true, textures: true, backdrop: 'light' },
  preset: 'full', look: 'plastico', mono: false, tones: false, refs: {}, shapeKey: '',
  printerId: { fdm: 'bambu-lab-p1p', resin: 'anycubic-photon-mono-4' }, own: { fdm: { w: 220, d: 220, h: 250 }, resin: { w: 153, d: 87, h: 165 } }, sketch: null,
};
const cache = { osm: new Map(), dem: new Map(), models: new Map() };
let map = null, preview = null, timer = 0, running = null, table = null;

// ---- language ----------------------------------------------------------------
function initLang() {
  let l = (navigator.language || 'it').toLowerCase().startsWith('it') ? 'it' : 'en';
  try { l = localStorage.getItem('plastico.lang') || l; } catch { /* private mode */ }
  if (QUERY.get('lang')) l = QUERY.get('lang');
  applyLang(l);
  for (const b of document.querySelectorAll('.lang button')) {
    b.addEventListener('click', () => {
      applyLang(b.dataset.lang);
      try { localStorage.setItem('plastico.lang', b.dataset.lang); } catch { /* ignore */ }
    });
  }
}
function applyLang(l) {
  setLang(l);
  for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === getLang()));
  renderNav(); renderLayers(); updateArea(true); updateSize(); renderLight(); renderStats(); renderExport(); renderStatus(); renderDrawTools(); renderStencil();
}

// ---- steps -------------------------------------------------------------------
const areaReady = () => !!state.bbox && state.tier !== 'tooBig' && state.tier !== 'tooSmall';
function goto(step) {
  if (step > 1 && !areaReady()) step = 1;
  if (state.step === 1 && step > 1) takeSnapshot();
  state.step = Math.max(1, Math.min(3, step));
  for (const b of document.querySelectorAll('.steps button')) {
    if (Number(b.dataset.step) === state.step) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  for (const s of document.querySelectorAll('[data-panel]')) s.hidden = Number(s.dataset.panel) !== state.step;
  document.body.dataset.step = state.step;
  $('mapWrap').hidden = state.step !== 1;
  $('viewWrap').hidden = state.step === 1;
  renderNav();
  if (state.step === 1) { if (map) map.resize(); layoutFrame(); }
  else {
    if (state.fitted !== areaKey()) { fitPrinter(); state.fitted = areaKey(); }
    ensurePreview(); updateSize(); renderLooks(); renderLayers(); renderExport();
    markStale(40);
  }
  renderStatus();
  renderExport();
}
function renderNav() {
  $('prev').disabled = state.step === 1;
  $('next').hidden = state.step === 3;
  $('next').textContent = t(state.step === 1 ? 'next1' : 'next2');
  $('next').disabled = state.step === 1 && !areaReady();
}

// ---- step 1: the map and the frame ------------------------------------------
const STYLE = 'https://tiles.openfreemap.org/styles/bright', STYLE_FALLBACK = 'https://tiles.openfreemap.org/styles/liberty';
async function initMap() {
  try {
    const maplibregl = await import('../vendor/maplibre/maplibre-gl.mjs');
    const blank = QUERY.get('map') === 'blank';
    map = new maplibregl.Map({
      container: 'map', style: blank ? { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8ecdf' } }] } : STYLE,
      center: EXAMPLES[0].center, zoom: EXAMPLES[0].zoom, dragRotate: false, pitchWithRotate: false, maxPitch: 0,
    });
    let loaded = false, fellBack = blank;
    map.on('error', () => { if (!loaded && !fellBack) { fellBack = true; map.setStyle(STYLE_FALLBACK); } });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('move', () => { renderFrame(); readFrame(); });
    map.on('load', () => { loaded = true; renderFrame(); readFrame(); });
    initDrawing();
  } catch (err) {
    $('map').append(el('p', { className: 'empty', textContent: String(err.message || err) }));
  }
  new ResizeObserver(layoutFrame).observe($('mapWrap'));
  layoutFrame();
}

/** A template shape (rectangle, circle, hexagon, stencil), in screen pixels of the map pane. */
function screenShape() {
  const wrap = $('mapWrap'), W = wrap.clientWidth, H = wrap.clientHeight, cx = W / 2, cy = H / 2;
  if (state.shapeKind === 'rect') {
    const ratio = Number($('ratio').value);
    const w = Math.min(W * 0.74, H * 0.74 * ratio), h = w / ratio;
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  }
  if (state.shapeKind === 'stencil') {
    if (!state.stencil) return null;
    const side = Math.min(W, H) * 0.78;
    return state.stencil.ring.map((p) => [cx + p[0] * side, cy + p[1] * side]);
  }
  const r = Math.min(W, H) * 0.37, n = state.shapeKind === 'hex' ? 6 : 72, pts = [];
  for (let k = 0; k < n; k++) pts.push([cx + Math.cos(k / n * 2 * Math.PI) * r, cy + Math.sin(k / n * 2 * Math.PI) * r]);
  return pts;
}
const toScreen = (p) => { const q = map.project(p); return [q.x, q.y]; };
const toLngLat = (p) => { const q = map.unproject(p); return [q.lng, q.lat]; };
const path = (pts, close) => (pts.length ? 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + (close ? 'Z' : '') : '');

function layoutFrame() {
  const wrap = $('mapWrap');
  if (wrap.hidden) return;
  $('frame').setAttribute('viewBox', `0 0 ${wrap.clientWidth} ${wrap.clientHeight}`);
  renderFrame(); readFrame();
}

/** Draws the outline, the dimmed surroundings and, for a drawn shape, its points. */
function renderFrame() {
  if (!map || $('mapWrap').hidden) return;
  const wrap = $('mapWrap'), W = wrap.clientWidth, H = wrap.clientHeight;
  const drawing = state.shapeKind === 'draw';
  const pts = drawing ? state.draw.map(toScreen) : screenShape() || [];
  const closed = drawing ? state.drawClosed : pts.length > 2;
  $('frameMask').setAttribute('d', closed ? `M0 0H${W}V${H}H0Z${path(pts, true)}` : '');
  $('frameLine').setAttribute('d', path(pts, closed));
  const label = $('frameLabel');
  label.hidden = !closed;
  if (closed) {
    const top = pts.reduce((a, p) => (p[1] < a[1] ? p : a)), left = Math.min(...pts.map((p) => p[0]));
    Object.assign(label.style, { left: Math.max(8, state.shapeKind === 'rect' ? left : top[0] - 40) + 'px', top: Math.max(8, top[1] - 30) + 'px' });
  }
  const g = $('handles');
  g.replaceChildren();
  if (!drawing) return;
  if (closed) {
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      g.append(svgEl('circle', { class: 'mid', cx: (p[0] + q[0]) / 2, cy: (p[1] + q[1]) / 2, r: 5, 'data-m': i }));
    });
  }
  pts.forEach((p, i) => {
    const first = !closed && i === 0 && pts.length >= 3;
    g.append(svgEl('circle', { class: 'v' + (first ? ' first' : '') + (closed ? ' live' : ''), cx: p[0], cy: p[1], r: first ? 10 : 6.5, 'data-i': i }));
  });
}

/** Works out the area (bbox and outline in degrees) from what is on the map. */
function readFrame() {
  if (!map || $('mapWrap').hidden) return;
  let ring = null;
  if (state.shapeKind === 'draw') ring = state.drawClosed && state.draw.length >= 3 ? state.draw : null;
  else { const pts = screenShape(); ring = pts ? pts.map(toLngLat) : null; }
  if (!ring) { state.bbox = null; state.shape = null; updateArea(); return; }
  const lons = ring.map((p) => p[0]), lats = ring.map((p) => p[1]);
  state.bbox = { w: Math.min(...lons), e: Math.max(...lons), s: Math.min(...lats), n: Math.max(...lats) };
  state.shape = state.shapeKind === 'rect' ? null : ring.map((p) => p.slice());
  updateArea();
}

// ---- drawing a shape by hand -------------------------------------------------
let panHold = false;
const drawingOpen = () => state.shapeKind === 'draw' && !state.drawClosed;
function syncDrawMode() {
  if (!map) return;
  const open = drawingOpen();
  if (open && !panHold) map.dragPan.disable(); else map.dragPan.enable();
  if (state.shapeKind === 'draw') map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
  const c = map.getCanvasContainer();
  c.style.cursor = open ? (panHold ? 'grab' : 'crosshair') : '';
  c.style.touchAction = open ? 'none' : '';
  map.getCanvas().style.touchAction = open ? 'none' : '';
}
function initDrawing() {
  const wrap = $('mapWrap'), box = map.getCanvasContainer();
  const local = (e) => { const r = wrap.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  // press and drag: a freehand stroke. A plain click: one point.
  box.addEventListener('pointerdown', (e) => {
    if (!drawingOpen() || panHold || e.button !== 0 || !e.isPrimary) return;
    const start = local(e), stroke = [start];
    let free = false;
    const move = (ev) => {
      const p = local(ev), last = stroke[stroke.length - 1];
      if (!free && Math.hypot(p[0] - start[0], p[1] - start[1]) > 7) free = true;
      if (free && Math.hypot(p[0] - last[0], p[1] - last[1]) > 3) {
        stroke.push(p);
        $('frameLive').setAttribute('d', path(stroke, false));
      }
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      $('frameLive').setAttribute('d', '');
      if (ev.type === 'pointercancel') return;
      if (!free) { addPoint(start); return; }
      const lasso = state.draw.length === 0;
      const pts = lasso ? simplifyRing(stroke, 2.5, 90) : simplifyPath(stroke, 2.5);
      state.draw.push(...pts.map(toLngLat));
      const first = toScreen(state.draw[0]), end = stroke[stroke.length - 1];
      if (lasso || (state.draw.length >= 3 && Math.hypot(end[0] - first[0], end[1] - first[1]) < 18)) closeDraw();
      else { renderFrame(); renderDrawTools(); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  box.addEventListener('dblclick', (e) => { if (drawingOpen()) { e.preventDefault(); closeDraw(); } });

  // the points: the first one closes the shape; once closed they can be dragged, added and removed
  const handles = $('handles');
  let lastTap = { i: -1, at: 0 };
  const removePoint = (i) => {
    if (state.draw.length <= 3) return;
    state.draw.splice(i, 1);
    renderFrame(); readFrame();
  };
  handles.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('circle');
    if (!c || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    if (!state.drawClosed) { if (c.classList.contains('first')) closeDraw(); return; }
    let i, moved = false;
    const fresh = c.dataset.m !== undefined, from = local(e);
    if (fresh) { i = Number(c.dataset.m) + 1; state.draw.splice(i, 0, toLngLat(from)); } else i = Number(c.dataset.i);
    // two quick presses on the same point: remove it (the points are redrawn between
    // the presses, so the browser's own double-click event cannot be relied on)
    if (!fresh && lastTap.i === i && performance.now() - lastTap.at < 400) { lastTap = { i: -1, at: 0 }; removePoint(i); return; }
    wrap.classList.add('dragging');
    const move = (ev) => {
      const p = local(ev);
      if (Math.hypot(p[0] - from[0], p[1] - from[1]) > 3) moved = true;
      if (moved) { state.draw[i] = toLngLat(p); renderFrame(); }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      wrap.classList.remove('dragging');
      lastTap = moved || fresh ? { i: -1, at: 0 } : { i, at: performance.now() };
      renderFrame(); readFrame();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  handles.addEventListener('contextmenu', (e) => {
    const c = e.target.closest('circle.v');
    if (!c || !state.drawClosed) return;
    e.preventDefault();
    removePoint(Number(c.dataset.i));
  });

  window.addEventListener('keydown', (e) => {
    if (state.step !== 1 || !drawingOpen() || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); if (!panHold) { panHold = true; syncDrawMode(); } }
    else if (e.key === 'Enter') { e.preventDefault(); closeDraw(); }
    else if (e.key === 'Backspace' || e.key === 'Escape') { e.preventDefault(); undoPoint(); }
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space' && panHold) { panHold = false; syncDrawMode(); } });
}
function addPoint(screen) {
  const last = state.draw.length ? toScreen(state.draw[state.draw.length - 1]) : null;
  if (last && Math.hypot(last[0] - screen[0], last[1] - screen[1]) < 4) return;      // the second click of a double click
  state.draw.push(toLngLat(screen));
  renderFrame(); renderDrawTools();
}
function undoPoint() {
  if (state.drawClosed) return;
  state.draw.pop();
  renderFrame(); renderDrawTools();
}
function closeDraw() {
  if (state.draw.length < 3) { $('tierMsg').textContent = t('drawNeed'); $('tierMsg').dataset.level = 'bad'; return; }
  state.drawClosed = true;
  syncDrawMode(); renderFrame(); readFrame(); renderDrawTools();
}
function resetDraw() {
  state.draw = []; state.drawClosed = false;
  syncDrawMode(); renderFrame(); readFrame(); renderDrawTools();
}
function renderDrawTools() {
  const mode = state.drawClosed ? 'closed' : state.draw.length ? 'open' : 'empty';
  $('drawHow').replaceChildren(...t('drawHow_' + mode).split('|').map((s) => el('li', { textContent: s })));
  $('drawClose').hidden = state.drawClosed;
  $('drawClose').disabled = state.draw.length < 3;
  $('drawUndo').hidden = state.drawClosed;
  $('drawUndo').disabled = !state.draw.length;
  $('drawReset').disabled = !state.draw.length;
  const hint = $('mapHint');
  hint.hidden = state.shapeKind !== 'draw';
  hint.textContent = t('hint_' + mode);
}
/** Turns the current template into a drawn shape, so its points can be moved. */
function templateToPoints() {
  const pts = screenShape();
  if (!map || !pts) return;
  state.draw = (pts.length > 8 ? simplifyRing(pts, 2, 40) : pts).map(toLngLat);
  state.drawClosed = true;
  setShape('draw');
}

// ---- stencil: a shape from a picture -----------------------------------------
function initStencil() {
  $('stencilFile').addEventListener('change', async () => {
    const file = $('stencilFile').files[0];
    if (!file) return;
    const msg = $('stencilMsg');
    msg.textContent = '…'; msg.dataset.level = '';
    let res;
    try { res = await outlineFromFile(file); } catch { res = { error: 'image' }; }
    if (res.error) { msg.textContent = t('stencil_' + res.error); msg.dataset.level = 'bad'; return; }
    state.stencil = { ring: res.ring, name: file.name };
    $('stencilFile').value = '';
    renderStencil();
    renderFrame(); readFrame();
  });
}
function renderStencil() {
  const thumb = $('stencilThumb'), msg = $('stencilMsg');
  $('toPoints').hidden = state.shapeKind === 'draw' || (state.shapeKind === 'stencil' && !state.stencil);
  thumb.toggleAttribute('hidden', !state.stencil);
  if (state.stencil) {
    thumb.firstElementChild.setAttribute('d', 'M' + state.stencil.ring.map((p) => p[0].toFixed(3) + ' ' + p[1].toFixed(3)).join('L') + 'Z');
    msg.textContent = t('stencilOk'); msg.dataset.level = '';
  } else if (msg.dataset.level !== 'bad') msg.textContent = t('stencilNeed');
}

function setShape(kind) {
  state.shapeKind = kind;
  for (const b of document.querySelectorAll('#shapes button')) b.setAttribute('aria-pressed', String(b.dataset.shape === kind));
  $('ratioField').hidden = kind !== 'rect';
  $('drawTools').hidden = kind !== 'draw';
  $('stencilTools').hidden = kind !== 'stencil';
  renderDrawTools(); renderStencil(); syncDrawMode();
  layoutFrame();
}

function updateArea(quiet) {
  const msg = $('tierMsg');
  if (!state.bbox) {
    $('areaSize').textContent = '–';
    if (msg.dataset.level !== 'bad' || state.shapeKind !== 'draw') { msg.textContent = ''; msg.dataset.level = ''; }
    renderNav();
    return;
  }
  const g = state.geo = makeProjection(state.bbox);
  const km = (m) => (m >= 10000 ? (m / 1000).toFixed(0) : m >= 1000 ? (m / 1000).toFixed(1) : (m / 1000).toFixed(2)) + ' km';
  const txt = `${km(g.widthM)} × ${km(g.heightM)}`;
  $('areaSize').textContent = txt;
  $('frameLabel').textContent = txt;
  state.tier = tierFor(Math.max(g.widthM, g.heightM) / 1000);
  msg.textContent = t('tier_' + state.tier, { max: LIMITS.maxKm });
  msg.dataset.level = state.tier === 'tooBig' || state.tier === 'tooSmall' ? 'bad' : 'ok';
  renderNav();
  if (!quiet) state.stale = true;
}

function initArea() {
  const list = $('searchResults');
  $('searchForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('searchInput').value.trim();
    if (!q || !map) return;
    list.innerHTML = '';
    try {
      const hits = await searchPlace(q, getLang());
      if (!hits.length) { list.append(el('li', { className: 'note', textContent: t('noResults') })); return; }
      for (const h of hits) {
        const b = el('button', { type: 'button', textContent: h.label });
        b.addEventListener('click', () => {
          if (h.extent) map.fitBounds([[h.extent[0], h.extent[3]], [h.extent[2], h.extent[1]]], { maxZoom: 15.5, padding: 80 });
          else map.flyTo({ center: [h.lon, h.lat], zoom: 15 });
          list.innerHTML = '';
        });
        list.append(el('li', {}, b));
      }
    } catch { list.append(el('li', { className: 'note', textContent: t('searchError') })); }
  });
  for (const ex of EXAMPLES) {
    const b = el('button', { type: 'button', textContent: ex.name });
    b.addEventListener('click', () => map && map.flyTo({ center: ex.center, zoom: ex.zoom }));
    $('examples').append(b);
  }
  $('ratio').addEventListener('change', layoutFrame);
  for (const b of document.querySelectorAll('#shapes button')) b.addEventListener('click', () => setShape(b.dataset.shape));
  $('drawClose').addEventListener('click', closeDraw);
  $('drawUndo').addEventListener('click', undoPoint);
  $('drawReset').addEventListener('click', resetDraw);
  $('toPoints').addEventListener('click', templateToPoints);
  initStencil();
}

// ---- step 2: size ------------------------------------------------------------
function effectiveWidth() {
  const g = state.geo, w = Number($('widthMm').value);
  return g ? Math.min(w, WIDEST, WIDEST * g.widthM / g.heightM) : w;
}
const mmPerM = () => (state.geo ? effectiveWidth() / state.geo.widthM : 0.12);
const fineNow = () => fineness(state.params.printer, state.params.nozzle);
const lodNow = () => detailFor(mmPerM(), fineNow(), state.params.detail);
/** The scale from which something appears, with this printer and detail level. */
const fromScaleOf = (z) => Math.round(1000 * DETAIL_FACTORS[state.params.detail + 2] / fineNow() / z).toLocaleString(getLang());
// ---- the printer: a ready profile or measures of one's own ------------------------
const printerNow = () => printerBy(state.params.printer, state.printerId[state.params.printer], state.own[state.params.printer]);
const nozzleNow = () => (state.params.nozzle || 0.4).toFixed(1);
function renderPrinters() {
  const kind = state.params.printer, sel = $('printerModel'), sig = kind + getLang();
  if (sel.dataset.sig !== sig) {
    const brands = new Map(); for (const p of kind === 'resin' ? RESIN : FDM) { if (!brands.has(p.brand)) brands.set(p.brand, []); brands.get(p.brand).push(p); }
    sel.replaceChildren(...[...brands].map(([label, list]) => { const g = document.createElement('optgroup'); g.label = label; g.append(...list.map((p) => el('option', { value: p.id, textContent: p.name }))); return g; }), el('option', { value: CUSTOM, textContent: t('customPrinter') }));
    sel.dataset.sig = sig;
  }
  const p = printerNow(), own = state.own[kind]; sel.value = p.custom ? CUSTOM : p.id;
  $('ownPrinter').hidden = !p.custom;
  for (const [id, k] of [['ownW', 'w'], ['ownD', 'd'], ['ownH', 'h']]) if (document.activeElement !== $(id)) $(id).value = own[k];
  for (const o of $('nozzle').options) o.disabled = !!p.nozzles && !p.nozzles[o.value];
}
/** A model that would not fit the chosen printer is made smaller at once; never larger. */
function fitPrinter() {
  const p = printerNow(), g = state.geo;
  if (p.nozzles && !p.nozzles[nozzleNow()]) { state.params.nozzle = 0.4; $('nozzle').value = '0.4'; }
  if (!g) return;
  const w = effectiveWidth(), d = w * g.heightM / g.widthM, edge = state.params.printer === 'resin' ? 4 : 8, bed = ['', p.bed[0] - edge, p.bed[1] - edge];
  if (!fitsBed(w, d, bed)) $('widthMm').value = widestFit(w, d, bed);
}
function choosePrinter() {
  fitPrinter(); setFormat(); updateSize(); renderLayers(); renderExport(); markStale();
  try { localStorage.setItem('plastico.printer', JSON.stringify({ kind: state.params.printer, id: state.printerId, own: state.own, nozzle: state.params.nozzle })); } catch { /* private mode */ }
}
/** The format that opens ready to print on this machine. */
function setFormat() {
  const p = printerNow(), f = state.params.printer === 'resin' ? 'solid' : p.brand === 'Prusa' ? 'standard' : 'bambu';
  document.querySelector(`input[name="fmt"][value="${f}"]`).checked = true;
}
function renderAdvice() {
  if (!state.geo) return;
  const g = state.geo, w = effectiveWidth(), fresh = state.model && !state.stale && state.modelKey === areaKey();
  const list = printAdvice({ widthMm: w, depthMm: w * g.heightM / g.widthM, topMm: fresh ? state.model.info.topMm : 0, mmPerM: mmPerM(), printer: state.params.printer,
    nozzle: state.params.nozzle, detail: state.params.detail, bed: ['', ...printerNow().bed], city: state.tier === 'city', info: fresh ? state.model.info : null });
  $('advice').replaceChildren(...list.map((a) => {
    const li = el('li', { className: 'is-' + a.level }, el('span', { textContent: t('a_' + a.key, Object.fromEntries(Object.entries(a.vars).map(([k, v]) => [k, Number(v).toLocaleString(getLang())]))) }));
    if (a.fix) {
      const [k, v] = Object.entries(a.fix)[0];
      const b = el('button', { type: 'button', textContent: t('fix_' + k, { v: typeof v === 'number' ? v.toLocaleString(getLang()) : v }) });
      b.addEventListener('click', () => {
        if (k === 'width') $('widthMm').value = v;
        if (k === 'nozzle') { state.params.nozzle = v; $('nozzle').value = String(v); }
        if (k === 'detail') { state.params.detail = v; $('detail').value = v; }
        updateSize(); renderLayers(); markStale();
      });
      li.append(b);
    }
    return li;
  }));
}
function updateSize() {
  renderPrinters();
  $('nozzleField').hidden = state.params.printer !== 'fdm';
  const D = state.params.detail;
  $('detailOut').textContent = t('detail_' + (D < 0 ? 'm' + -D : D));
  const lodD = lodNow(), seen = state.tier === 'city' ? ['kerbs', 'trees', 'roofDetails', 'markings', 'barriers', 'furniture', 'vehicles'].filter((k) => lodD[k] && (state.params.layers[{ kerbs: 'paths', roofDetails: 'roofs' }[k] || k] || { on: true }).on) : [];
  $('detailNote').textContent = seen.length ? t('detailOn', { list: seen.map((k) => t('lod_' + k)).join(', ') }) : t('detailNone');
  for (const b of document.querySelectorAll('#waterTop button')) b.setAttribute('aria-pressed', String((b.dataset.water === 'waves') === state.params.waves));
  renderAdvice();
  const g = state.geo, w = effectiveWidth();
  $('widthOut').textContent = w.toFixed(0) + ' mm';
  $('baseOut').textContent = Number($('baseMm').value).toFixed(1) + ' mm';
  $('zExagOut').textContent = '× ' + Number($('zExag').value).toFixed(1);
  $('bScaleOut').textContent = '× ' + Number($('bScale').value).toFixed(1);
  $('guessRoofs').disabled = !$('roofShapes').checked;
  for (const b of document.querySelectorAll('#printerKind button')) b.setAttribute('aria-pressed', String(b.dataset.kind === state.params.printer));
  for (const b of document.querySelectorAll('#facade button')) b.setAttribute('aria-pressed', String(b.dataset.facade === state.params.facade));
  const low = state.tier === 'city' && (state.params.facade === 'windows' ? !lodD.windows : state.params.facade === 'floors' && !lodD.roofDetails);
  $('facadeNote').textContent = t('facN_' + state.params.facade) + (low ? ' ' + t('fromScale', { n: fromScaleOf(state.params.facade === 'windows' ? 0.33 : 0.3), now: Math.round(1000 / mmPerM()).toLocaleString(getLang()) }) : '');
  $('photoNote').textContent = t($('photo').checked ? 'photoNote' : 'photoOff');
  if (g) {
    const depth = w * g.heightM / g.widthM, scale = Math.round(g.widthM * 1000 / w);
    $('depthOut').textContent = depth.toFixed(0) + ' mm';
    $('scaleOut').textContent = '1 : ' + scale.toLocaleString(getLang());
    $('sizeSum').textContent = `${w.toFixed(0)} × ${depth.toFixed(0)} mm`;
    $('readout').textContent = `${w.toFixed(0)} × ${depth.toFixed(0)} mm, 1 : ${scale.toLocaleString(getLang())}`;
    $('readout').hidden = false;
  }
}
function initSize() {
  for (const b of document.querySelectorAll('#printerKind button')) {
    b.addEventListener('click', () => { state.params.printer = b.dataset.kind; choosePrinter(); });
  }
  try { const saved = JSON.parse(localStorage.getItem('plastico.printer')); if (saved) { state.params.printer = saved.kind === 'resin' ? 'resin' : 'fdm'; Object.assign(state.printerId, saved.id); Object.assign(state.own, saved.own); state.params.nozzle = saved.nozzle || 0.4; $('nozzle').value = String(state.params.nozzle); } } catch { /* nothing saved */ }
  if (QUERY.get('printer') === 'resin') state.params.printer = 'resin';
  $('printerModel').addEventListener('change', () => { state.printerId[state.params.printer] = $('printerModel').value; choosePrinter(); });
  for (const [id, k] of [['ownW', 'w'], ['ownD', 'd'], ['ownH', 'h']]) $(id).addEventListener('change', () => { state.own[state.params.printer][k] = Math.max(40, Math.min(1000, Number($(id).value) || 200)); choosePrinter(); });
  $('nozzle').addEventListener('change', () => { state.params.nozzle = Number($('nozzle').value); choosePrinter(); });
  for (const b of document.querySelectorAll('#facade button')) b.addEventListener('click', () => { state.params.facade = b.dataset.facade; updateSize(); markStale(); });
  $('detail').addEventListener('input', () => { state.params.detail = Number($('detail').value); updateSize(); renderLayers(); markStale(); });
  for (const b of document.querySelectorAll('#waterTop button')) b.addEventListener('click', () => { state.params.waves = b.dataset.water === 'waves'; updateSize(); markStale(); });
  $('refreshOsm').addEventListener('click', () => { if (state.bbox) forgetOsm(state.bbox); cache.osm.clear(); cache.models.clear(); state.shapeKey = ''; generate(); });
  for (const id of ['widthMm', 'baseMm', 'zExag', 'bScale', 'roofShapes', 'guessRoofs', 'roofDetails', 'photo', 'traffic']) {
    $(id).addEventListener('input', () => { updateSize(); renderLayers(); markStale(); });
  }
}
function collectParams() {
  const p = JSON.parse(JSON.stringify(state.params));
  p.widthMm = effectiveWidth();
  p.baseMm = Number($('baseMm').value);
  p.zExag = Number($('zExag').value);
  p.buildingScale = Number($('bScale').value);
  p.roofShapes = $('roofShapes').checked;
  p.guessRoofs = $('guessRoofs').checked;
  p.roofDetails = $('roofDetails').checked;
  p.photo = $('photo').checked;
  p.traffic = $('traffic').checked;
  if (state.tier !== 'city') for (const id of CITY_ONLY) p.layers[id].on = false;
  // the shape does not know the colours, except how many bands the ground has
  const same = (a, b) => p.layers[a].colors[0].toLowerCase() === p.layers[b].colors[0].toLowerCase();
  p.mono = state.mono; p.engrave = state.mono || same('markings', 'roads');
  for (const [id, L] of Object.entries(p.layers)) L.colors = id === 'terrain' ? ['#d9d2c2', '#c9b790', '#a89470', '#efece4'].slice(0, L.colors.length) : DEFAULTS.layers[id].colors.slice();
  return p;
}

// ---- step 2: layers and colours ----------------------------------------------
function renderLayers() {
  const box = $('layers');
  if (!box) return;
  box.innerHTML = '';
  for (const b of document.querySelectorAll('#presets button')) b.setAttribute('aria-pressed', String(b.dataset.preset === state.preset));
  $('monoNote').hidden = !state.mono;
  const s = mmPerM(), lod = lodNow(), now = Math.round(1000 / s).toLocaleString(getLang());
  for (const id of UI_LAYERS) {
    const L = state.params.layers[id];
    const cityLock = CITY_ONLY.has(id) && state.tier !== 'city';
    const scaleLock = NEEDS[id] && !lod[NEEDS[id][0]];
    const row = el('div', { className: 'layer' + (!L.on || cityLock ? ' off' : '') });
    const cb = el('input', { type: 'checkbox', className: 'layerToggle', checked: L.on && !cityLock, disabled: cityLock, id: 'on_' + id });
    cb.addEventListener('change', () => { L.on = cb.checked; row.classList.toggle('off', !L.on); markStale(); });
    row.append(cb, el('label', { htmlFor: cb.id, textContent: t('L_' + id) }));
    if (L.raise !== undefined) {
      const raise = el('input', { type: 'number', className: 'raise', min: -1, max: 2, step: 0.1, value: L.raise, title: t('raise') });
      raise.setAttribute('aria-label', `${t('L_' + id)}: ${t('raise')}`);
      raise.addEventListener('change', () => { L.raise = Math.max(-1, Math.min(2, Number(raise.value) || 0)); raise.value = L.raise; markStale(); });
      row.append(raise);
    } else row.append(el('span'));
    const sw = el('div', { className: 'swatches' });
    L.colors.forEach((c, k) => {
      const input = el('input', { type: 'color', value: c });
      input.setAttribute('aria-label', `${t('L_' + id)} ${k + 1}`);
      input.addEventListener('input', () => {
        if (state.mono) { paintAll(input.value, input); return; }
        L.colors[k] = input.value;
        state.preset = ''; state.tones = false;
        dress(); renderFilaments(); renderStats(); renderExport();
      });
      input.addEventListener('change', () => markStale());
      sw.append(input);
    });
    if (MAX_COLORS[id] > 1 && !state.mono) {
      const add = el('button', { type: 'button', textContent: '+', title: t('addColor'), disabled: L.colors.length >= MAX_COLORS[id] });
      add.setAttribute('aria-label', `${t('L_' + id)}: ${t('addColor')}`);
      add.addEventListener('click', () => { state.tones = false; const pool = SPARE[id] || ['#b9b6ae']; L.colors.push(pool[(L.colors.length - 1) % pool.length]); state.preset = ''; setRefs(id); renderLayers(); markStale(); });
      const rem = el('button', { type: 'button', textContent: '−', title: t('removeColor'), disabled: L.colors.length <= 1 });
      rem.setAttribute('aria-label', `${t('L_' + id)}: ${t('removeColor')}`);
      rem.addEventListener('click', () => { state.tones = false; L.colors.pop(); state.preset = ''; setRefs(id); renderLayers(); markStale(); });
      sw.append(add, rem);
    }
    row.append(sw);
    if (cityLock) row.append(el('small', { className: 'lock', textContent: t('needCity') }));
    else if (scaleLock) row.append(el('small', { className: 'lock', textContent: t('fromScale', { n: fromScaleOf(NEEDS[id][1]), now }) }));
    else if (HINTS.has(id)) row.append(el('small', { textContent: t('H_' + id) }));
    box.append(row);
  }
  renderFilaments();
}
/** One filament: every part takes the same colour. */
function paintAll(color, from) {
  for (const L of Object.values(state.params.layers)) L.colors = L.colors.map(() => color);
  setRefs(); dress();
  for (const i of document.querySelectorAll('#layers input[type="color"]')) if (i !== from) i.value = color;
  renderFilaments(); renderStats(); renderExport();
}

/** The filament list: from the model when there is one, otherwise from the settings. */
function currentPlan() {
  if (state.model && !state.stale) return filamentPlan(state.model.layers);
  const parts = [];
  for (const id of LAYER_ORDER) {
    const L = state.params.layers[id];
    if (!L.on || (CITY_ONLY.has(id) && state.tier !== 'city')) continue;
    L.colors.forEach((color, k) => parts.push({ id, k, color, name: t('L_' + id) }));
  }
  return filamentPlan(parts);
}
function renderFilaments() {
  const { slots } = currentPlan();
  const count = slots.length === 1 ? t('filamentsOne') : t('filamentsN', { n: slots.length });
  $('layersSum').textContent = count;
  for (const box of [$('filaments'), $('filaments2')]) {
    if (!box) continue;
    box.innerHTML = '';
    box.append(el('h3', { textContent: `${t('filaments')}: ${count}` }));
    const ol = el('ol');
    slots.forEach((sl, i) => {
      const names = [...new Set(sl.parts.map((p) => { const id = p.replace(/-\d+$/, ''); return state.params.layers[id] ? t('L_' + id) : p; }))];
      const sw = el('i'); sw.style.background = sl.color;
      ol.append(el('li', {}, sw, el('b', { textContent: t('slot', { n: i + 1 }) }), el('span', { textContent: names.join(', ') })));
    });
    box.append(ol);
    if (slots.length > 4) box.append(el('p', { className: 'warn', textContent: t('filamentsWarn') }));
  }
}

// ---- step 2: the preview, its light, and what is under the pointer ----------
const NAME_KIND = { buildings: 'building', roofs: 'building', water: 'water', paths: 'water', green: 'green', trees: 'green' };
function onHover(hit) {
  const tip = $('tip');
  const names = state.model && state.model.info.names;
  let found = null;
  if (hit && names && names.length && NAME_KIND[hit.id] && !isBlocking()) {
    const kind = NAME_KIND[hit.id], p = [hit.x, hit.y];
    for (const n of names) if (n.kind === kind && pointInRing(p, n.ring)) { found = n; break; }
  }
  if (!found) { tip.hidden = true; return; }
  const box = $('viewWrap').getBoundingClientRect();
  tip.textContent = found.name;
  tip.hidden = false;
  tip.style.left = Math.min(box.width - tip.offsetWidth - 8, Math.max(8, hit.clientX - box.left + 14)) + 'px';
  tip.style.top = Math.max(8, hit.clientY - box.top - tip.offsetHeight - 10) + 'px';
}
function ensurePreview() {
  if (preview) return;
  try {
    preview = new Preview($('view'), { onHover, textures: state.scene.textures, backdrop: state.scene.backdrop, moving: !QUERY.has('still') && !navigator.webdriver });
    preview.setLight(state.scene.az, state.scene.el);
    preview.setShadows(state.scene.shadows);
    if (state.model) preview.setLayers(state.model.layers, state.model.info);
  } catch (err) { state.failed = String(err.message || err); }
}
function renderLight() {
  const dirs = getLang() === 'it' ? ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const from = dirs[Math.round(state.scene.az / 45) % 8];
  $('sunAzOut').textContent = from + ' ' + state.scene.az + '°';
  $('sunElOut').textContent = state.scene.el + '°';
  $('lightSum').textContent = `${from}, ${state.scene.el}°`;
}
function initLight() {
  const light = () => {
    state.scene.az = Number($('sunAz').value); state.scene.el = Number($('sunEl').value);
    if (preview) preview.setLight(state.scene.az, state.scene.el);
    renderLight();
  };
  $('sunAz').addEventListener('input', light);
  $('sunEl').addEventListener('input', light);
  $('shadows').addEventListener('change', () => { state.scene.shadows = $('shadows').checked; if (preview) preview.setShadows(state.scene.shadows); });
  $('textures').addEventListener('change', () => { state.scene.textures = $('textures').checked; if (preview) preview.setTextures(state.scene.textures); });
  for (const id of ['retry', 'retry2']) $(id).addEventListener('click', () => generate());
  for (const id of ['backToArea', 'loadCancel']) $(id).addEventListener('click', () => goto(1));
  const table = () => { for (const b of document.querySelectorAll('#backdrop button')) b.setAttribute('aria-pressed', String(b.dataset.backdrop === state.scene.backdrop)); };
  for (const b of document.querySelectorAll('#backdrop button')) b.addEventListener('click', () => { state.scene.backdrop = b.dataset.backdrop; table(); if (preview) preview.setBackdrop(state.scene.backdrop); });
  table();
  setInterval(() => { if (!$('loading').hidden && state.busy) renderClock(); }, 500);
}

// ---- generation ----------------------------------------------------------------
function areaKey() {
  const b = state.bbox;
  if (!b) return '';
  const sh = state.shape ? state.shape.length + ':' + state.shape.reduce((a, p) => a + p[0] * 3 + p[1], 0).toFixed(6) : 'rect';
  return [b.w, b.s, b.e, b.n].map((v) => v.toFixed(6)).join(',') + '|' + sh;
}
/** True while the view must be covered: there is no model yet for the area on the map. */
const isBlocking = () => state.step > 1 && (!state.model || state.modelKey !== areaKey());
/** Something changed. Colours are put on at once; the model is made again only when its shape is another one. */
function markStale(ms = 350) {
  dress(); renderFilaments(); renderStats();
  const key = shapeKey(), have = key && cache.models.get(key);
  if (key && (key === state.shapeKey || have)) {
    clearTimeout(timer); state.queued = false;
    if (key !== state.shapeKey) show(have);
    if (state.busy && state.building !== key && running) running.stop();
    state.stale = false; state.failed = false;
    renderExport(); renderStatus(); renderAdvice();
    return;
  }
  state.stale = true;
  renderExport();
  if (state.step > 1) schedule(ms);
}
function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => { if (state.step > 1 && state.bbox) generate(); }, ms);
}
/** The loading card: how far, for how long, and a table where the model grows as the work goes on. */
/** What is on the bench right now, with the names and numbers of the chosen place. Nothing is announced that is not there. */
function caption() {
  const d = state.sketch, at = state.busy ? state.at || 'net' : 'net', n = (v) => v.toLocaleString(getLang());
  if (!d || at === 'net' || at === 'parse') return t('do_map');
  const has = { green: d.green.length, rivers: d.rivers.length, roads: d.roads.length, water: d.water.length || d.sea, buildings: d.count.buildings, trees: d.count.trees, boats: d.ferries.length };
  const key = { footprints: 'terrain', barriers: 'trees', vehicles: 'trees', furniture: 'trees', assemble: 'end', meshes: 'end' }[at] || at;
  let k = key; const back = ['terrain', 'green', 'rivers', 'roads', 'water', 'buildings', 'trees']; while (k in has && !has[k]) k = back[Math.max(0, back.indexOf(k) - 1)] || 'terrain';
  if (k === 'water') return d.name.water ? t('do_waterOf', { name: d.name.water }) : t(d.sea && !d.water.length ? 'do_sea' : 'do_water');
  return t('do_' + k, { h: n(d.drop), b: n(d.count.buildings), a: n(d.count.trees), r: n(d.count.roads) });
}
function renderClock() {
  const p = Math.min(0.99, Math.max(0.02, state.progress));
  $('loadTime').textContent = t('elapsed', { p: Math.round(p * 100), s: Math.round((performance.now() - (state.started || performance.now())) / 1000) });
  $('loadQuip').textContent = caption();
}
/** The framed piece of map, as it looks now: it becomes the sheet on the table while the model is made. */
function takeSnapshot() {
  state.snapshot = null;
  if (!map || !state.bbox) return;
  try {
    map.redraw();
    const cv = map.getCanvas(), k = cv.width / cv.clientWidth, b = state.bbox, a = map.project([b.w, b.n]), c = map.project([b.e, b.s]), w = c.x - a.x, h = c.y - a.y;
    if (!(w > 8 && h > 8)) return;
    const out = document.createElement('canvas'), z = 560 / Math.max(w, h); out.width = Math.round(w * z); out.height = Math.round(h * z);
    out.getContext('2d').drawImage(cv, a.x * k, a.y * k, w * k, h * k, 0, 0, out.width, out.height);
    state.snapshot = out;
  } catch { /* the table starts empty */ }
}
function renderStatus(stage) {
  const chip = $('status'), load = $('loading');
  if (state.step === 1) { chip.hidden = true; load.hidden = true; return; }
  const blocking = isBlocking();
  load.hidden = !blocking;
  $('view').classList.toggle('covered', blocking);
  if (blocking) {
    chip.hidden = true;
    $('tip').hidden = true;
    const failed = !!state.failed && !state.busy;
    load.classList.toggle('failed', failed);
    $('loadTitle').textContent = failed ? t('errorTitle') : t('loadTitle');
    $('loadError').hidden = !failed;
    $('loadErrorText').textContent = failed ? state.failed : '';
    $('loadStage').hidden = $('loadBarBox').hidden = $('loadNote').hidden = $('loadTime').hidden = $('loadQuip').hidden = $('loadCancel').hidden = failed;
    renderClock();
    if (stage) $('loadStage').textContent = stage;
    else if (!state.busy) $('loadStage').textContent = t('loadNet');
    $('loadBar').style.width = Math.round(Math.max(0.04, state.progress) * 100) + '%';
    $('loadNote').textContent = state.tier === 'city' ? '' : t('loadNote');
    return;
  }
  if (state.busy) {
    chip.hidden = false; chip.className = 'status';
    $('statusText').textContent = t('stale') + (stage ? ': ' + stage.toLowerCase() : '…');
    const done = Math.round(Math.max(0.02, Math.min(0.99, state.progress)) * 100); $('statusPct').textContent = done + '%'; $('statusBar').style.width = done + '%';
    $('retry').hidden = true;
  } else if (state.failed || state.noOsm) {
    chip.hidden = false; chip.className = 'status bad'; $('statusPct').textContent = '';
    $('statusText').textContent = state.failed ? t('errorTitle') + '. ' + state.failed : t('osmMissing');
    $('retry').hidden = false;
  } else chip.hidden = true;
}
function setProgress(key) {
  const i = STAGES.indexOf(key);
  if (i >= 0) state.progress = Math.max(state.progress, (i + 0.5) / STAGES.length);
}
function logLine(text) {
  const li = el('li', { className: 'run', textContent: text });
  $('log').append(li);
  renderStatus(text);
  const t0 = performance.now();
  return {
    li,
    set: (extra) => { li.textContent = text + ', ' + extra; },
    done: (extra) => { li.className = ''; li.textContent = `${text}${extra ? ', ' + extra : ''} (${((performance.now() - t0) / 1000).toFixed(1)} s)`; },
    fail: (msg) => { li.className = 'fail'; li.textContent = `${text}: ${msg}`; },
  };
}

async function generate() {
  if (!state.bbox) return;
  const goal = shapeKey();
  if (state.busy) { if (state.building === goal) return; state.queued = true; if (running) running.stop(); return; }
  clearTimeout(timer);
  state.busy = true; state.building = goal; state.failed = false; state.stale = false; state.progress = 0; state.sketch = null;
  if (isBlocking() && table) { table.setColours(Object.fromEntries(Object.entries(state.params.layers).map(([id, L]) => [id, L.colors]))); table.reset(state.snapshot, state.snapshot ? state.snapshot.height / state.snapshot.width : 1); }
  $('error').hidden = true; $('warnings').innerHTML = ''; $('log').innerHTML = '';
  renderStatus(t('loadNet'));
  const started = state.started = performance.now();
  const warnings = [];
  const key = areaKey();
  try {
    const bbox = { ...state.bbox }, shape = state.shape ? state.shape.map((p) => p.slice()) : null;
    const geo = makeProjection(bbox), tier = state.tier;
    const params = collectParams();
    const boxKey = [bbox.w, bbox.s, bbox.e, bbox.n].map((v) => v.toFixed(6)).join(',');
    let dem, aerial = null, osmText = null, elements = null;
    {
      const wantOsm = LAYER_ORDER.some((id) => id !== 'terrain' && params.layers[id].on);
      const osmJob = (async () => {
        if (!wantOsm) return null;
        const line = logLine(t('p_osm'));
        const k = boxKey + tier;
        if (cache.osm.has(k)) { line.done(t('cached')); return cache.osm.get(k); }
        // close up, what stands on the pavements is asked for as well
        const street = tier === 'city' && Math.max(geo.widthM, geo.heightM) <= LIMITS.streetKm * 1000;
        const stored = await loadOsm(bbox, tier, street);
        if (stored) { cache.osm.clear(); cache.osm.set(k, stored.text); line.done(t('cachedFrom', { d: new Date(stored.time).toLocaleDateString(getLang()) })); return stored.text; }
        const wide = padded(bbox, tier);
        // a busy server answers "try later" at once: wait a little and ask again before giving up
        const ROUNDS = 3;
        for (let round = 1; ; round++) {
          try {
            const text = await fetchOsm(wide, tier, (h) => line.set(t('p_server', { h })), { street });
            cache.osm.clear(); cache.osm.set(k, text);
            saveOsm(wide, tier, street, text);
            line.done((text.length / 1e6).toFixed(1) + ' MB');
            return text;
          } catch (err) {
            if (round >= ROUNDS) { line.fail(err.message); warnings.push('noOsm'); return null; }
            const note = t('osmRetry', { a: round + 1, b: ROUNDS });
            line.set(note); renderStatus(note);
            await new Promise((r) => setTimeout(r, 2500 * round));
          }
        }
      })();
      const demJob = (async () => {
        const line = logLine(t('p_dem'));
        if (cache.dem.has(boxKey)) { line.done(t('cached')); return cache.dem.get(boxKey); }
        try {
          const d = await fetchDem(bbox, geo.widthM, geo.heightM, 321, (a, b) => line.set(t('p_tiles', { a, b })));
          cache.dem.clear(); cache.dem.set(boxKey, d);
          line.done(`${d.nx} × ${d.ny}`);
          return d;
        } catch (err) { line.fail(err.message); throw err; }
      })();
      const photoJob = (async () => {
        if (!params.photo || tier !== 'city') return null;
        const line = logLine(t('p_photo'));
        if (cache.photo && cache.photo.key === boxKey) { line.done(t('cached')); return cache.photo.data; }
        try { const data = await fetchAerial(bbox, geo.widthM, geo.heightM, (a, b) => line.set(t('p_tiles', { a, b }))); cache.photo = { key: boxKey, data }; line.done(); return data; }
        catch (err) { line.fail(err.message); warnings.push('noPhoto'); return null; }
      })();
      [osmText, dem, aerial] = await Promise.all([osmJob, demJob, photoJob]);
    }
    setProgress('net');
    const result = await runWorker({ bbox, shape, dem: { nx: dem.nx, ny: dem.ny, data: dem.data }, aerial, osmText, elements, params, sketch: isBlocking() });
    warnings.push(...result.warnings);
    const entry = { key: goal, area: key, model: { layers: result.layers, info: result.info }, noOsm: warnings.includes('noOsm') };
    if (!entry.noOsm) cache.models.set(goal, entry);
    if (!isBlocking() && shapeKey() !== goal && cache.models.has(shapeKey())) state.stale = false; else show(entry);
    logLine(t('p_done', { s: ((performance.now() - started) / 1000).toFixed(1) })).li.className = '';
  } catch (err) {
    if (err.superseded) { state.busy = false; state.building = ''; const again = state.queued || state.stale; state.queued = false; if (again) schedule(10); else renderStatus(); return; }
    state.failed = String(err.message || err);
    $('error').hidden = false;
    $('errorText').textContent = state.failed;
  }
  for (const w of [...new Set(warnings)]) $('warnings').append(el('li', { textContent: t('w_' + w) }));
  state.busy = false; state.building = '';
  // four filaments means four: with water in the model, greenery gives up its colour
  if (state.preset === 'four' && state.model && !state.failed) {
    const wet = state.model.layers.some((l) => ['water', 'rivers', 'sea'].includes(l.id));
    if (wet !== state.presetWet) applyPreset('four');
  }
  renderStats(); renderFilaments(); renderExport(); renderStatus(); renderAdvice();
  state.queued = false;
  if (!state.failed && shapeKey() !== state.shapeKey) markStale(30);
}

function runWorker(payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    let line = null, last = '';
    const quit = () => { running = null; worker.terminate(); };
    running = { stop() { quit(); reject(Object.assign(new Error('superseded'), { superseded: true })); } };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'sketch') { state.sketch = m.data; table.setData(m.data); } else if (m.type === 'progress') {
        table.stage(m.key); state.at = m.key;
        const label = t('p_' + m.key);
        setProgress(m.key);
        if (label !== last) { if (line) line.done(); line = logLine(label); last = label; }
      } else if (m.type === 'done') { if (line) line.done(); quit(); resolve(m); }
      else if (m.type === 'error') { if (line) line.fail(m.message); quit(); reject(new Error(m.message)); }
    };
    worker.onerror = (e) => { quit(); reject(new Error(e.message || 'worker error')); };
    worker.postMessage(payload);
  });
}

function renderStats() {
  const box = $('stats');
  if (!box) return;
  if (!state.model) { box.hidden = true; return; }
  const { layers, info } = state.model;
  const n = (v) => Math.round(v).toLocaleString(getLang());
  box.innerHTML = '';
  box.append(el('span', { className: 'sum', textContent: `${t('stats')}: ${info.widthMm.toFixed(0)} × ${info.heightMm.toFixed(0)} × ${info.topMm.toFixed(1)} mm, 1 : ${n(info.scale)}` }));
  const byId = new Map();
  for (const l of layers) { if (!byId.has(l.id)) byId.set(l.id, { tris: 0, colors: [] }); const g = byId.get(l.id); g.tris += l.indices.length / 3; g.colors.push(l.color); }
  for (const [id, g] of byId) {
    const name = el('span');
    for (const c of g.colors) { const i = el('i'); i.style.background = c; name.append(i); }
    name.append(t('L_' + id));
    box.append(name, el('span', { textContent: n(g.tris) }));
  }
  box.append(el('b', { textContent: t('triangles') }), el('b', { textContent: n(layers.reduce((a, l) => a + l.indices.length / 3, 0)) }));
  for (const [k, v] of [['buildingsN', info.buildings], ['roofsN', info.roofs], ['windowsN', info.windows], ['treesN', info.trees], ['vehiclesN', info.vehicles], ['furnitureN', info.furniture], ['boatsN', info.boats]]) {
    if (v) box.append(el('span', { textContent: t(k) }), el('span', { textContent: n(v) }));
  }
  box.hidden = false;
}

// ---- step 3: export ----------------------------------------------------------
function renderExport() {
  const fmt = (document.querySelector('input[name="fmt"]:checked') || {}).value || 'bambu', p = printerNow(), set = p.nozzles && p.nozzles[nozzleNow()];
  $('fmtNote').textContent = t('fmtNote_' + fmt);
  $('bambuOpts').hidden = fmt !== 'bambu' || !set;
  $('printerBox').textContent = set ? t(p.brand === 'Bambu Lab' ? 'readyNote' : 'readyNoteOrca', { p: set[0], q: set[1], f: set[2] }) : '';
  const who = p.custom ? t('customPrinter') : `${p.brand} ${p.name}`;
  $('readyFor').textContent = t(state.params.printer === 'resin' ? 'readyResin' : p.custom && fmt === 'bambu' ? 'readyOwn' : 'readyFor', { p: who, n: nozzleNow().replace('.', getLang() === 'it' ? ',' : '.') });
  const ready = !!state.model && !state.busy && !state.stale && state.modelKey === areaKey();
  $('filaments2').hidden = fmt === 'solid';
  $('download').disabled = !ready;
  $('exportHelp').hidden = ready;
  $('keep').hidden = !ready || state.step < 2;
  renderFilaments();
}
/** All the parts melted into one closed solid. Done aside, so that the page does not freeze. */
function joinParts(parts) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./join-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { w.terminate(); if (e.data.error) reject(new Error(e.data.error)); else resolve({ id: 'model', k: 0, ...e.data }); };
    w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'worker error')); };
    w.postMessage({ parts: parts.map((l) => ({ positions: l.positions, indices: l.indices })) });
  });
}
/** One model out as a file, for the chosen printer. Used by the Export step and by the saved models. */
function exportModel(model, off, fmt, title, say) {
  const name = ((title || '').trim() || 'plastico').replace(/[^\p{L}\p{N} ._-]+/gu, '-');
  say(t('preparing'));
  const parts = gather(model.layers.filter((l) => !off.has(l.id))), i = model.info, p = printerNow(), set = p.nozzles && p.nozzles[nozzleNow()];
  setTimeout(async () => {
    try {
      if (fmt === 'solid') await save(writeStl(await joinParts(parts)), name + '.stl', 'model/stl');
      else if (fmt === 'stl') await save(writeStlZip(parts), name + '-stl.zip', 'application/zip');
      else {
        const { bytes } = write3mf(parts, {
          title: name, credits: 'Map data © OpenStreetMap contributors (ODbL). Elevation: Mapzen/Tilezen terrain tiles. Roofs and greenery traced from Esri World Imagery.',
          description: `Plastico, 1:${Math.round(i.scale)}, ${i.widthMm.toFixed(0)} x ${i.heightMm.toFixed(0)} mm`,
        }, { flavor: fmt, filamentColors: $('withColors').checked && !!set, profile: { bed: p.bed, nozzle: nozzleNow(), ...(set ? { printer: set[0], process: set[1], filament: set[2] } : {}) } });
        await save(bytes, name + '.3mf', 'model/3mf');
      }
      say('');
    } catch (err) { say(String(err.message || err)); }
  }, 30);
}
function initExport() {
  for (const r of document.querySelectorAll('input[name="fmt"]')) r.addEventListener('change', renderExport);
  $('withColors').addEventListener('change', renderExport);
  $('download').addEventListener('click', () => {
    if (!state.model) return;
    const off = new Set(Object.entries(state.params.layers).filter(([, L]) => !L.on).map(([id]) => id));
    exportModel(state.model, off, document.querySelector('input[name="fmt"]:checked').value, $('fileName').value, (m) => { $('exportStatus').textContent = m; });
  });
}
const save = (bytes, name, type) => shareFile(bytes, name, type);

// ---- boot --------------------------------------------------------------------
function init() {
  for (const b of document.querySelectorAll('.steps button')) b.addEventListener('click', () => goto(Number(b.dataset.step)));
  $('prev').addEventListener('click', () => goto(state.step - 1));
  $('next').addEventListener('click', () => goto(state.step + 1));
  $('zoomIn').addEventListener('click', () => preview && preview.zoom(0.8));
  $('zoomOut').addEventListener('click', () => preview && preview.zoom(1.25));
  $('fit').addEventListener('click', () => preview && preview.fit());
  $('full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen(); else if ($('viewWrap').requestFullscreen) $('viewWrap').requestFullscreen();
  });
  if (QUERY.has('vehicles')) state.params.layers.vehicles.on = true;
  if (QUERY.get('detail')) { state.params.detail = Math.max(-2, Math.min(2, Number(QUERY.get('detail')))); $('detail').value = state.params.detail; }
  if (QUERY.get('facade')) state.params.facade = QUERY.get('facade');
  if (QUERY.has('waves')) state.params.waves = true;
  for (const b of document.querySelectorAll('#presets button')) b.addEventListener('click', () => applyPreset(b.dataset.preset));
  table = new SketchTable($('table'));
  setRefs(); initArea(); initSize(); initLight(); initExport(); initLang();
  initVivo({ state, preview: () => preview, exportModel,
    printerLine: () => { const p = printerNow(); return t(state.params.printer === 'resin' ? 'readyResin' : 'readyFor', { p: p.custom ? t('customPrinter') : `${p.brand} ${p.name}`, n: nozzleNow().replace('.', getLang() === 'it' ? ',' : '.') }); },
    colourFormat: () => (printerNow().brand === 'Prusa' ? 'standard' : 'bambu') });
  setFormat(); setShape(QUERY.get('shape') || 'rect');
  if (QUERY.get('preset')) applyPreset(QUERY.get('preset'));
  goto(1);
  initMap().then(() => {
    if (QUERY.get('step')) goto(Number(QUERY.get('step')));
  });
}
init();
window.__plastico = { state, generate, goto, setShape, applyPreset, get preview() { return preview; }, get map() { return map; } };
