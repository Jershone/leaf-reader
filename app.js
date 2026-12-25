import { findBook } from './yt.js';
import { hasNative, nfcStart } from './native.js';
import { setScene, setSceneActive, getScene } from './scenes.js';
import { original } from './ytplayer.js';
import { SERVICES, openService } from './library.js';
import { searchGutenberg, loadGutenberg, lastFree } from './gutenberg.js';
import { isbnLookup, findCover, isIsbn, cleanIsbn } from './books.js';
import { ocrToChapters } from './ocr.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const buzz = (ms = 8) => navigator.vibrate && navigator.vibrate(ms);

/* the voice module can never take the app down */
const TTS = window.TTS || { active: false, stop() {}, speak(t, l, ui) { ui.error?.('Voice is not available.'); } };

/* ---------- all shared state lives here, before anything can run ---------- */
let stopNfc = null;
let draft = { id: '', lang: 'nl', cover: '', ocr: '', isbn: '', author: '' };
let book = null, pages = [], idx = 0, busy = false, sx = null;
let polishId = null, polishText = { id: '', text: '' };
let source = localStorage.getItem('leaf.source') === 'original' ? 'original' : 'voice';
let origOn = false, tick = 0;
let mine = [];
try { mine = JSON.parse(localStorage.getItem('leaf.services') || '[]'); } catch { mine = []; }
let flang = localStorage.getItem('leaf.flang') || 'nl';
let editMode = false;
let ed = null;
let scanTarget = null, coverFor = null, covering = false;
const polishFailed = new Set();
const page = $('#page'), textEl = $('#r-text');

const EMPTY_HTML = `
  <div class="empty-art">
    <svg viewBox="0 0 160 120" aria-hidden="true">
      <rect class="plank" x="20" y="88" width="120" height="6" rx="3"/>
      <rect class="b1" x="34" y="40" width="16" height="48" rx="3"/>
      <rect class="b2" x="54" y="28" width="18" height="60" rx="3"/>
      <rect class="b3" x="76" y="46" width="14" height="42" rx="3"/>
      <rect class="b4" x="94" y="36" width="20" height="52" rx="3" transform="rotate(8 104 88)"/>
      <path class="leaf" d="M122 80c0-14 10-24 22-26-1 14-8 24-22 26z"/>
    </svg>
    <h3>Your shelf is waiting</h3>
    <p>Scan the tag on a library book and it appears here, with its cover and every chapter.</p>
    <button class="pill" id="empty-add">Add your first book</button>
  </div>`;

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

/* ---------- library and reading progress (stored on the phone) ---------- */
const DB = {
  all() { try { return JSON.parse(localStorage.getItem('leaf.books') || '{}'); } catch { return {}; } },
  get(id) { return this.all()[id]; },
  put(bk) { const b = this.all(); b[bk.id] = bk; localStorage.setItem('leaf.books', JSON.stringify(b)); },
  del(id) {
    const b = this.all(); delete b[id]; localStorage.setItem('leaf.books', JSON.stringify(b));
    const p = PROG.all(); delete p[id]; localStorage.setItem('leaf.progress', JSON.stringify(p));
    if (localStorage.getItem('leaf.last') === id) localStorage.removeItem('leaf.last');
  }
};
const PROG = {
  all() { try { return JSON.parse(localStorage.getItem('leaf.progress') || '{}'); } catch { return {}; } },
  get(id) { return this.all()[id]; },
  set(id, i, total) {
    const p = this.all(); p[id] = { idx: i, total };
    localStorage.setItem('leaf.progress', JSON.stringify(p));
    localStorage.setItem('leaf.last', id);
  }
};

/* ---------- where each book comes from ---------- */
const SRC_SHORT = { gutenberg: 'Gutenberg', google: 'Google Books', youtube: 'YouTube', photos: 'Photos', pasted: 'Pasted', free: 'Free library' };
function originOf(bk) {
  if (bk.origin) return bk.origin;
  if (bk.videoId) return { kind: 'youtube', label: 'YouTube captions', url: `https://www.youtube.com/watch?v=${bk.videoId}` };
  if (String(bk.id).startsWith('pg-')) return { kind: 'free', label: 'Free public-domain library' };
  return { kind: 'unknown', label: 'Not recorded', detail: 'Added before sources were tracked' };
}
function originFromFind(j) {
  if (j.videoId) return { kind: 'youtube', label: 'YouTube captions', detail: j.videoTitle || '', url: `https://www.youtube.com/watch?v=${j.videoId}` };
  if (lastFree.v) {
    return {
      kind: lastFree.v.src,
      label: lastFree.v.src === 'google' ? 'Google Books (public domain)' : 'Project Gutenberg (public domain)',
      url: lastFree.v.page
    };
  }
  return null;
}

/* ---------- router ---------- */
const views = { home: $('#v-home'), lib: $('#v-lib'), edit: $('#v-edit'), start: $('#v-start'), add: $('#v-add'), read: $('#v-read') };
const tabbar = $('#tabbar'), back = $('#back'), sheet = $('#scene-sheet');
const order = ['home', 'start', 'add'];

function go(name, arg) {
  location.hash = arg ? `${name}/${encodeURIComponent(arg)}` : name;
}

function stopOriginal() {
  origOn = false;
  if (tick) { clearInterval(tick); tick = 0; }
  original.stop();
}

const needsOnboarding = () => !localStorage.getItem('leaf.onboarded') && !Object.keys(DB.all()).length;

