import { findBook } from './yt.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const buzz = (ms = 8) => navigator.vibrate && navigator.vibrate(ms);

/* the voice module can never take the app down */
const TTS = window.TTS || { active: false, stop() {}, speak(t, l, ui) { ui.error?.('Voice is not available.'); } };

/* ---------- all shared state lives here, before anything can run ---------- */
let stopNfc = null;
let draft = { id: '', lang: 'nl', cover: '' };
let book = null, pages = [], idx = 0, busy = false, sx = null;
const page = $('#page'), textEl = $('#r-text');

/* ---------- toast + error catching ---------- */
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 6000);
}
window.addEventListener('error', e => toast(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', e => toast(`Error: ${e.reason?.message || e.reason}`));

/* ---------- library (stored on the phone) ---------- */
const DB = {
  all() { try { return JSON.parse(localStorage.getItem('leaf.books') || '{}'); } catch { return {}; } },
  get(id) { return this.all()[id]; },
  put(book) { const b = this.all(); b[book.id] = book; localStorage.setItem('leaf.books', JSON.stringify(b)); }
};

/* ---------- router ---------- */
const views = { home: $('#v-home'), start: $('#v-start'), add: $('#v-add'), read: $('#v-read') };
const tabbar = $('#tabbar'), back = $('#back');
const order = ['home', 'start', 'add'];

function go(name, arg) {
  location.hash = arg ? `${name}/${encodeURIComponent(arg)}` : name;
}

function route() {
  const [name = 'home', arg] = location.hash.slice(1).split('/');
  const view = views[name] ? name : 'home';
  document.body.dataset.view = view;
  Object.entries(views).forEach(([k, el]) => el.classList.toggle('show', k === view));
  const isHome = view === 'home';
  tabbar.classList.toggle('hide', !isHome);
  back.classList.toggle('show', !isHome);
  $('#progress').style.width = '0';
  try {
    TTS.stop(); setPlay(false);
    if (isHome) { renderShelf(); setTab('home', false); }
    stopScan();
    if (view === 'start') startScan();
    if (view === 'add') startAdd(decodeURIComponent(arg || ''));
    if (view === 'read') openBook(decodeURIComponent(arg || ''));
  } catch (err) { toast(`Error: ${err.message}`); }
}

back.onclick = () => { buzz(); history.length > 1 ? history.back() : go('home'); };

/* ---------- tab bar with sliding highlight ---------- */
function setTab(name, animate = true) {
  const i = order.indexOf(name);
  if (animate) { tabbar.classList.remove('moving'); void tabbar.offsetWidth; tabbar.classList.add('moving'); }
  tabbar.style.setProperty('--i', i);
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.go === name));
}
$$('#tabbar button').forEach(b => b.onclick = () => {
  const name = b.dataset.go; buzz();
  if (name === 'home') return setTab('home');
  setTab(name);
  setTimeout(() => go(name), 320);
});

/* ---------- home shelf ---------- */
function renderShelf() {
  const books = Object.values(DB.all());
  const shelf = $('#shelf');
  if (!books.length) {
    shelf.innerHTML = '<div class="empty glass">Nothing here yet.<br>Tap the plus to add your first book.</div>';
    return;
  }
  shelf.innerHTML = '';
  books.forEach(bk => {
    const el = document.createElement('button');
    el.className = 'book glass';
    el.innerHTML = `<span class="dot"></span><span><b></b><small></small></span>`;
    $('b', el).textContent = bk.title;
    $('small', el).textContent = `${bk.lang.toUpperCase()} \u00b7 tag ${bk.id}`;
    if (bk.cover) {
      const dot = $('.dot', el);
      dot.classList.add('img');
      dot.style.backgroundImage = `url("${bk.cover}")`;
    }
    el.onclick = () => { buzz(); go('read', bk.id); };
    shelf.appendChild(el);
  });
}

/* ---------- NFC: native reader in the app (incl. ISO 15693), Web NFC in Chrome ---------- */
const native = !!window.Capacitor?.isNativePlatform?.();
const nfcPlugin = () => window.Capacitor.registerPlugin('LeafNfc');

