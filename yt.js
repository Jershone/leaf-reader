/* Finds the book text (YouTube captions, no API key), turns it into a structured ebook
   (chapters, paragraphs, sentences) and looks up the cover and author.
   Requests go out natively from the phone, so there is no CORS limit. */
import { hasNative, nativeHttp } from './native.js';

const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

async function http(method, url, { headers = {}, json } = {}) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const h = { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9', ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers };
  const r = await nativeHttp(method, url, h, json ? JSON.stringify(json) : '');
  if (r.status === 0 || r.status >= 400) throw new Error(`HTTP ${r.status}`);
  return r.text;
}

const unescapeHtml = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
const decodeText = s => unescapeHtml(unescapeHtml(s)).replace(/\s+/g, ' ').trim();
const toSeconds = s => (s || '').split(':').reverse().reduce((a, v, i) => a + Number(v) * 60 ** i, 0);
const wc = s => s.split(/\s+/).filter(Boolean).length;
const titleCase = s => s.replace(/\b\p{L}/gu, c => c.toUpperCase());

/* ---------- captions to cues (with timing) ---------- */
function parseCues(xml) {
  const out = [];
  let m;
  const p = /<p\s+t="(\d+)"(?:\s+d="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g;
  while ((m = p.exec(xml))) {
    const text = decodeText(m[3].replace(/<[^>]+>/g, ''));
    if (text) out.push({ t: Number(m[1]) / 1000, d: m[2] ? Number(m[2]) / 1000 : 0, text });
  }
  if (out.length) return out;
  const q = /<text\s+start="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  while ((m = q.exec(xml))) {
    const text = decodeText(m[3]);
    if (text) out.push({ t: Number(m[1]), d: m[2] ? Number(m[2]) : 0, text });
  }
  return out;
}

/* Remove the fluff: sound tags, music notes, speaker marks, channel promo lines, repeats. */
const FLUFF = /subscribe|abonneer|duimpje|notificatie|notification|bel(?:-| )?icoon|bell icon|sponsor|patreon|link in (?:the |de )?(?:description|beschrijving)|thanks for (?:watching|listening)|(?:bedankt|dank) voor het (?:kijken|luisteren)|welkom (?:terug )?(?:bij|op) (?:mijn|ons|het) kanaal|welcome back to (?:my|the) channel/i;

function cleanCues(cues) {
  const out = [];
  for (const c of cues) {
    const text = c.text.replace(/\[[^\]]*\]/g, ' ').replace(/[\u266a\u266b]+/g, ' ').replace(/^>>\s*/, '').replace(/\s+/g, ' ').trim();
    if (!text || FLUFF.test(text) || (out.length && text === out[out.length - 1].text)) continue;
    out.push({ ...c, text });
  }
  return out;
}

/* ---------- chapters ---------- */
function descChapters(desc) {
  const out = [];
  for (const line of (desc || '').split('\n')) {
    const m = line.match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-\u2013\u2014:.]?\s*(.+)$/);
    if (m) out.push({ t: toSeconds(m[1]), title: m[2].trim().slice(0, 70) });
  }
  const ascending = out.every((c, i) => i === 0 || c.t > out[i - 1].t);
  return out.length >= 2 && out[0].t <= 5 && ascending ? out : [];
}

const NUM = '(?:\\d{1,3}|een|\u00e9\u00e9n|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien|achttien|negentien|twintig|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|eins|zwei|drei|f\u00fcnf|sechs|sieben|neun|zehn|zw\u00f6lf|un|une|deux|trois|quatre|cinq|sept|huit|neuf|dix|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)';
const CHAP_RE = new RegExp(`^(?:(?:hoofdstuk|chapter|kapitel|chapitre|cap[i\u00ed]tulo|deel|part|teil|partie|parte|boek|book)\\s+${NUM}\\b|prologue|proloog|prolog|epiloog|epilogue|epilog|voorwoord|nawoord|pr[o\u00f3]logo)`, 'i');