function route() {
  const [name = 'home', arg] = location.hash.slice(1).split('/');
  const view = views[name] ? name : 'home';
  if (view === 'home' && needsOnboarding()) return go('lib');
  document.body.dataset.view = view;
  Object.entries(views).forEach(([k, el]) => el.classList.toggle('show', k === view));
  const isHome = view === 'home';
  tabbar.classList.toggle('hide', !isHome);
  back.classList.toggle('show', !isHome);
  $('#progress').style.width = '0';
  sheet.classList.remove('show');
  try {
    if (!isHome && editMode) setEditMode(false);
    setSceneActive(view === 'read');
    stopOriginal();
    TTS.stop(); setPlay(false);
    if (isHome) { renderShelf(); setTab('home', false); }
    stopScan();
    if (view === 'start') startScan();
    if (view === 'add') startAdd(decodeURIComponent(arg || ''));
    if (view === 'read') openBook(decodeURIComponent(arg || ''));
    if (view === 'lib') openLib();
    if (view === 'edit') openEdit(decodeURIComponent(arg || ''));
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

/* ---------- camera scanners: barcode into a text field, cover from the title page ---------- */
function scanCode(inputId) {
  const n = window.LeafNative;
  if (!n || !n.scanBarcode) { toast('Barcode scanning works in the Leaf Android app only.'); return; }
  scanTarget = inputId;
  n.scanBarcode();
}
$$('.scanbtn').forEach(b => b.onclick = () => { buzz(); scanCode(b.dataset.fill); });
window.__leafScanCode = code => {
  const el = scanTarget && document.getElementById(scanTarget);
  if (el) { el.value = code; el.dispatchEvent(new Event('input', { bubbles: true })); }
  buzz(20);
  scanTarget = null;
};
window.__leafScanErr = msg => {
  if (msg && msg !== 'cancelled') toast(`Scan failed: ${msg}`);
  const st = $('#find-status');
  if (st && st.textContent.startsWith('Opening the camera')) st.textContent = '';
};
function scanCover(target) {
  const n = window.LeafNative;
  if (!n || !n.scanPages) { toast('Page scanning works in the Leaf Android app only.'); return; }
  coverFor = target;
  n.scanPages('cover', 1);
}
window.__leafScanCover = url => {
  const target = coverFor;
  coverFor = null;
  if (target === 'draft') {
    draft.cover = url;
    const prev = $('#cover-prev');
    prev.src = url; prev.hidden = false;
    $('#find-status').textContent = 'The title page is now the cover.';
  } else if (target === 'edit' && ed) {
    ed.cover = url;
    showEditCover();
    $('#e-status').textContent = 'The title page is now the cover.';
  } else if (target === 'front' && book) {
    const f = DB.get(book.id);
    if (f) { f.cover = url; f.coverTried = true; DB.put(f); book = f; if (idx === 0) draw(); }
  }
};

/* ---------- covers are fetched automatically when a book has none ---------- */
async function fillCovers() {
  if (covering) return;
  covering = true;
  try {
    for (const bk of Object.values(DB.all())) {
      if (bk.cover || bk.coverTried) continue;
      let url = '';
      try { url = await findCover(bk.title, bk.author, bk.isbn); } catch { continue; }
      const f = DB.get(bk.id);
      if (!f) continue;
      f.coverTried = true;
      if (url) f.cover = url;
      DB.put(f);
      if (url && document.body.dataset.view === 'home') renderShelf();
    }
  } finally { covering = false; }
}

/* ---------- libraries: onboarding, your subscriptions, free book search ---------- */
function openLib() {
  const first = !localStorage.getItem('leaf.onboarded');
  $('#lib-eyebrow').textContent = first ? 'Welcome' : 'Libraries';
  $('#lib-title').textContent = first ? 'Where do you read?' : 'Your libraries';
  $('#lib-url').value = localStorage.getItem('leaf.customUrl') || '';
  $('#lib-status').textContent = '';
  $('#lib-results').replaceChildren();
  renderServices();
  markFlang();
}
function renderServices() {
  const box = $('#lib-services');
  box.replaceChildren();
  for (const s of SERVICES) {
    const on = mine.includes(s.id);
    const row = document.createElement('div');
    row.className = 'lrow';
    const tx = document.createElement('span');
    tx.className = 'ltx';
    const b = document.createElement('b');
    b.textContent = s.name;
    const sm = document.createElement('small');
    sm.textContent = s.note || '';
    tx.append(b, sm);
    const tog = document.createElement('button');
    tog.className = `chip${on ? ' on' : ''}`;
    tog.textContent = on ? 'I have it' : 'Add';
    tog.onclick = () => {
      buzz();
      mine = on ? mine.filter(x => x !== s.id) : [...mine, s.id];
      localStorage.setItem('leaf.services', JSON.stringify(mine));
      renderServices();
    };
    row.append(tx, tog);
    if (on) {
      const open = document.createElement('button');
      open.className = 'chip';
      open.textContent = 'Open';
      open.onclick = () => { buzz(); openService(s, flang, toast); };
      row.append(open);
    }
    box.appendChild(row);
  }
}
$('#lib-url').onchange = e => localStorage.setItem('leaf.customUrl', e.target.value.trim());
function markFlang() { $$('#lib-lang .chip').forEach(c => c.classList.toggle('on', c.dataset.flang === flang)); }
$('#lib-lang').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  buzz();
  flang = c.dataset.flang;
  localStorage.setItem('leaf.flang', flang);
  markFlang();
};
$('#lib-search').onsubmit = async e => {
  e.preventDefault();
  const q = $('#lib-q').value.trim();
  if (!q) return;
  const st = $('#lib-status'), out = $('#lib-results');
  out.replaceChildren();
  st.textContent = 'Searching free books\u2026';
  try {
    const hits = await searchGutenberg(q, flang);
    st.textContent = hits.length ? '' : 'Nothing free found for that. Modern books are usually not free, so try the subscriptions above.';
    for (const h of hits) {
      const row = document.createElement('button');
      row.className = 'hit';
      const img = document.createElement('img');
      img.className = 'hc';
      img.alt = '';
      if (h.cover) img.src = h.cover;
      const tx = document.createElement('span');
      tx.className = 'ht';
      const b = document.createElement('b');
      b.textContent = h.title;
      const sm = document.createElement('small');
      sm.textContent = `${h.authors} \u00b7 ${SRC_SHORT[h.src] || 'Free'}`;
      tx.append(b, sm);
      row.append(img, tx);
      row.onclick = () => { buzz(); importFree(h); };
      out.appendChild(row);
    }
  } catch (err) {
    st.textContent = err.message === 'NATIVE_ONLY'
      ? 'Searching works in the Leaf Android app only.'
      : `Something went wrong (${err.message}).`;
  }
};
async function importFree(h) {
  const st = $('#lib-status');
  st.textContent = `Loading ${h.title}\u2026`;
  try {
    const r = await loadGutenberg(h);
    if (!r) { st.textContent = 'Could not read the text of that book.'; return; }
    const id = `pg-${h.id}`;
    DB.put({
      id, title: h.title, lang: flang, cover: h.cover || '', author: h.authors, chapters: r.chapters, videoId: '',
      report: { verdict: 'complete', words: r.words, expected: 0, parts: 1, coverage: null, minutes: 0, captionGap: false },
      origin: {
        kind: h.src || 'free',
        label: h.src === 'google' ? 'Google Books (public domain)' : 'Project Gutenberg (public domain)',
        url: h.page || ''
      },
      sparse: false, polished: false
    });
    buzz(25);
    localStorage.setItem('leaf.onboarded', '1');
    go('read', id);
  } catch (err) { st.textContent = `Something went wrong (${err.message}).`; }
}
$('#lib-done').onclick = () => { buzz(); localStorage.setItem('leaf.onboarded', '1'); go('home'); };
$('#home-lib').onclick = () => { buzz(); go('lib'); };

/* ---------- reading background and listening source ---------- */
const canOriginal = b => !!b && (b.chapters || []).some(c => c.vid && c.times && c.times.length);
function markScene() { $$('#scene-chips .chip').forEach(c => c.classList.toggle('on', c.dataset.scene === getScene())); }
function markSource() {
  $$('#source-chips .chip').forEach(c => c.classList.toggle('on', c.dataset.source === source));
  $('#source-hint').textContent = source === 'original' && book && !canOriginal(book)
    ? 'This book has no synced original audio. Add it again to get it.'
    : '';
}
$('#scene-btn').onclick = () => { buzz(); sheet.classList.toggle('show'); markScene(); markSource(); };
$('#scene-chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  buzz();
  setScene(c.dataset.scene);
  markScene();
  setTimeout(() => sheet.classList.remove('show'), 250);
};
$('#source-chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  buzz();
  const next = c.dataset.source;
  if (next === 'original' && book && !canOriginal(book)) {
    $('#source-hint').textContent = 'This book has no synced original audio. Add it again to get it.';
    return;
  }
  stopOriginal(); TTS.stop(); setPlay(false);
  source = next;
  localStorage.setItem('leaf.source', source);
  markSource();
  if (pages.length) counter();
};
document.addEventListener('pointerdown', e => {
  if (sheet.classList.contains('show') && !e.target.closest('#scene-sheet, #scene-btn')) sheet.classList.remove('show');
});

/* ---------- covers ---------- */
function hue(s) {
  let h = 0;
  for (const ch of s || '') h = (h * 31 + ch.charCodeAt(0)) % 360;
  return 20 + (h % 120);
}
function applyCover(el, bk) {
  el.replaceChildren();
  el.classList.remove('gen');
  el.style.backgroundImage = '';
  el.style.setProperty('--h', hue(bk.title));
  const t = document.createElement('em');
  t.textContent = bk.title;
  el.appendChild(t);
  if (bk.cover) el.style.backgroundImage = `url("${bk.cover}")`;
  else el.classList.add('gen');
}

/* ---------- home ---------- */
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Late night reading.' : h < 12 ? 'Good morning.' : h < 18 ? 'Good afternoon.' : 'Good evening.';
}
function percent(pr) { return pr && pr.total > 1 ? Math.min(100, Math.round((pr.idx / (pr.total - 1)) * 100)) : 0; }