async function nfcListen(onId, onFail) {
  if (native) {
    const nfc = nfcPlugin();
    const handle = await nfc.addListener('tag', e => { onId(e.id); });
    try { await nfc.start(); } catch (err) { await handle.remove(); throw err; }
    return () => { nfc.stop().catch(() => {}); handle.remove(); };
  }
  if (!('NDEFReader' in window)) throw new Error('NO_WEBNFC');
  const ac = new AbortController(), r = new NDEFReader();
  await r.scan({ signal: ac.signal });
  r.onreading = e => onId(e.serialNumber || '');
  r.onreadingerror = onFail;
  return () => ac.abort();
}
function nfcMessage(err) {
  const msg = (err && (err.message || err.errorMessage || err.name)) || String(err);
  if (msg === 'NO_WEBNFC') return 'NFC needs the Leaf app or Chrome on Android. Type the number below instead.';
  return `NFC could not start (${msg}). Type the number below instead.`;
}

function stopScan() { if (stopNfc) { stopNfc(); stopNfc = null; } }

/* Start: tap a book to open it (unknown tags go to Add) */
async function startScan() {
  const hint = $('#start-hint');
  try {
    stopNfc = await nfcListen(handleTag, () => { hint.textContent = 'Could not read that tag. Try again or type the number.'; });
    hint.textContent = 'Ready. Hold the back of your phone to the tag.';
  } catch (err) { hint.textContent = nfcMessage(err); }
}
function handleTag(id) {
  if (!id) { $('#start-hint').textContent = 'That tag has no number. Type it below.'; return; }
  buzz(20);
  go(DB.get(id) ? 'read' : 'add', id);
}
$('#manual').onsubmit = e => { e.preventDefault(); const v = $('#manual-id').value.trim(); if (v) handleTag(v); };

/* ---------- Add: scan, type the title, done ---------- */
function showAddStep(step) {
  $('#add-scan').hidden = step !== 'scan';
  $('#add-name').hidden = step !== 'name';
}
function resetAdd() {
  draft = { id: '', lang: 'nl', cover: '' };
  $('#f-title').value = ''; $('#f-text').value = '';
  $('#find-status').textContent = '';
  $('#cover-prev').hidden = true; $('#paste-form').hidden = true;
  $('#add-hint').textContent = 'Hold the tag against the back of your phone.';
  $$('#chips .chip').forEach(c => c.classList.toggle('on', c.dataset.lang === 'nl'));
  setBusy(false);
}
function setBusy(on) { $('#find').disabled = on; $('#f-title').disabled = on; }

async function startAdd(prefId) {
  resetAdd();
  if (prefId) return nameStep(prefId);
  showAddStep('scan');
  const hint = $('#add-hint');
  try {
    stopNfc = await nfcListen(nameStep, () => { hint.textContent = 'Could not read that tag. Try again or type the number.'; });
    hint.textContent = 'Ready. Hold the tag against the back of your phone.';
  } catch (err) { hint.textContent = nfcMessage(err); }
}
function nameStep(id) {
  if (!id) { $('#add-hint').textContent = 'That tag has no number. Type it below.'; return; }
  if (DB.get(id)) { buzz(20); return go('read', id); }
  stopScan(); buzz(20);
  draft.id = id;
  $('#add-id').textContent = `Step 2 of 2 \u00b7 Tag ${id}`;
  showAddStep('name');
  setTimeout(() => $('#f-title').focus(), 250);
}
$('#manual-add').onsubmit = e => { e.preventDefault(); const v = $('#manual-add-id').value.trim(); if (v) nameStep(v); };

$('#chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  draft.lang = c.dataset.lang; buzz();
  $$('#chips .chip').forEach(x => x.classList.toggle('on', x === c));
};

function saveAndOpen(title, text, extra = {}) {
  DB.put({ id: draft.id, title, lang: draft.lang, text, cover: draft.cover, videoId: extra.videoId || '' });
  buzz(25);
  setTimeout(() => go('read', draft.id), 900);
}

