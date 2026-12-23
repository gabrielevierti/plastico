import { Preview } from '../app/src/preview.js';
import { setLang } from '../app/src/i18n.js';

const STR = {
  it: {
    navSteps: 'Come funziona', navScale: 'Dettaglio', navPrint: 'Stampa',
    h1: 'Stampa in 3D il posto che vuoi.',
    lead: 'Scegli una zona sulla mappa. Plastico la ricostruisce con edifici, tetti, strade, binari, alberi, acqua e rilievo, e ti dà un file a colori pronto per lo slicer. Gratis, nel browser, senza account.',
    open: 'Apri Plastico', tryDemo: 'Prova la città di esempio',
    partsTitle: 'Un pezzo per ogni colore.',
    partsText: 'Il modello non è un blocco dipinto: ogni colore è un solido chiuso che si incastra negli altri senza sovrapporsi. Nello slicer ogni pezzo arriva già con il suo filamento.',
    heroNote: 'Città inventata, scala 1 : {scale}. {b} edifici, {w} finestre, {t} alberi, {v} veicoli.',
    stepsTitle: 'Dalla mappa al piano di stampa in tre passi',
    s1: 'Area', s1t: 'Cerca un luogo e inquadralo. Rettangolo, cerchio, esagono, la sagoma presa da una tua immagine, oppure un contorno tracciato a mano libera e ritoccato punto per punto.',
    s2: 'Modello', s2t: 'Dimensioni, livelli, colori e luce in un posto solo. Il modello si aggiorna mentre regoli; passa sopra un monumento per leggerne il nome.',
    s3: 'Esporta', s3t: '3MF per Bambu Studio e OrcaSlicer, 3MF standard, oppure uno STL per pezzo.',
    scaleTitle: 'Il dettaglio segue la scala',
    scaleLead: 'Quello che in stampa sarebbe più sottile di un millimetro non esce dall\'ugello. Plastico decide cosa disegnare in base alla scala.',
    scA: 'Angolo di strada', scB: 'Quartiere', scC: 'Territorio',
    listA: ['Finestre, balconi, cornicioni e portoni', 'Mezzeria, corsie, linee di arresto e strisce pedonali', 'Tetti a falde veri, con i comignoli; parapetti sui tetti piani', 'Lampioni, paletti, semafori, cartelli, ingressi della metro con le scale', 'Auto, autobus e tram, se li vuoi'],
    listB: ['Muri e tetti in più colori', 'Strade larghe secondo la loro classe, con curve morbide', 'Mura e portici sottili ingrossati quanto basta per stamparli', 'Parchi e boschi in due verdi', 'Laghi sempre in piano, fiumi incassati'],
    listC: ['Rilievo in fasce di quota', 'Centri abitati come macchie in leggero rilievo', 'Strade maggiori e ferrovie, sottili', 'Mare ricavato dalla linea di costa, laghi e fiumi', 'I singoli edifici spariscono: sarebbero polvere'],
    realTitle: 'Luoghi veri, usciti dall\'app', realLead: 'Schermate dell\'app con dati reali di OpenStreetMap, nessun ritocco oltre al ritaglio.',
    r1: 'Milano, CityLife', r2: 'Como e il primo bacino', r3: 'Sponde di un lago alpino', r4: 'Una valle intera, 15 km di lato',
    printTitle: 'Pensato per le stampanti a più colori',
    p1: 'Solidi chiusi', p1t: 'Ogni pezzo è un volume chiuso calcolato con Manifold. Lo slicer non deve riparare niente.',
    p2: 'Nessuna sovrapposizione', p2t: 'Strade, acqua e verde sono scavati nel terreno, gli edifici nei marciapiedi. Due colori non occupano mai lo stesso spazio.',
    p3: 'Filamenti già assegnati', p3t: 'Nel 3MF per Bambu Studio e OrcaSlicer ogni pezzo porta il numero del suo filamento. Stesso colore, stesso filamento: così resti in un AMS.',
    p4: 'Filamento o resina', p4t: 'Con l\'ugello da 0,4 niente scende sotto il millimetro. Scegliendo la resina i dettagli possono essere grandi la metà e compaiono a scale più piccole.',
    p5: 'Un colore solo, o da dipingere', p5t: 'La tavolozza a un colore accentua i gradini e incide la segnaletica nelle strade: si capisce cosa è cosa anche senza colori, e il pennello ha dove appoggiarsi.',
    p6: 'Fianchi puliti', p6t: 'Strade, verde e acqua si fermano a un millimetro dal bordo: i lati della base sono una parete sola, di un colore solo.',
    foot1: 'Plastico è software libero, licenza MIT. Funziona tutto nel tuo browser: nessun account, nessun file caricato.',
    foot2: 'Dati: © OpenStreetMap contributors (ODbL), Mapzen/Tilezen terrain tiles, OpenFreeMap, Photon.',
    L: { terrain: 'Terreno', green: 'Verde', water: 'Laghi', rivers: 'Fiumi', sea: 'Mare', roads: 'Strade', markings: 'Segnaletica', urban: 'Centri abitati', paths: 'Marciapiedi e piazze', rails: 'Binari', buildings: 'Muri', roofs: 'Tetti', trees: 'Alberi', vehicles: 'Veicoli', furniture: 'Arredo urbano', boats: 'Barche' },
  },
  en: {
    navSteps: 'How it works', navScale: 'Detail', navPrint: 'Printing',
    h1: '3D print any place you like.',
    lead: 'Pick an area on the map. Plastico rebuilds it with buildings, roofs, streets, tracks, trees, water and relief, and hands you a colour file ready for your slicer. Free, in the browser, no account.',
    open: 'Open Plastico', tryDemo: 'Try the sample town',
    partsTitle: 'One part for every colour.',
    partsText: 'The model is not a painted block: each colour is a closed solid that slots into the others without overlapping. In the slicer every part arrives with its filament already set.',
    heroNote: 'An invented town at 1 : {scale}. {b} buildings, {w} windows, {t} trees, {v} vehicles.',
    stepsTitle: 'From the map to the print bed in three steps',
    s1: 'Area', s1t: 'Search for a place and frame it. Rectangle, circle, hexagon, a shape taken from a picture of yours, or an outline traced freehand and adjusted point by point.',
    s2: 'Model', s2t: 'Size, layers, colours and light in one place. The model updates as you adjust; hover a landmark to read its name.',
    s3: 'Export', s3t: '3MF for Bambu Studio and OrcaSlicer, standard 3MF, or one STL per part.',
    scaleTitle: 'Detail follows scale',
    scaleLead: 'Anything that would print thinner than a millimetre never leaves the nozzle. Plastico decides what to draw from the scale.',
    scA: 'Street corner', scB: 'Neighbourhood', scC: 'Region',
    listA: ['Windows, balconies, cornices and front doors', 'Centre lines, lanes, stop lines and zebra crossings', 'True pitched roofs with chimneys; parapets on flat roofs', 'Lamps, bollards, traffic lights, signs, underground entrances with stairs', 'Cars, buses and trams, if you want them'],
    listB: ['Walls and roofs in several colours', 'Streets as wide as their class, with smooth bends', 'Thin walls and arcades thickened just enough to print', 'Parks and woods in two greens', 'Lakes always level, rivers sunken'],
    listC: ['Relief in elevation bands', 'Built-up areas as slightly raised patches', 'Major roads and railways, kept thin', 'Sea derived from the coastline, lakes and rivers', 'Single buildings disappear: they would be dust'],
    realTitle: 'Real places, straight from the app', realLead: 'Screenshots of the app with real OpenStreetMap data, cropped and otherwise untouched.',
    r1: 'Milan, CityLife', r2: 'Como and its bay', r3: 'The shores of an Alpine lake', r4: 'A whole valley, 15 km a side',
    printTitle: 'Made for multicolour printers',
    p1: 'Closed solids', p1t: 'Every part is a closed volume computed with Manifold. The slicer has nothing to repair.',
    p2: 'No overlaps', p2t: 'Streets, water and greenery are cut into the terrain, buildings into the pavements. Two colours never share the same space.',
    p3: 'Filaments already assigned', p3t: 'In the 3MF for Bambu Studio and OrcaSlicer every part carries its filament number. Same colour, same filament: that is how you stay within one AMS.',
    p4: 'Filament or resin', p4t: 'With a 0.4 nozzle nothing goes under a millimetre. Choose resin and details can be half the size, and appear at smaller scales.',
    p5: 'One colour, or ready to paint', p5t: 'The one-colour palette deepens the steps and engraves the road markings: you can tell what is what without colours, and a brush has edges to follow.',
    p6: 'Clean sides', p6t: 'Streets, greenery and water stop a millimetre short of the edge: the sides of the base are one wall, in one colour.',
    foot1: 'Plastico is free software under the MIT licence. It all runs in your browser: no account, no upload.',
    foot2: 'Data: © OpenStreetMap contributors (ODbL), Mapzen/Tilezen terrain tiles, OpenFreeMap, Photon.',
    L: { terrain: 'Terrain', green: 'Greenery', water: 'Lakes', rivers: 'Rivers', sea: 'Sea', roads: 'Streets', markings: 'Road markings', urban: 'Built-up areas', paths: 'Pavements and squares', rails: 'Tracks', buildings: 'Walls', roofs: 'Roofs', trees: 'Trees', vehicles: 'Vehicles', furniture: 'Street furniture', boats: 'Boats' },
  },
};

