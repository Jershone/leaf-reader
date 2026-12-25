/* Free, legal book text: Project Gutenberg (through the Gutendex catalogue) and Google Books free-ebooks
   (public-domain EPUB files only). Gutenberg text already has real punctuation, paragraphs and chapter headings. */
import { hasNative, nativeHttp } from './native.js';
import { epubToChapters } from './epub.js';

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

/* the free source that matched during the last automatic check (null when nothing matched) */
export const lastFree = { v: null };

async function get(url) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const r = await nativeHttp('GET', url, { 'User-Agent': UA }, '');
  if (r.status === 0 || r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return r.text;
}
async function getBytes(url) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const r = await nativeHttp('GET', url, { 'User-Agent': UA }, '', true);
  if (r.status === 0 || r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return r.bytes;
}

const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
const score = (query, candidate) => {
  const q = norm(query), c = new Set(norm(candidate));
  return q.length ? q.filter(w => c.has(w)).length / q.length : 0;
};
const wc = s => s.split(/\s+/).filter(Boolean).length;

const NUM = '(?:\\d{1,3}|[ivxlc]{1,7}|een|\u00e9\u00e9n|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eins|zwei|drei|f\u00fcnf|sechs|sieben|acht|neun|zehn|un|une|deux|trois|quatre|cinq|uno|dos|tres|cuatro|cinco)';
const CH_RE = new RegExp(`^(?:(?:hoofdstuk|chapter|kapitel|chapitre|cap[i\u00ed]tulo|deel|part|teil|partie|parte|boek|book)\\s+${NUM}\\b.*|[ivxlc]{1,7}\\.?|prologue|proloog|prolog|epiloog|epilogue|epilog|voorwoord|preface|nawoord)$`, 'i');

function fixTitle(t) {
  let s = t.replace(/\.$/, '').trim();
  if (s === s.toUpperCase()) s = s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase());
  return s.replace(/^(\p{L}+\s+)([ivxlc]{1,7})\b/iu, (m, a, r) => a + r.toUpperCase());
}

function cleanBook(raw) {
  let t = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const s = t.search(/\*\*\* ?START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^\n]*\n/i);
  if (s >= 0) t = t.slice(t.indexOf('\n', s) + 1);
  const e = t.search(/\*\*\* ?END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK/i);
  if (e >= 0) t = t.slice(0, e);
  return t;
}

function structure(text) {
  const blocks = cleanBook(text).split(/\n\s*\n/).map(b => b.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
  const chapters = [];
  let ch = null;
  const open = title => { ch = { title, paras: [] }; chapters.push(ch); };
  for (let i = 0; i < blocks.length; i++) {
    let b = blocks[i].replace(/\[(?:Illustration|Footnote|Transcriber)[^\]]*\]/gi, '').trim();
    if (!b) continue;
    if (/^(?:\*\s*){3,}$|^[-=_]{3,}$/.test(b)) {
      if (ch && ch.paras.length && ch.paras[ch.paras.length - 1] !== '---') ch.paras.push('---');
      continue;
    }
    if (b.length <= 70 && CH_RE.test(b)) {
      let title = b;
      const next = blocks[i + 1];
      if (next && next.length <= 60 && !/[.!?]$/.test(next) && !CH_RE.test(next)) { title += ` \u2014 ${next}`; i++; }
      open(fixTitle(title));
      continue;
    }
    b = b.replace(/_([^_]+)_/g, '*$1*');
    if (!ch) open('');
    ch.paras.push(b);
  }
  for (const c of chapters) {
    while (c.paras.length && c.paras[c.paras.length - 1] === '---') c.paras.pop();
  }
  return chapters.filter(c => c.paras.length && wc(c.paras.join(' ')) >= 15);
}

