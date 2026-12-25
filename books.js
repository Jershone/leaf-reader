/* Book details and covers from the barcode (ISBN) or the title: Google Books first, then Open Library. */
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

export const cleanIsbn = s => (s || '').replace(/[^0-9Xx]/g, '').toUpperCase();
export const isIsbn = s => /^(?:\d{9}[\dX]|\d{13})$/.test(cleanIsbn(s));

/* the front cover picture only */
function googleCover(v) {
  const l = (v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail)) || '';
  return l.replace('http://', 'https://').replace('&edge=curl', '').replace('zoom=1', 'zoom=2');
}

export async function isbnLookup(isbn) {
  const code = cleanIsbn(isbn);
  if (!code) return null;
  try {
    const j = JSON.parse(await get(`https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(code)}&maxResults=1`));
    const v = j.items && j.items[0] && j.items[0].volumeInfo;
    if (v) {
      return {
        title: [v.title, v.subtitle].filter(Boolean).join(': '),
        author: (v.authors || []).join(', '),
        cover: googleCover(v),
        pages: v.pageCount || 0
      };
    }
  } catch { /* try Open Library */ }
  try {
    const j = JSON.parse(await get(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(code)}&format=json&jscmd=data`));
    const d = j[`ISBN:${code}`];
    if (d) {
      return {
        title: d.title || '',
        author: (d.authors || []).map(a => a.name).join(', '),
        cover: (d.cover && (d.cover.large || d.cover.medium)) || '',
        pages: d.number_of_pages || 0
      };
    }
  } catch { /* not found */ }
  return null;
}

function imageWorks(url) {
  return new Promise(resolve => {
    const img = new Image();
    const t = setTimeout(() => resolve(false), 9000);
    img.onload = () => { clearTimeout(t); resolve(img.naturalWidth >= 90 && img.naturalHeight >= 120); };
    img.onerror = () => { clearTimeout(t); resolve(false); };
    img.src = url;
  });
}

/* Returns a cover address, '' when nothing was found, and throws when the lookups could not run (offline). */
export async function findCover(title, author = '', isbn = '') {
  const candidates = [];
  let tries = 0, errors = 0;
  const code = cleanIsbn(isbn);
  if (code) {
    const r = await isbnLookup(code);
    if (r && r.cover) candidates.push(r.cover);
    candidates.push(`https://covers.openlibrary.org/b/isbn/${code}-L.jpg?default=false`);
  }
  if (title) {
    tries++;
    try {
      const q = `intitle:${title}${author ? `+inauthor:${author}` : ''}`;
      const j = JSON.parse(await get(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=10&printType=books`));
      let best = null, bs = 0;
      for (const it of j.items || []) {
        const v = it.volumeInfo || {};
        const s = score(title, `${v.title || ''} ${v.subtitle || ''}`);
        if (s > bs && googleCover(v)) { bs = s; best = v; }
      }
      if (best && bs >= 0.5) candidates.push(googleCover(best));
    } catch { errors++; }
    tries++;
    try {
      const j = JSON.parse(await get(`https://openlibrary.org/search.json?q=${encodeURIComponent(title)}&limit=10&fields=title,cover_i`));
      let best = null, bs = 0;
      for (const d of j.docs || []) {
        const s = score(title, d.title || '');
        if (s > bs && d.cover_i) { bs = s; best = d; }
      }
      if (best && bs >= 0.5) candidates.push(`https://covers.openlibrary.org/b/id/${best.cover_i}-L.jpg`);
    } catch { errors++; }
  }
  for (const u of candidates) {
    if (u && await imageWorks(u)) return u;
  }
  if (tries && errors === tries) throw new Error('offline');
  return '';
}
