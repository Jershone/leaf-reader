import { findBook } from './yt.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const buzz = (ms = 8) => navigator.vibrate && navigator.vibrate(ms);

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
  Object.entries(views).forEach(([k, el]) => el.classList.toggle('show', k === view));
  const isHome = view === 'home';
  tabbar.classList.toggle('hide', !isHome);
  back.classList.toggle('show', !isHome);
  $('#progress').style.width = '0';
  TTS.stop(); setPlay(false);
  if (isHome) { renderShelf(); setTab('home', false); }
  stopScan();
  if (view === 'start') startScan();
  if (view === 'add') $('#f-id').value = decodeURIComponent(arg || $('#f-id').value || '');
  if (view === 'read') openBook(decodeURIComponent(arg || ''));
}
window.addEventListener('hashchange', route);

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
const LeafNfc = native ? window.Capacitor.registerPlugin('LeafNfc') : null;

async function nfcListen(onId, onFail) {
  if (native) {
    const handle = await LeafNfc.addListener('tag', e => onId(e.id));
    try { await LeafNfc.start(); } catch (err) { handle.remove(); throw err; }
    return () => { LeafNfc.stop().catch(() => {}); handle.remove(); };
  }
  if (!('NDEFReader' in window)) throw new Error('NO_WEBNFC');
  const ac = new AbortController(), r = new NDEFReader();
  await r.scan({ signal: ac.signal });
  r.onreading = e => onId(e.serialNumber || '');
  r.onreadingerror = onFail;
  return () => ac.abort();
}
function nfcMessage(err) {
  if (err.message === 'NO_WEBNFC') return 'NFC needs the Leaf app or Chrome on Android. Type the number below instead.';
  return `NFC could not start (${err.message || err.name}). Type the number below instead.`;
}

let stopNfc = null;
async function startScan() {
  const hint = $('#start-hint');
  try {
    stopNfc = await nfcListen(handleTag, () => { hint.textContent = 'Could not read that tag. Try again or type the number.'; });
    hint.textContent = 'Ready. Hold the back of your phone to the tag.';
  } catch (err) { hint.textContent = nfcMessage(err); }
}
function stopScan() { if (stopNfc) { stopNfc(); stopNfc = null; } }
function handleTag(id) {
  if (!id) { $('#start-hint').textContent = 'That tag has no number. Type it below.'; return; }
  buzz(20);
  go(DB.get(id) ? 'read' : 'add', id);
}
$('#manual').onsubmit = e => { e.preventDefault(); const v = $('#manual-id').value.trim(); if (v) handleTag(v); };
$('#scan-btn').onclick = async () => {
  try {
    let stop = null;
    stop = await nfcListen(id => { $('#f-id').value = id; buzz(20); if (stop) stop(); }, () => {});
  } catch (err) { alert(nfcMessage(err)); }
};

/* ---------- add book: text + cover from YouTube and Open Library ---------- */
let found = { cover: '', videoId: '' };

$('#find').onclick = async () => {
  const title = $('#f-title').value.trim();
  const st = $('#find-status'), btn = $('#find');
  if (!title) { st.textContent = 'Type the title first.'; return; }
  st.textContent = 'Searching YouTube\u2026';
  btn.disabled = true;
  try {
    const j = await findBook(title, $('#f-lang').value);
    found = { cover: j.cover || '', videoId: j.videoId || '' };
    const prev = $('#cover-prev');
    if (j.cover) { prev.src = j.cover; prev.hidden = false; } else prev.hidden = true;
    if (j.text) { $('#f-text').value = j.text; st.textContent = `Found: ${j.videoTitle}`; }
    else st.textContent = 'No captions found for that title. Paste the text instead.';
    buzz(15);
  } catch (err) {
    st.textContent = err.message === 'NATIVE_ONLY'
      ? 'Finding the text works in the Leaf Android app only.'
      : `Something went wrong (${err.message}).`;
  }
  btn.disabled = false;
};

$('#form').onsubmit = e => {
  e.preventDefault();
  DB.put({
    id: $('#f-id').value.trim(), title: $('#f-title').value.trim(), lang: $('#f-lang').value,
    text: $('#f-text').value.trim(), cover: found.cover, videoId: found.videoId
  });
  e.target.reset();
  found = { cover: '', videoId: '' };
  $('#cover-prev').hidden = true; $('#find-status').textContent = '';
  buzz(15); go('home');
};

/* ---------- reader ---------- */
let book = null, pages = [], idx = 0, busy = false;
const page = $('#page'), textEl = $('#r-text');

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
let sx = null;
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

route();