function renderResume() {
  const id = localStorage.getItem('leaf.last');
  const bk = id && DB.get(id);
  const r = $('#resume');
  if (!bk || editMode) { r.hidden = true; return; }
  r.hidden = false;
  applyCover($('#resume-cv'), bk);
  $('#resume-title').textContent = bk.title;
  const pr = PROG.get(id);
  $('#resume-bar').style.width = `${percent(pr)}%`;
  $('#resume-meta').textContent = pr && pr.idx > 0 ? `Page ${pr.idx} of ${pr.total - 1}` : 'Ready to start';
  r.onclick = () => { buzz(); go('read', id); };
}

function toolChip(label, cls, fn) {
  const b = document.createElement('button');
  b.className = `chip ${cls}`.trim();
  b.textContent = label;
  b.onclick = e => { e.stopPropagation(); buzz(); fn(b); };
  return b;
}

function setEditMode(on) {
  editMode = on;
  document.body.classList.toggle('editing', on);
  $('#home-done').hidden = !on;
  $('#home-lib').hidden = on;
  if (document.body.dataset.view === 'home') renderShelf();
}
$('#home-done').onclick = () => { buzz(); setEditMode(false); };

function renderShelf() {
  $('#h-date').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#h-greet').textContent = greeting();
  const books = Object.values(DB.all());
  if (!books.length && editMode) { editMode = false; document.body.classList.remove('editing'); $('#home-done').hidden = true; $('#home-lib').hidden = false; }
  renderResume();
  const shelf = $('#shelf');
  shelf.replaceChildren();
  if (!books.length) {
    shelf.className = 'shelf';
    shelf.innerHTML = EMPTY_HTML;
    $('#empty-add').onclick = () => { buzz(); go('add'); };
    return;
  }
  shelf.className = 'shelf grid';
  books.forEach((bk, i) => {
    const el = document.createElement(editMode ? 'div' : 'button');
    el.className = `tile${editMode ? ' editing' : ''}`;
    el.style.setProperty('--d', `${i * 70}ms`);
    const cv = document.createElement('span');
    cv.className = 'cv';
    applyCover(cv, bk);
    const b = document.createElement('b');
    b.textContent = bk.title;
    const s = document.createElement('small');
    const pr = PROG.get(bk.id);
    s.textContent = pr && pr.idx > 0 ? `${percent(pr)}% read` : (bk.author || bk.lang.toUpperCase());
    el.append(cv, b, s);
    const shortSrc = SRC_SHORT[originOf(bk).kind];
    if (shortSrc) {
      const sl = document.createElement('span');
      sl.className = 'srcl';
      sl.textContent = shortSrc;
      el.append(sl);
    }
    if (editMode) {
      const tools = document.createElement('span');
      tools.className = 'tools';
      let armed = 0;
      const del = toolChip('Delete', 'del', btn => {
        if (!armed) {
          btn.textContent = 'Sure?';
          armed = setTimeout(() => { armed = 0; btn.textContent = 'Delete'; }, 3000);
          return;
        }
        clearTimeout(armed);
        DB.del(bk.id);
        renderShelf();
      });
      tools.append(toolChip('Edit', '', () => go('edit', bk.id)), del);
      el.append(tools);
    } else {
      el.onclick = () => { buzz(); go('read', bk.id); };
    }
    shelf.appendChild(el);
  });
  if (!editMode) {
    const add = document.createElement('button');
    add.className = 'tile add';
    add.style.setProperty('--d', `${books.length * 70}ms`);
    add.innerHTML = '<span class="cv"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span><b>Add a book</b>';
    add.onclick = () => { buzz(); go('add'); };
    shelf.appendChild(add);
  }
  fillCovers();
}