$('#title-form').onsubmit = async e => {
  e.preventDefault();
  const title = $('#f-title').value.trim();
  if (!title) return;
  const st = $('#find-status');
  st.textContent = 'Searching YouTube\u2026';
  $('#paste-form').hidden = true;
  setBusy(true);
  try {
    const j = await findBook(title, draft.lang);
    draft.cover = j.cover || '';
    const prev = $('#cover-prev');
    if (j.cover) { prev.src = j.cover; prev.hidden = false; } else prev.hidden = true;
    if (j.text) {
      st.textContent = `Found: ${j.videoTitle}`;
      saveAndOpen(title, j.text, { videoId: j.videoId });
      return;
    }
    st.textContent = 'No captions found for that one. Paste the text instead.';
    $('#paste-form').hidden = false;
  } catch (err) {
    st.textContent = err.message === 'NATIVE_ONLY'
      ? 'Finding the text works in the Leaf Android app only.'
      : `Something went wrong (${err.message}).`;
  }
  setBusy(false);
};

$('#paste-form').onsubmit = e => {
  e.preventDefault();
  const text = $('#f-text').value.trim();
  if (text) saveAndOpen($('#f-title').value.trim(), text);
};

/* ---------- reader ---------- */
function paginate(text) {
  const words = text.split(/\s+/), out = [];
  for (let i = 0; i < words.length; i += 70) out.push(words.slice(i, i + 70).join(' '));
  return out;
}
function openBook(id) {
  book = DB.get(id);
  if (!book || !book.text) return go('home');
  pages = paginate(book.text); idx = 0;
  $('#r-title').textContent = book.title;
  const c = $('#r-cover');
  if (book.cover) { c.src = book.cover; c.hidden = false; } else c.hidden = true;
  draw();
}
function counter() { $('#r-count').textContent = `Page ${idx + 1} of ${pages.length}`; }
function draw() {
  textEl.textContent = pages[idx];
  page.scrollTop = 0;
  counter();
  $('#progress').style.width = `${((idx + 1) / pages.length) * 100}%`;
  $('#next').textContent = idx === pages.length - 1 ? 'Finished' : 'Next page';
}
function change(dir, mode) {
  const n = idx + dir;
  if (busy || n < 0 || n >= pages.length) return snapBack();
  busy = true; TTS.stop(); setPlay(false); buzz(10);
  const done = () => { idx = n; draw(); page.style.transform = ''; page.classList.remove('snap', 'drag', 'fade'); busy = false; };
  if (mode === 'fade') {
    page.classList.add('fade');
    setTimeout(done, 340);
  } else {
    page.classList.remove('drag'); page.classList.add('snap');
    page.style.transform = `rotateY(${dir > 0 ? -80 : 80}deg) translateX(${dir > 0 ? -40 : 40}%)`;
    page.classList.add('fade');
    setTimeout(done, 380);
  }
}
function snapBack() { page.classList.remove('drag'); page.classList.add('snap'); page.style.transform = ''; }
$('#next').onclick = () => change(1, 'fade');

/* drag to turn with a book-style fold */
page.addEventListener('pointerdown', e => { sx = e.clientX; page.classList.add('drag'); page.setPointerCapture(e.pointerId); });
page.addEventListener('pointermove', e => {
  if (sx === null) return;
  const dx = e.clientX - sx, w = page.offsetWidth;
  const p = Math.max(-1, Math.min(1, dx / w));
  page.style.transform = `rotateY(${p * 55}deg) translateX(${p * 10}%)`;
  page.style.boxShadow = `${-p * 40}px 20px 60px rgba(0,0,0,.5)`;
});
const endDrag = e => {
  if (sx === null) return;
  const dx = e.clientX - sx, w = page.offsetWidth; sx = null; page.style.boxShadow = '';
  if (Math.abs(dx) > w * 0.3) change(dx < 0 ? 1 : -1, 'turn'); else snapBack();
};
page.addEventListener('pointerup', endDrag);
page.addEventListener('pointercancel', endDrag);

/* play / pause */
function setPlay(on) { $('#i-play').hidden = on; $('#i-pause').hidden = !on; }
$('#play').onclick = () => {
  buzz();
  if (TTS.active) { TTS.stop(); setPlay(false); counter(); return; }
  setPlay(true);
  $('#r-count').textContent = 'Preparing voice\u2026';
  TTS.speak(pages[idx], book.lang, {
    progress: p => { $('#r-count').textContent = `Downloading voice ${Math.round(p * 100)}%`; },
    state: s => { if (s === 'playing') counter(); },
    error: m => { $('#r-count').textContent = m; setPlay(false); },
    done: () => { setPlay(false); counter(); }
  });
};

/* ---------- start ---------- */
window.addEventListener('hashchange', route);
route();
