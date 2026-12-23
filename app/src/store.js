// What has been downloaded stays in this browser, so the map servers are asked as
// little as possible: a zone already seen, or lying inside one already seen, needs
// no request at all. Map data is kept for 30 days, elevation tiles for good.

const DB = 'plastico', STORE = 'osm', MAX_AGE = 30 * 864e5, MAX_BYTES = 180e6;

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const wait = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export const contains = (a, b) => a.w <= b.w + 1e-9 && a.s <= b.s + 1e-9 && a.e >= b.e - 1e-9 && a.n >= b.n - 1e-9;
const area = (b) => (b.e - b.w) * (b.n - b.s);

/** The best stored entry for a request, or null. Entries carry {id, bbox, tier, street, time}. */
export function pickEntry(list, bbox, tier, street, now = Date.now()) {
  const fits = list.filter((e) => e.tier === tier && (e.street || !street) && now - e.time < MAX_AGE && contains(e.bbox, bbox) && area(e.bbox) <= area(bbox) * 30);
  return fits.sort((a, b) => area(a.bbox) - area(b.bbox))[0] || null;
}

/** A little more than was asked for, so that nudging the frame does not mean downloading again. */
export function padded(b, tier) {
  const k = tier === 'city' ? 0.15 : 0.08, dx = (b.e - b.w) * k, dy = (b.n - b.s) * k;
  return { w: b.w - dx, e: b.e + dx, s: b.s - dy, n: b.n + dy };
}

// The index (without the bulky text) lives in localStorage; the texts in IndexedDB.
const INDEX = 'plastico.osm3';
const readIndex = () => { try { return JSON.parse(localStorage.getItem(INDEX)) || []; } catch { return []; } };
const writeIndex = (list) => { try { localStorage.setItem(INDEX, JSON.stringify(list)); } catch { /* private mode */ } };

export async function loadOsm(bbox, tier, street) {
  try {
    const hit = pickEntry(readIndex(), bbox, tier, street);
    if (!hit) return null;
    const db = await open();
    const row = await wait(db.transaction(STORE).objectStore(STORE).get(hit.id));
    db.close();
    return row ? { text: await row.data.text(), time: hit.time } : null;
  } catch { return null; }
}
export async function saveOsm(bbox, tier, street, text) {
  try {
    const now = Date.now(), entry = { id: now + '-' + Math.random().toString(36).slice(2, 7), bbox, tier, street, time: now, size: text.length };
    const old = readIndex();
    // the new entry replaces what it covers; then the oldest go, until everything fits
    let keep = old.filter((e) => now - e.time < MAX_AGE && !(e.tier === tier && (street || !e.street) && contains(bbox, e.bbox)));
    keep.sort((a, b) => b.time - a.time);
    let total = text.length;
    keep = keep.filter((e) => (total += e.size) <= MAX_BYTES);
    const db = await open(), tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
    st.put({ id: entry.id, data: new Blob([text]) });
    for (const e of old) if (!keep.includes(e)) st.delete(e.id);
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
    db.close();
    writeIndex([entry, ...keep]);
  } catch { /* storage full or unavailable: the app works without it */ }
}
/** Forget what covers this zone, so that the next request downloads it afresh. */
export function forgetOsm(bbox) { writeIndex(readIndex().filter((e) => !contains(e.bbox, bbox))); }

/** fetch(), but a tile already downloaded comes from the browser's own store. */
export async function fetchTile(url) {
  let box = null;
  try { box = await caches.open('plastico-tiles'); const hit = await box.match(url); if (hit) return hit; } catch { /* no Cache API */ }
  const res = await fetch(url);
  if (res.ok && box) box.put(url, res.clone()).catch(() => {});
  return res;
}
