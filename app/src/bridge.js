// What only the iPhone app can do: ask the network without a browser's limits, open the share sheet, open AR.
// On the web each of these has a plain fallback, so the same code runs in both.
const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.plastico;
export const isApp = !!handler;
if (isApp) document.documentElement.classList.add('in-app');

function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
function unb64(text) { const s = atob(text), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }

/** Live sources that do not let a web page read them are asked by the app itself. */
export async function netFetch(url, binary) {
  if (isApp) {
    const r = await handler.postMessage({ op: 'fetch', url });
    if (!r || r.status < 200 || r.status > 299) throw new Error('HTTP ' + (r && r.status));
    const bytes = unb64(r.body); return binary ? bytes : JSON.parse(new TextDecoder().decode(bytes));
  }
  const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status);
  return binary ? new Uint8Array(await r.arrayBuffer()) : r.json();
}

/** Hands a file to the person: the share sheet in the app, a download in a browser. */
export async function shareFile(bytes, name, type) {
  if (isApp) { await handler.postMessage({ op: 'share', name, body: b64(bytes) }); return; }
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const probe = document.createElement('a');
/** AR Quick Look exists in the app and in Safari on iPhone and iPad. */
export const canAR = isApp || (probe.relList && probe.relList.supports && probe.relList.supports('ar'));
export async function openAR(bytes, name) {
  if (isApp) { await handler.postMessage({ op: 'ar', name: name + '.usdz', body: b64(bytes) }); return; }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'model/vnd.usdz+zip' })), a = document.createElement('a');
  a.href = url; a.download = name + '.usdz';
  if (canAR) { a.rel = 'ar'; a.append(document.createElement('img')); }
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function tap() { if (isApp) handler.postMessage({ op: 'tap' }).catch(() => {}); }
