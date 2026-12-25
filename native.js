/* Talks to the Android side (LeafNative) directly. No Capacitor JavaScript runtime needed. */

export const hasNative = () => !!window.LeafNative;
export const hasNativeTts = () => typeof window.LeafNative?.speak === 'function';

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

/* ---------- Barcode (ISBN) scanner: Google's code scanner screen, no camera permission needed ---------- */
let barcodeCb = null;
window.__leafBarcode = v => { if (barcodeCb) { const c = barcodeCb; barcodeCb = null; c.resolve(String(v)); } };
window.__leafBarcodeErr = m => { if (barcodeCb) { const c = barcodeCb; barcodeCb = null; c.reject(new Error(m)); } };

export function scanBarcode() {
  return new Promise((resolve, reject) => {
    if (!window.LeafNative || !window.LeafNative.scanBarcode) { reject(new Error('Scanning barcodes works in the Leaf Android app only.')); return; }
    barcodeCb = { resolve, reject };
    try { window.LeafNative.scanBarcode(); } catch (err) { barcodeCb = null; reject(err); }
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
    p.resolve(p.asBytes ? { status, bytes } : { status, text: new TextDecoder().decode(bytes) });
  } catch (err) { p.reject(err); }
};
window.__leafHttpErr = (id, msg) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  p.reject(new Error(msg));
};

/* asBytes: true gives the raw bytes (for files like EPUB) instead of text */
export function nativeHttp(method, url, headers = {}, body = '', asBytes = false) {
  return new Promise((resolve, reject) => {
    const id = String(++seq);
    pending.set(id, { resolve, reject, asBytes });
    setTimeout(() => { if (pending.delete(id)) reject(new Error('Request timed out')); }, 60000);
    try { window.LeafNative.http(id, method, url, JSON.stringify(headers), body); }
    catch (err) { pending.delete(id); reject(err); }
  });
}

/* ---------- Voice (Android text to speech) ---------- */
const speaking = new Map();
let sseq = 0;

window.__leafTtsStart = id => { const s = speaking.get(id); if (s && s.onStart) s.onStart(); };
window.__leafTtsDone = id => { const s = speaking.get(id); if (s) { speaking.delete(id); s.resolve(); } };
window.__leafTtsErr = (id, msg) => { const s = speaking.get(id); if (s) { speaking.delete(id); s.reject(new Error(msg)); } };

export function nativeSpeak(text, lang, onStart) {
  return new Promise((resolve, reject) => {
    const id = 'u' + (++sseq);
    speaking.set(id, { resolve, reject, onStart });
    try { window.LeafNative.speak(id, text, lang); }
    catch (err) { speaking.delete(id); reject(err); }
  });
}

export function nativeStopSpeak() {
  speaking.clear();
  try { window.LeafNative?.stopSpeak?.(); } catch { /* ignore */ }
}
