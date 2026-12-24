// The shelf: models kept in this browser (or in the app), to explore again or to print later.
// The light part of each (name, picture) is listed at once; the heavy part (the meshes) is read only when opened.
const DB = 'plastico-shelf';
function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('models', { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
const wait = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

export async function listShelf() { try { const db = await open(); return (await wait(db.transaction('items').objectStore('items').getAll())).sort((a, b) => b.time - a.time); } catch { return []; } }
export async function saveShelf(item, model) {
  const db = await open(), tx = db.transaction(['items', 'models'], 'readwrite');
  tx.objectStore('items').put(item); tx.objectStore('models').put({ id: item.id, ...model });
  await done(tx);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});     // ask the browser not to clear it on its own
}
export async function loadShelf(id) { const db = await open(), tx = db.transaction(['items', 'models']); const [item, model] = await Promise.all([wait(tx.objectStore('items').get(id)), wait(tx.objectStore('models').get(id))]); return item && model ? { item, model } : null; }
export async function removeShelf(id) { const db = await open(), tx = db.transaction(['items', 'models'], 'readwrite'); tx.objectStore('items').delete(id); tx.objectStore('models').delete(id); await done(tx); }
export async function renameShelf(id, name) { const db = await open(), tx = db.transaction('items', 'readwrite'), st = tx.objectStore('items'), it = await wait(st.get(id)); if (it) { it.name = name; st.put(it); } await done(tx); }