/* ---------- cues to a structured book ---------- */
function structure(cues, descCh) {
  const joined = cues.map(c => c.text).join(' ');
  const sparse = (joined.match(/[.!?]/g) || []).length < wc(joined) / 50;
  const chapters = [];
  let ch = null, para = [], sentence = [], sentWords = 0, paraWords = 0, chWords = 0;

  const startChapter = title => { ch = { title, paras: [] }; chapters.push(ch); chWords = 0; };
  const endSentence = () => {
    if (!sentence.length) return;
    let s = sentence.join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (!/[.!?\u2026]["\u201d')]?$/.test(s)) s += '.';
    para.push(s);
    paraWords += wc(s);
    sentence = []; sentWords = 0;
  };
  const endPara = () => {
    endSentence();
    if (para.length) {
      if (!ch) startChapter('');
      ch.paras.push(para.join(' '));
      chWords += paraWords;
    }
    para = []; paraWords = 0;
  };

  const useDesc = descCh.length >= 2;
  let di = 0;
  if (useDesc) startChapter(descCh[0].title);

  for (let i = 0; i < cues.length; i++) {
    const c = cues[i], next = cues[i + 1];
    if (useDesc) {
      while (di + 1 < descCh.length && c.t >= descCh[di + 1].t - 0.5) {
        endPara(); di++; startChapter(descCh[di].title);
      }
    }
    let text = c.text;
    if (!useDesc) {
      const cm = text.match(CHAP_RE);
      if (cm && (chWords >= 80 || !ch)) {
        endPara();
        startChapter(titleCase(cm[0]));
        text = text.slice(cm[0].length).replace(/^[\s.:,;-]+/, '');
      }
    }
    if (text) { sentence.push(text); sentWords += wc(text); }
    const gap = next ? Math.max(0, next.t - (c.t + (c.d || 0))) : 99;
    const endsPunct = /[.!?\u2026]["\u201d')]?$/.test(text);
    if (endsPunct || gap >= (sparse ? 0.6 : 1.2) || sentWords >= 28) endSentence();
    if (gap >= 2.4 || (paraWords >= 90 && !sentence.length)) endPara();
  }
  endPara();
  return chapters.filter(c => c.paras.length);
}

/* ---------- YouTube ---------- */
async function search(query, lang) {
  const body = {
    context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: lang, gl: 'NL' } },
    query, params: 'EgIQAQ=='
  };
  const j = JSON.parse(await http('POST', 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false', { json: body }));
  const sections = j.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const videos = [];
  for (const s of sections) {
    for (const it of s.itemSectionRenderer?.contents || []) {
      const v = it.videoRenderer;
      if (v?.videoId) {
        videos.push({ id: v.videoId, title: v.title?.runs?.[0]?.text || '', seconds: toSeconds(v.lengthText?.simpleText) });
      }
    }
  }
  return videos;
}

const CLIENTS = [
  { name: 'ANDROID', version: '20.10.38', ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    extra: { androidSdkVersion: 34, osName: 'Android', osVersion: '14' } },
  { name: 'IOS', version: '20.10.4', ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    extra: { deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } }
];

async function videoInfo(id) {
  for (const c of CLIENTS) {
    try {
      const body = {
        context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'US', ...c.extra } },
        videoId: id, contentCheckOk: true, racyCheckOk: true
      };
      const j = JSON.parse(await http('POST', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { headers: { 'User-Agent': c.ua }, json: body }));
      const tracks = j.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (tracks?.length) return { tracks, desc: j.videoDetails?.shortDescription || '' };
    } catch { /* try the next client */ }
  }
  return null;
}

async function bookFromVideo(id, lang) {
  const info = await videoInfo(id);
  if (!info) return null;
  const track = info.tracks.find(t => t.languageCode === lang && t.kind !== 'asr')
    || info.tracks.find(t => t.languageCode?.startsWith(lang))
    || info.tracks[0];
  if (!track?.baseUrl) return null;
  const cues = cleanCues(parseCues(await http('GET', track.baseUrl)));
  if (cues.reduce((n, c) => n + wc(c.text), 0) < 200) return null;
  const chapters = structure(cues, descChapters(info.desc));
  return chapters.length ? chapters : null;
}

async function findText(title, lang) {
  const q = lang === 'nl' ? `${title} luisterboek` : `${title} audiobook`;
  const vids = (await search(q, lang)).filter(v => v.seconds > 300).slice(0, 5);
  for (const v of vids) {
    try {
      const chapters = await bookFromVideo(v.id, lang);
      if (chapters) return { chapters, videoId: v.id, videoTitle: v.title };
    } catch { /* next video */ }
  }
  return null;
}

/* ---------- cover and author ---------- */
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
function score(query, candidate) {
  const q = norm(query), c = new Set(norm(candidate));
  return q.length ? q.filter(w => c.has(w)).length / q.length : 0;
}
function bestOf(title, items) {
  let best = null, bs = 0;
  for (const it of items) {
    const s = score(title, it.title);
    if (s > bs) { bs = s; best = it; }
  }
  return bs >= 0.5 ? best : null;
}

async function googleBooks(title) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent('intitle:' + title)}&maxResults=10&printType=books`;
  const j = JSON.parse(await http('GET', url));
  const items = (j.items || []).map(it => {
    const v = it.volumeInfo || {};
    const link = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '';
    return {
      title: `${v.title || ''} ${v.subtitle || ''}`,
      author: (v.authors || []).join(', '),
      cover: link.replace('http://', 'https://').replace('&edge=curl', '').replace('zoom=1', 'zoom=2')
    };
  });
  return bestOf(title, items);
}

async function openLibrary(title) {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(title)}&limit=10&fields=title,author_name,cover_i`;
  const j = JSON.parse(await http('GET', url));
  const items = (j.docs || []).map(d => ({
    title: d.title || '',
    author: (d.author_name || [])[0] || '',
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : ''
  }));
  return bestOf(title, items);
}

async function findMeta(title) {
  let meta = { cover: '', author: '' };
  for (const source of [googleBooks, openLibrary]) {
    try {
      const r = await source(title);
      if (r) {
        meta = { cover: meta.cover || r.cover, author: meta.author || r.author };
        if (meta.cover && meta.author) break;
      }
    } catch { /* try the next source */ }
  }
  return meta;
}

export async function findBook(title, lang) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const [meta, text] = await Promise.all([findMeta(title), findText(title, lang)]);
  const cover = meta.cover || (text ? `https://i.ytimg.com/vi/${text.videoId}/hqdefault.jpg` : '');
  return { cover, author: meta.author, ...(text || {}) };
}
