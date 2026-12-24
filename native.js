/* Talks to the Android side (LeafNative) directly. No Capacitor JavaScript runtime needed. */

export const hasNative = () => !!window.LeafNative;

/* ---------- NFC ---------- */
let tagCb = null, readyCb = null, errCb = null;
window.__leafTag = id => { if (tagCb) tagCb(String(id)); };
window.__leafNfcReady = () => { if (readyCb) readyCb(); };
window.__leafNfcError = msg => { if (errCb) errCb(msg); };

export function nfcStart(onTag) {
  return new Promise((resolve, reject) => {
    tagCb = onTag;
    readyCb = () => {
      readyCb = errCb = null;
      resolve(() => {
        tagCb = null;
        try { window.LeafNative.stopNfc(); } catch { /* already stopped */ }
      });
    };
    errCb = msg => { readyCb = errCb = null; tagCb = null; reject(new Error(msg)); };
    try { window.LeafNative.startNfc(); } catch (err) { reject(err); }
  });
}

/* ---------- HTTP (runs on the phone, no CORS) ---------- */
const pending = new Map();
let seq = 0;

window.__leafHttp = (id, status, b64) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  try {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    p.resolve({ status, text: new TextDecoder().decode(bytes) });
  } catch (err) { p.reject(err); }
};
window.__leafHttpErr = (id, msg) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  p.reject(new Error(msg));
};

export function nativeHttp(method, url, headers = {}, body = '') {
  return new Promise((resolve, reject) => {
    const id = String(++seq);
    pending.set(id, { resolve, reject });
    setTimeout(() => { if (pending.delete(id)) reject(new Error('Request timed out')); }, 45000);
    try { window.LeafNative.http(id, method, url, JSON.stringify(headers), body); }
    catch (err) { pending.delete(id); reject(err); }
  });
}