const $ = (id) => document.getElementById(id);
let lang = 'it', hero = null, scaleTab = 'a', shot = '1';

function applyLang(l) {
  lang = STR[l] ? l : 'it';
  setLang(lang, STR);
  for (const b of document.querySelectorAll('.lang button')) b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  for (const a of document.querySelectorAll('a[href^="app/"]')) {
    const u = new URL(a.getAttribute('href'), location.href);
    u.searchParams.set('lang', lang);
    a.href = u.href;
  }
  renderParts(); renderScale(); renderShot();
}

function renderParts() {
  if (!hero) return;
  const list = $('partsList');
  list.innerHTML = '';
  const seen = new Map();
  for (const p of hero.parts) { if (!seen.has(p.id)) seen.set(p.id, []); seen.get(p.id).push(p.color); }
  for (const [id, colors] of seen) {
    const li = document.createElement('li');
    for (const c of colors) { const i = document.createElement('i'); i.style.background = c; li.append(i); }
    li.append(STR[lang].L[id] || id);
    list.append(li);
  }
  const i = hero.info;
  $('heroNote').textContent = STR[lang].heroNote.replace('{scale}', i.scale.toLocaleString(lang)).replace('{b}', i.buildings).replace('{w}', (i.windows || 0).toLocaleString(lang)).replace('{t}', i.trees).replace('{v}', i.vehicles);
}