/* ---------- source 1: Project Gutenberg ---------- */
function toHit(b) {
  const key = Object.keys(b.formats || {}).find(k => k.startsWith('text/plain'));
  return {
    id: b.id,
    src: 'gutenberg',
    page: `https://www.gutenberg.org/ebooks/${b.id}`,
    title: b.title || '',
    authors: (b.authors || []).map(a => a.name).join(' '),
    url: key ? b.formats[key] : '',
    cover: (b.formats && b.formats['image/jpeg']) || ''
  };
}

async function searchProjectGutenberg(query, lang) {
  const j = JSON.parse(await get(`https://gutendex.com/books?search=${encodeURIComponent(query)}&languages=${encodeURIComponent(lang)}`));
  return (j.results || []).filter(b => b.copyright === false).map(toHit).filter(h => h.url).slice(0, 20);
}

/* ---------- source 2: Google Books free-ebooks (public domain, EPUB download) ---------- */
async function searchGoogleFree(query, lang) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&filter=free-ebooks&langRestrict=${encodeURIComponent(lang)}&maxResults=20&printType=books`;
  const j = JSON.parse(await get(url));
  return (j.items || [])
    .filter(it => it.accessInfo && it.accessInfo.publicDomain && it.accessInfo.epub && it.accessInfo.epub.downloadLink)
    .map(it => {
      const v = it.volumeInfo || {};
      return {
        id: it.id,
        src: 'google',
        page: `https://books.google.com/books?id=${it.id}`,
        title: [v.title, v.subtitle].filter(Boolean).join(': '),
        authors: (v.authors || []).join(' '),
        url: it.accessInfo.epub.downloadLink.replace(/^http:/, 'https:'),
        cover: ((v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)) || '').replace(/^http:/, 'https:')
      };
    });
}

/* both free sources together, Gutenberg first (its text is cleaner), duplicates removed */
export async function searchGutenberg(query, lang, log = () => {}) {
  const [a, b] = await Promise.allSettled([searchProjectGutenberg(query, lang), searchGoogleFree(query, lang)]);
  if (a.status === 'rejected') log(`Gutenberg search failed: ${a.reason.message}`);
  if (b.status === 'rejected') log(`Google Books search failed: ${b.reason.message}`);
  if (a.status === 'rejected' && b.status === 'rejected') throw a.reason;
  const seen = new Set();
  const out = [];
  for (const h of [...(a.value || []), ...(b.value || [])]) {
    const key = `${norm(h.title).join(' ')}|${norm(h.authors)[0] || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}

export async function loadGutenberg(hit) {
  const chapters = hit.src === 'google'
    ? await epubToChapters(await getBytes(hit.url))
    : structure(await get(hit.url));
  const words = chapters.reduce((n, c) => n + c.paras.reduce((m, p) => m + wc(p), 0), 0);
  return words < 500 ? null : { chapters, words };
}

/* automatic check used while adding a book */
export async function findGutenberg(title, lang, author, log = () => {}) {
  lastFree.v = null;
  try {
    const hits = await searchGutenberg(title, lang, log);
    log(`Free libraries: ${hits.length} public-domain matches`);
    let best = null;
    for (const h of hits) {
      const a = score(title, h.title), b = score(h.title, title);
      const authorTokens = norm(h.authors);
      const authorOk = !author || norm(author).some(w => w.length > 2 && authorTokens.includes(w));
      const need = h.src === 'google' ? 0.8 : 0.6;
      if (a >= need && b >= 0.5 && (authorOk || a >= 0.95) && (!best || a + b > best.s)) best = { ...h, s: a + b };
    }
    if (!best) { log('Free libraries: no match'); return null; }
    log(`Free libraries: "${best.title}" (${best.src} ${best.id})`);
    const r = await loadGutenberg(best);
    if (!r || r.words < 1500) { log('Free libraries: too little text, skipping'); return null; }
    log(`Free libraries: ${r.chapters.length} chapters, ${r.words} words`);
    lastFree.v = { src: best.src, page: best.page };
    return { chapters: r.chapters, words: r.words, title: best.title, author: best.authors, src: best.src, page: best.page };
  } catch (e) {
    log(`Free libraries failed: ${e.message}`);
    return null;
  }
}
