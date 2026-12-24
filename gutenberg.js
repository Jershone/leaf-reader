/* Free, legal book text from Project Gutenberg (public domain books only), through the Gutendex catalogue API.
   The text already has real punctuation, paragraphs and chapter headings, so it needs no cleaning model. */
import { hasNative, nativeHttp } from './native.js';

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

async function get(url) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const r = await nativeHttp('GET', url, { 'User-Agent': UA }, '');
  if (r.status === 0 || r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return r.text;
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

function toHit(b) {
  const key = Object.keys(b.formats || {}).find(k => k.startsWith('text/plain'));
  return {
    id: b.id,
    title: b.title || '',
    authors: (b.authors || []).map(a => a.name).join(' '),
    url: key ? b.formats[key] : '',
    cover: (b.formats && b.formats['image/jpeg']) || ''
  };
}

/* free books you can search by hand */
export async function searchGutenberg(query, lang) {
  const j = JSON.parse(await get(`https://gutendex.com/books?search=${encodeURIComponent(query)}&languages=${encodeURIComponent(lang)}`));
  return (j.results || []).filter(b => b.copyright === false).map(toHit).filter(h => h.url).slice(0, 20);
}

export async function loadGutenberg(hit) {
  const chapters = structure(await get(hit.url));
  const words = chapters.reduce((n, c) => n + c.paras.reduce((m, p) => m + wc(p), 0), 0);
  return words < 500 ? null : { chapters, words };
}

/* automatic check used while adding a book */
export async function findGutenberg(title, lang, author, log = () => {}) {
  try {
    const hits = await searchGutenberg(title, lang);
    log(`Project Gutenberg: ${hits.length} public-domain matches`);
    let best = null;
    for (const h of hits) {
      const a = score(title, h.title), b = score(h.title, title);
      const authorTokens = norm(h.authors);
      const authorOk = !author || norm(author).some(w => w.length > 2 && authorTokens.includes(w));
      if (a >= 0.6 && b >= 0.5 && (authorOk || a >= 0.95) && (!best || a + b > best.s)) best = { ...h, s: a + b };
    }
    if (!best) { log('Project Gutenberg: no match'); return null; }
    log(`Project Gutenberg: "${best.title}" (#${best.id})`);
    const r = await loadGutenberg(best);
    if (!r || r.words < 1500) { log('Project Gutenberg: too little text, skipping'); return null; }
    log(`Project Gutenberg: ${r.chapters.length} chapters, ${r.words} words`);
    return { chapters: r.chapters, words: r.words, title: best.title, author: best.authors };
  } catch (e) {
    log(`Project Gutenberg failed: ${e.message}`);
    return null;
  }
}