function renderScale() {
  for (const b of document.querySelectorAll('#scaleTabs button')) b.setAttribute('aria-pressed', String(b.dataset.scale === scaleTab));
  $('scaleShot').src = `landing/shots/scale-${scaleTab}.webp`;
  $('scaleShot').alt = STR[lang]['sc' + scaleTab.toUpperCase()];
  const ul = $('scaleList');
  ul.innerHTML = '';
  for (const s of STR[lang]['list' + scaleTab.toUpperCase()]) { const li = document.createElement('li'); li.textContent = s; ul.append(li); }
}

function renderShot() {
  for (const b of document.querySelectorAll('#stepList button')) b.setAttribute('aria-pressed', String(b.dataset.shot === shot));
  $('stepShot').src = shot === '1' ? 'landing/shots/step1.svg' : `landing/shots/step${shot}-${lang}.webp`;
  $('stepShot').alt = STR[lang]['s' + shot];
}

async function initHero() {
  const [meta, buf] = await Promise.all([
    fetch('landing/hero.json').then((r) => r.json()),
    fetch('landing/hero.bin').then((r) => r.arrayBuffer()),
  ]);
  hero = meta;
  const parts = meta.parts.map((p) => ({
    ...p, glassFrom: p.glassFrom ?? p.nt * 3,
    positions: new Float32Array(buf, p.pos, p.nv * 3),
    indices: p.small ? new Uint16Array(buf, p.idx, p.nt * 3) : new Uint32Array(buf, p.idx, p.nt * 3),
  }));
  renderParts();
  let view;
  try {
    view = new Preview($('hero3d'), { interactive: false, autoRotate: 3 });
  } catch { $('hero3d').classList.add('noGl'); return; }
  view.setLight(285, 36);
  view.setLayers(parts, meta.info);
  const frame = () => { view.fit(view.az ?? -38, 27, innerWidth < 800 ? 2.6 : 1.8); };
  frame();
  // The model sits to the right of the headline on wide screens.
  const shift = () => { view.camera.setViewOffset(innerWidth, innerHeight, innerWidth > 900 ? -innerWidth * 0.24 : 0, innerWidth > 900 ? -innerHeight * 0.02 : innerHeight * 0.16, innerWidth, innerHeight); view.render(); };
  shift();
  addEventListener('resize', shift);

  const wrap = $('hero'), copy = $('heroCopy'), partsCopy = $('partsCopy');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const onScroll = () => {
    const span = wrap.offsetHeight - innerHeight;
    const p = Math.max(0, Math.min(1, scrollY / span));
    const e = Math.max(0, Math.min(1, (p - 0.12) / 0.6));
    const ease = e * e * (3 - 2 * e);
    view.explode(still ? 0 : ease * meta.info.widthMm * 0.02);
    copy.style.opacity = String(Math.max(0, 1 - p * 3.2));
    copy.style.pointerEvents = p > 0.25 ? 'none' : '';
    partsCopy.style.opacity = String(Math.max(0, Math.min(1, (p - 0.42) * 4)));
    view.paused = p >= 1;
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  window.__hero = view;
}

for (const b of document.querySelectorAll('.lang button')) {
  b.addEventListener('click', () => { applyLang(b.dataset.lang); try { localStorage.setItem('plastico.lang', b.dataset.lang); } catch { /* ignore */ } });
}
for (const b of document.querySelectorAll('#scaleTabs button')) b.addEventListener('click', () => { scaleTab = b.dataset.scale; renderScale(); });
for (const b of document.querySelectorAll('#stepList button')) {
  const pick = () => { shot = b.dataset.shot; renderShot(); };
  b.addEventListener('click', pick);
  b.addEventListener('mouseenter', pick);
  b.addEventListener('focus', pick);
}
const top = document.querySelector('.top');
const solid = () => top.classList.toggle('solid', scrollY > $('hero').offsetHeight - 70);
addEventListener('scroll', solid, { passive: true });
solid();
let start = (navigator.language || 'it').toLowerCase().startsWith('it') ? 'it' : 'en';
try { start = localStorage.getItem('plastico.lang') || start; } catch { /* private mode */ }
start = new URLSearchParams(location.search).get('lang') || start;
applyLang(start);
initHero();