/* long-press on an empty spot of the home screen turns edit mode on or off */
let lpTimer = 0, lpX = 0, lpY = 0;
document.addEventListener('pointerdown', e => {
  if (document.body.dataset.view !== 'home') return;
  if (e.target.closest('.tile, .resume, button, input, .tabbar, .toast')) return;
  lpX = e.clientX; lpY = e.clientY;
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => { lpTimer = 0; buzz(30); setEditMode(!editMode); }, 600);
});
document.addEventListener('pointermove', e => {
  if (lpTimer && Math.hypot(e.clientX - lpX, e.clientY - lpY) > 12) { clearTimeout(lpTimer); lpTimer = 0; }
});
['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { clearTimeout(lpTimer); lpTimer = 0; }));

/* ---------- edit screen: details, barcode, NFC tag, cover ---------- */
function showEditCover() {
  const img = $('#e-cover');
  if (ed && ed.cover) { img.src = ed.cover; img.hidden = false; } else img.hidden = true;
}
function markElang() { $$('#e-lang .chip').forEach(c => c.classList.toggle('on', ed && c.dataset.elang === ed.lang)); }
function openEdit(id) {
  const bk = DB.get(id);
  if (!bk) return go('home');
  ed = { id, cover: bk.cover || '', lang: bk.lang || 'nl' };
  $('#e-head').textContent = bk.title;
  $('#e-title').value = bk.title;
  $('#e-author').value = bk.author || '';
  $('#e-isbn').value = bk.isbn || '';
  $('#e-tag').value = bk.id;
  $('#e-status').textContent = `Source: ${originOf(bk).label}`;
  showEditCover();
  markElang();
}
$('#e-lang').onclick = e => {
  const c = e.target.closest('.chip'); if (!c || !ed) return;
  buzz(); ed.lang = c.dataset.elang; markElang();
};
$('#e-nfc').onclick = async () => {
  buzz();
  const st = $('#e-status');
  stopScan();
  st.textContent = 'Hold the tag to the back of your phone\u2026';
  try {
    stopNfc = await nfcListen(id => {
      $('#e-tag').value = id;
      buzz(20);
      stopScan();
      st.textContent = 'Tag read.';
    }, () => { st.textContent = 'Could not read that tag. Try again.'; });
  } catch (err) { st.textContent = nfcMessage(err); }
};
$('#e-cover-find').onclick = async () => {
  if (!ed) return;
  buzz();
  const st = $('#e-status');
  st.textContent = 'Looking for the cover\u2026';
  try {
    const url = await findCover($('#e-title').value.trim(), $('#e-author').value.trim(), $('#e-isbn').value.trim());
    if (url) { ed.cover = url; showEditCover(); st.textContent = 'Found a cover.'; }
    else st.textContent = 'No cover found online. Scan the title page instead.';
  } catch (err) { st.textContent = `Could not look it up (${err.message}).`; }
};
$('#e-cover-scan').onclick = () => { buzz(); scanCover('edit'); };
$('#e-cover-clear').onclick = () => { buzz(); if (ed) { ed.cover = ''; showEditCover(); } };
$('#e-save').onclick = () => {
  if (!ed) return;
  const bk = DB.get(ed.id);
  if (!bk) return go('home');
  const st = $('#e-status');
  const newId = $('#e-tag').value.trim() || bk.id;
  if (newId !== bk.id && DB.get(newId)) { st.textContent = 'That tag number already belongs to another book.'; return; }
  const title = $('#e-title').value.trim() || bk.title;
  const upd = { ...bk, id: newId, title, author: $('#e-author').value.trim(), isbn: cleanIsbn($('#e-isbn').value) || $('#e-isbn').value.trim(), lang: ed.lang, cover: ed.cover, coverTried: true };
  if (newId !== bk.id) {
    const pr = PROG.get(bk.id);
    const wasLast = localStorage.getItem('leaf.last') === bk.id;
    DB.del(bk.id);
    if (pr) { const all = PROG.all(); all[newId] = pr; localStorage.setItem('leaf.progress', JSON.stringify(all)); }
    if (wasLast) localStorage.setItem('leaf.last', newId);
  }
  DB.put(upd);
  buzz(25);
  go('home');
};

/* ---------- NFC: native reader in the app (incl. ISO 15693), Web NFC in Chrome ---------- */
async function nfcListen(onId, onFail) {
  if (hasNative()) return nfcStart(onId);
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
  draft = { id: '', lang: 'nl', cover: '', ocr: '', isbn: '', author: '' };
  $('#f-title').value = ''; $('#f-text').value = '';
  $('#find-status').textContent = '';
  $('#find-status').classList.remove('log');
  $('#cover-prev').hidden = true; $('#paste-form').hidden = true; $('#ocr-box').hidden = true;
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
  draft.isbn = isIsbn(id) ? cleanIsbn(id) : '';
  $('#add-id').textContent = `Step 2 of 2 \u00b7 ${draft.isbn ? 'Barcode' : 'Tag'} ${id}`;
  showAddStep('name');
  if (draft.isbn) {
    $('#find-status').textContent = 'Looking up the barcode\u2026';
    isbnLookup(draft.isbn).then(r => {
      if (!r || draft.id !== id) { $('#find-status').textContent = ''; return; }
      if (!$('#f-title').value) $('#f-title').value = r.title;
      draft.author = r.author || '';
      if (r.cover) { draft.cover = r.cover; const prev = $('#cover-prev'); prev.src = r.cover; prev.hidden = false; }
      $('#find-status').textContent = r.title ? 'Found the book from its barcode. Check the title and continue.' : '';
    }).catch(() => { $('#find-status').textContent = ''; });
  }
  setTimeout(() => $('#f-title').focus(), 250);
}
$('#manual-add').onsubmit = e => { e.preventDefault(); const v = $('#manual-add-id').value.trim(); if (v) nameStep(v); };

$('#chips').onclick = e => {
  const c = e.target.closest('.chip'); if (!c) return;
  draft.lang = c.dataset.lang; buzz();
  $$('#chips .chip').forEach(x => x.classList.toggle('on', x === c));
};

function saveAndOpen(title, data, delay = 900) {
  DB.put({
    id: draft.id, title, lang: draft.lang, cover: data.cover || draft.cover || '',
    author: data.author || draft.author || '', isbn: draft.isbn || '', chapters: data.chapters, videoId: data.videoId || '',
    origin: data.origin || null,
    report: data.report || null, sparse: !!data.sparse, polished: false
  });
  buzz(25);
  setTimeout(() => go('read', draft.id), delay);
}

const tail = (log, n = 18) => (log || []).slice(-n).join('\n');

$('#title-form').onsubmit = async e => {
  e.preventDefault();
  const title = $('#f-title').value.trim();
  if (!title) return;
  const st = $('#find-status');
  st.classList.remove('log');
  st.textContent = 'Searching\u2026';
  $('#paste-form').hidden = true;
  setBusy(true);
  try {
    const j = await findBook(title, draft.lang, m => { st.textContent = m; });
    if (j.cover) draft.cover = j.cover;
    const prev = $('#cover-prev');
    if (draft.cover) { prev.src = draft.cover; prev.hidden = false; } else prev.hidden = true;
    if (j.chapters) {
      const r = j.report;
      const weak = r && (r.verdict === 'sample' || r.verdict === 'partial');
      if (weak) {
        st.classList.add('log');
        st.textContent = `Only found part of it${r.coverage !== null ? ` (about ${r.coverage}%)` : ''}. Saved anyway.\n\n${tail(j.log)}`;
      } else {
        st.textContent = `Found: ${j.videoTitle}`;
      }
      saveAndOpen(title, { ...j, origin: originFromFind(j) }, weak ? 6000 : 900);
      return;
    }
    st.classList.add('log');
    st.textContent = `No usable text found. Photograph the pages, or paste the text below.\n\n${tail(j.log)}`;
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
  if (!text) return;
  const paras = text.split(/\n{2,}/).map(p => p.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  saveAndOpen($('#f-title').value.trim(), {
    chapters: [{ title: '', paras }], cover: draft.cover,
    origin: { kind: 'pasted', label: 'Text pasted by you' }
  });
};

/* photograph the pages of a book that is nowhere online: crop, OCR, clean up, save as a Leaf book */
$('#scan-pages').onclick = () => {
  buzz();
  const n = window.LeafNative;
  if (!n || !n.scanPages) { toast('Photo scanning works in the Leaf Android app only.'); return; }
  const st = $('#find-status');
  st.classList.remove('log');
  st.textContent = 'Opening the camera\u2026';
  n.scanPages('ocr', 50);
};
$('#scan-title').onclick = () => { buzz(); scanCover('draft'); };
$('#ocr-more').onclick = () => $('#scan-pages').click();
window.__leafScanProg = (i, n) => { $('#find-status').textContent = `Reading page ${i} of ${n}\u2026`; };
window.__leafScanText = txt => {
  draft.ocr += txt;
  const count = (draft.ocr.match(/@@PAGE@@/g) || []).length;
  $('#find-status').textContent = `${count} page${count === 1 ? '' : 's'} read. Scan more pages or save the book.`;
  $('#ocr-box').hidden = false;
  setBusy(false);
};
$('#ocr-save').onclick = () => {
  buzz();
  const title = $('#f-title').value.trim();
  if (!title) { toast('Type the title first.'); $('#f-title').focus(); return; }
  const chapters = ocrToChapters(draft.ocr || '');
  if (!chapters.length) { $('#find-status').textContent = 'Could not read enough text. Try again with better light and flat pages.'; return; }
  const count = (draft.ocr.match(/@@PAGE@@/g) || []).length;
  saveAndOpen(title, {
    chapters, cover: draft.cover, report: null,
    origin: { kind: 'photos', label: 'Photographed pages (OCR)', detail: `${count} page${count === 1 ? '' : 's'} scanned on this phone` }
  });
};

/* ---------- background text polish (on-device formatting model) ---------- */
function showNote(id, text) {
  polishText = { id, text };
  if (book && book.id === id) $('#r-note').textContent = text;
}
function saveChapters(id, chapters, polished) {
  const f = DB.get(id);
  if (!f) return;
  f.chapters = chapters;
  if (polished) f.polished = true;
  DB.put(f);
}
async function maybePolish() {
  if (!book || !book.sparse || book.polished || polishId || polishFailed.has(book.id)) return;
  const id = book.id;
  polishId = id;
  try {
    const { polishBook } = await import('./polish.js');
    const copy = JSON.parse(JSON.stringify(DB.get(id)));
    await polishBook(
      copy,
      (done, total, msg) => showNote(id, msg || `Polishing text ${Math.round((done / total) * 100)}%`),
      chs => saveChapters(id, chs, false)
    );
    saveChapters(id, copy.chapters, true);
    if (book && book.id === id && idx === 0 && !TTS.active && !origOn) {
      book = DB.get(id);
      pages = buildPages(book);
      draw();
      showNote(id, 'Text polished.');
    } else {
      showNote(id, 'Text polished. Reopen the book to see it.');
    }
    setTimeout(() => { if (polishText.id === id) showNote(id, ''); }, 6000);
  } catch (err) {
    polishFailed.add(id);
    showNote(id, `Polish unavailable: ${err?.message || err}`);
  }
  polishId = null;
}

/* ---------- reader: markdown layout, front page, chapters, pages ---------- */
const wc = s => s.split(/\s+/).filter(Boolean).length;
const isBreak = s => /^(?:---|\*\*\*|\* \* \*)$/.test(s.trim());

function inline(parent, text) {
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parent.append(text.slice(last, m.index));
    const s = m[0];
    const el = document.createElement(s.startsWith('**') ? 'strong' : 'em');
    el.textContent = s.replace(/^\*+|\*+$/g, '');
    parent.append(el);
    last = m.index + s.length;
  }
  if (last < text.length) parent.append(text.slice(last));
}
function block(text, lead) {
  const t = text.trim();
  if (isBreak(t)) {
    const e = document.createElement('div');
    e.className = 'scene-break';
    e.textContent = '\u2022 \u2022 \u2022';
    return e;
  }
  const h = t.match(/^(#{1,3})\s+(.*)$/);
  if (h) {
    const e = document.createElement(h[1].length === 1 ? 'h3' : 'h4');
    e.className = 'chap';
    inline(e, h[2]);
    return e;
  }
  if (t.startsWith('> ')) {
    const e = document.createElement('blockquote');
    inline(e, t.slice(2));
    return e;
  }
  const p = document.createElement('p');
  if (lead) p.className = 'lead';
  inline(p, t);
  return p;
}
const plain = s => s.replace(/^#{1,3}\s+/, '').replace(/^>\s+/, '').replace(/\*+/g, '');

function chunkWords(x, n) {
  const w = x.split(/\s+/), o = [];
  for (let i = 0; i < w.length; i += n) o.push(w.slice(i, i + n).join(' '));
  return o;
}
function splitPara(p, max = 70) {
  if (wc(p) <= max || isBreak(p)) return [p];
  const sents = p.match(/[^.!?]+[.!?]+["\u201d')]*\s*|[^.!?]+$/g) || [p];
  const out = [];
  let cur = '';
  for (const s of sents) {
    if (cur && wc(cur + s) > max) { out.push(cur.trim()); cur = ''; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.flatMap(x => (wc(x) > max * 1.6 ? chunkWords(x, max) : [x]));
}
function buildPages(b) {
  const out = [{ type: 'front' }];
  const chapters = b.chapters?.length ? b.chapters : [{ title: '', paras: [b.text || ''] }];
  for (const ch of chapters) {
    /* every block keeps an estimated start time in the original video */
    const blocks = [];
    ch.paras.forEach((p, i) => {
      const t0 = ch.times ? ch.times[i] : undefined;
      const parts = splitPara(p);
      const total = parts.reduce((n, x) => n + wc(x), 0) || 1;
      const nextT = ch.times ? ch.times[i + 1] : undefined;
      const dur = nextT !== undefined && t0 !== undefined ? Math.max(1, nextT - t0) : total / 2.4;
      let before = 0;
      for (const x of parts) {
        blocks.push({ text: x, t: t0 === undefined ? undefined : t0 + dur * (before / total) });
        before += wc(x);
      }
    });
    let cur = [], words = 0, first = true, curT;
    const push = () => {
      if (!cur.length && !(first && ch.title)) return;
      while (cur.length && isBreak(cur[cur.length - 1])) cur.pop();
      out.push({ type: 'text', chap: ch.title, title: first ? ch.title : '', paras: cur, t: curT, vid: ch.vid });
      cur = []; words = 0; first = false; curT = undefined;
    };
    for (const bl of blocks) {
      const n = wc(bl.text);
      if (cur.length && words + n > 80) push();
      if (!cur.length && isBreak(bl.text)) continue;
      if (!cur.length) curT = bl.t;
      cur.push(bl.text); words += n;
    }
    push();
  }
  return out;
}
function pageSpeech(p) {
  if (p.type === 'front') return `${book.title}.${book.author ? ` ${book.author}.` : ''}`;
  const body = p.paras.filter(x => !isBreak(x)).map(plain).join(' ');
  return `${p.title ? `${plain(p.title)}. ` : ''}${body}`;
}

function reportLine(r) {
  if (!r) return null;
  const pct = r.coverage !== null && r.coverage !== undefined ? ` (about ${r.coverage}%)` : '';
  const map = {
    complete: ['ok', `Complete book${pct}`],
    likely: ['ok', 'Looks complete'],
    mostly: ['warn', `Most of the book${pct}`],
    partial: ['warn', `Only part of the book${pct}`],
    sample: ['bad', 'This looks like a sample'],
    unknown: ['warn', 'Could not check completeness']
  };
  return map[r.verdict] || map.unknown;
}

function openBook(id) {
  book = DB.get(id);
  if (!book || !(book.chapters?.length || book.text)) return go('home');
  pages = buildPages(book);
  const pr = PROG.get(id);
  idx = pr ? Math.max(0, Math.min(pr.idx, pages.length - 1)) : 0;
  draw();
  $('#r-note').textContent = polishText.id === id ? polishText.text : '';
  markSource();
  maybePolish();
  if (!book.cover && !book.coverTried) {
    fillCovers().then(() => {
      const f = DB.get(id);
      if (f && f.cover && book && book.id === id && !book.cover) { book = f; if (idx === 0) draw(); }
    });
  }
}
function counter() {
  const p = pages[idx];
  const where = p.type === 'front' ? 'Front page' : `${p.chap ? `${plain(p.chap)} \u00b7 ` : ''}${idx} of ${pages.length - 1}`;
  $('#r-count').textContent = source === 'original' ? `${where} \u00b7 original audio` : where;
}

function aiControls() {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px';
  if (book.ai) {
    const a = document.createElement('em');
    a.textContent = `AI check: ${book.ai}`;
    wrap.append(a);
    return wrap;
  }
  if (!hasNative()) return wrap;
  const btn = document.createElement('button');
  btn.className = 'aibtn';
  btn.textContent = 'AI check';
  const hint = document.createElement('span');
  hint.className = 'aihint';
  hint.textContent = 'Downloads about 400 MB once. Use Wi-Fi.';
  btn.onclick = async () => {
    btn.disabled = true;
    hint.textContent = 'Starting\u2026';
    try {
      const { aiVerdict } = await import('./ai.js');
      const verdict = await aiVerdict(book, msg => { hint.textContent = msg; });
      const fresh = DB.get(book.id);
      if (fresh) { fresh.ai = verdict; DB.put(fresh); }
      book.ai = verdict;
      if (pages[idx] && pages[idx].type === 'front') draw();
    } catch (err) {
      hint.textContent = `AI check failed: ${err?.message || err}`;
      btn.disabled = false;
    }
  };
  wrap.append(btn, hint);
  return wrap;
}

function sourceBox() {
  const o = originOf(book);
  const box = document.createElement('div');
  box.className = 'srcbox';
  const name = document.createElement('span');
  name.textContent = `Source: ${o.label}`;
  name.className = 'srcname';
  box.append(name);
  if (o.detail) { const d = document.createElement('span'); d.textContent = o.detail; box.append(d); }
  if (o.url && hasNative() && window.LeafNative.openBrowser) {
    const ob = document.createElement('button');
    ob.className = 'chip';
    ob.textContent = 'Open source page';
    ob.onclick = () => { buzz(); window.LeafNative.openBrowser(o.url, '', book.lang || 'nl', false); };
    box.append(ob);
  }
  return box;
}

function draw() {
  const p = pages[idx];
  textEl.replaceChildren();
  if (p.type === 'front') {
    const f = document.createElement('div');
    f.className = 'front';
    const cv = document.createElement('span');
    cv.className = 'fc cv';
    applyCover(cv, book);
    const h = document.createElement('h3');
    h.textContent = book.title;
    f.append(cv, h);
    if (book.author) { const a = document.createElement('small'); a.textContent = book.author; f.append(a); }
    const chapterCount = (book.chapters || []).filter(c => c.title).length;
    const m = document.createElement('em');
    m.textContent = `${pages.length - 1} pages${chapterCount > 1 ? ` \u00b7 ${chapterCount} chapters` : ''}`;
    f.append(m);
    const rep = reportLine(book.report);
    if (rep) {
      const r = document.createElement('span');
      r.className = `report ${rep[0]}`;
      r.textContent = rep[1] + (book.report.parts > 1 ? ` \u00b7 ${book.report.parts} parts` : '');
      f.append(r);
      if (book.report.captionGap) {
        const g = document.createElement('em');
        g.textContent = 'The captions skip some of the audio.';
        f.append(g);
      }
    }
    f.append(sourceBox());
    if (!book.cover && hasNative()) {
      const cb = document.createElement('button');
      cb.className = 'aibtn';
      cb.textContent = 'Scan the title page as cover';
      cb.onclick = () => { buzz(); scanCover('front'); };
      f.append(cb);
    }
    f.append(aiControls());
    textEl.append(f);
  } else {
    if (p.title) { const h = document.createElement('h4'); h.className = 'chap'; inline(h, plain(p.title)); textEl.append(h); }
    p.paras.forEach((t, i) => textEl.append(block(t, !!p.title && i === 0)));
  }
  $('#r-title').textContent = idx === 0 ? '' : book.title;
  page.scrollTop = 0;
  counter();
  $('#progress').style.width = `${(idx / Math.max(1, pages.length - 1)) * 100}%`;
  $('#next').textContent = idx === 0 ? 'Start reading' : idx === pages.length - 1 ? 'Finished' : 'Next page';
  PROG.set(book.id, idx, pages.length);
}
function showPage(j) { idx = j; draw(); }

function change(dir, mode) {
  const n = idx + dir;
  if (busy || n < 0 || n >= pages.length) return snapBack();
  const wasOrig = origOn;
  busy = true; buzz(10);
  if (!wasOrig) { TTS.stop(); setPlay(false); }
  const done = () => {
    idx = n; draw();
    page.style.transform = ''; page.classList.remove('snap', 'drag', 'fade'); busy = false;
    if (wasOrig) {
      const k = pages[idx].t !== undefined ? idx : firstTimedPage(idx);
      if (k >= 0) {
        if (k !== idx) showPage(k);
        original.play(pages[k].vid, pages[k].t).catch(err => { stopOriginal(); setPlay(false); $('#r-count').textContent = err.message; });
      }
    }
  };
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
page.addEventListener('pointerdown', e => {
  if (e.target.closest('button')) return;
  sx = e.clientX; page.classList.add('drag'); page.setPointerCapture(e.pointerId);
});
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

/* ---------- original YouTube audio (video hidden, the page follows the speech) ---------- */
function firstTimedPage(i) {
  for (let k = Math.max(1, i); k < pages.length; k++) if (pages[k].vid && pages[k].t !== undefined) return k;
  return -1;
}
function startTick() {
  if (tick) clearInterval(tick);
  tick = setInterval(() => {
    if (!origOn || busy) return;
    const time = original.time(), vid = original.vid();
    let j = -1;
    for (let k = 1; k < pages.length; k++) {
      const p = pages[k];
      if (p.vid !== vid || p.t === undefined) continue;
      if (p.t <= time + 0.3) j = k; else break;
    }
    if (j > 0 && j !== idx) showPage(j);
  }, 600);
}
function onOriginalEnded() {
  if (!origOn) return;
  const cur = original.vid();
  const k = pages.findIndex((p, i) => i > idx && p.vid && p.vid !== cur && p.t !== undefined);
  if (k < 0) { stopOriginal(); setPlay(false); counter(); return; }
  showPage(k);
  original.play(pages[k].vid, pages[k].t).catch(err => { stopOriginal(); setPlay(false); $('#r-count').textContent = err.message; });
}
original.hooks({
  error: msg => { stopOriginal(); setPlay(false); $('#r-count').textContent = msg; },
  ended: onOriginalEnded
});

function toggleOriginal() {
  if (origOn) {
    original.pause();
    origOn = false;
    if (tick) { clearInterval(tick); tick = 0; }
    setPlay(false);
    counter();
    return;
  }
  const k = pages[idx].t !== undefined && idx > 0 ? idx : firstTimedPage(idx);
  if (k < 0) { toast('This book has no synced original audio. Add it again to get it.'); return; }
  origOn = true;
  setPlay(true);
  if (k !== idx) showPage(k);
  $('#r-count').textContent = 'Starting the original audio\u2026';
  original.play(pages[k].vid, pages[k].t)
    .then(() => { counter(); startTick(); })
    .catch(err => { stopOriginal(); setPlay(false); $('#r-count').textContent = err.message; });
}

/* play / pause */
function setPlay(on) { $('#i-play').hidden = on; $('#i-pause').hidden = !on; }
$('#play').onclick = () => {
  buzz();
  if (source === 'original') return toggleOriginal();
  if (TTS.active) { TTS.stop(); setPlay(false); counter(); return; }
  setPlay(true);
  $('#r-count').textContent = 'Preparing voice\u2026';
  TTS.speak(pageSpeech(pages[idx]), book.lang, {
    progress: p => { $('#r-count').textContent = `Downloading voice ${Math.round(p * 100)}%`; },
    state: s => { if (s === 'playing') counter(); },
    note: m => { $('#r-note').textContent = m; },
    error: m => { $('#r-count').textContent = m; setPlay(false); },
    done: () => { setPlay(false); counter(); }
  });
};

/* ---------- start ---------- */
window.addEventListener('hashchange', route);
route();
