/* Finds the book text: first the free public-domain libraries, then YouTube captions (no API key). Checks that it is
   the whole book (and keeps looking when it only finds a sample), turns it into a structured ebook and looks up
   the cover and author. Every YouTube paragraph keeps its start time in the video, so the original audio can follow
   the text. Everything it tries is written to a log that the app shows when something fails.
   Requests go out natively from the phone, so there is no CORS limit. */
import { hasNative, nativeHttp } from './native.js';
import { findGutenberg } from './gutenberg.js';

const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

let LOG = [];
const note = s => { LOG.push(s); };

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
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}\u2026` : s);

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

/* the json3 caption format: {events:[{tStartMs, dDurationMs, segs:[{utf8}]}]} */
function parseJson3(body) {
  const out = [];
  try {
    for (const e of JSON.parse(body).events || []) {
      if (!e.segs) continue;
      const text = decodeText(e.segs.map(s => s.utf8 || '').join(''));
      if (text) out.push({ t: (e.tStartMs || 0) / 1000, d: (e.dDurationMs || 0) / 1000, text });
    }
  } catch { /* not json */ }
  return out;
}
const parseAny = body => (body.trim().startsWith('{') ? parseJson3(body) : parseCues(body));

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

/* ---------- cues to a structured book (paragraph shapes; the formatting model adds the punctuation later) ---------- */
function structure(cues, descCh) {
  const joined = cues.map(c => c.text).join(' ');
  const sparse = (joined.match(/[.!?]/g) || []).length < wc(joined) / 50;
  const chapters = [];
  let ch = null, para = [], sentence = [], sentWords = 0, paraWords = 0, chWords = 0, sentT = 0, paraT = 0;

  const startChapter = title => { ch = { title, paras: [], times: [] }; chapters.push(ch); chWords = 0; };
  const endSentence = () => {
    if (!sentence.length) return;
    let s = sentence.join(' ').replace(/\s+([,.!?;:])/g, '$1').trim();
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (!/[.!?\u2026]["\u201d')]?$/.test(s)) s += '.';
    if (!para.length) paraT = sentT;
    para.push(s);
    paraWords += wc(s);
    sentence = []; sentWords = 0;
  };
  const endPara = () => {
    endSentence();
    if (para.length) {
      if (!ch) startChapter('');
      ch.paras.push(para.join(' '));
      ch.times.push(paraT);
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
    if (text) {
      if (!sentence.length) sentT = c.t;
      sentence.push(text);
      sentWords += wc(text);
    }
    const gap = next ? Math.max(0, next.t - (c.t + (c.d || 0))) : 99;
    const endsPunct = /[.!?\u2026]["\u201d')]?$/.test(text);
    if (endsPunct || gap >= (sparse ? 0.6 : 1.2) || sentWords >= 28) endSentence();
    if (gap >= 2.4 || (paraWords >= 90 && !sentence.length)) endPara();
    /* a long silence in the middle of a chapter is a scene break */
    if (gap >= 6 && next && ch) {
      endPara();
      if (ch.paras.length && ch.paras[ch.paras.length - 1] !== '---') { ch.paras.push('---'); ch.times.push(c.t + (c.d || 0)); }
    }
  }
  endPara();
  for (const c of chapters) {
    while (c.paras.length && c.paras[c.paras.length - 1] === '---') { c.paras.pop(); c.times.pop(); }
    while (c.paras.length && c.paras[0] === '---') { c.paras.shift(); c.times.shift(); }
  }
  return { chapters: chapters.filter(c => c.paras.length), sparse };
}

/* ---------- YouTube search (long videos first) ---------- */
async function search(query, lang, longOnly) {
  const body = {
    context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: lang, gl: 'NL' } },
    query, params: longOnly ? 'EgQQARgC' : 'EgIQAQ=='
  };
  const j = JSON.parse(await http('POST', 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false', { json: body }));
  const sections = j.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents || [];
  const videos = [];
  for (const s of sections) {
    for (const it of s.itemSectionRenderer?.contents || []) {
      const v = it.videoRenderer;
      if (v?.videoId) {
        videos.push({
          id: v.videoId,
          title: v.title?.runs?.[0]?.text || '',
          channel: v.ownerText?.runs?.[0]?.text || '',
          seconds: toSeconds(v.lengthText?.simpleText)
        });
      }
    }
  }
  return videos;
}

/* ---------- captions: three YouTube app identities, first one that gives a real caption file wins ---------- */
const CLIENTS = [
  { name: 'ANDROID', version: '20.10.38', ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    extra: { androidSdkVersion: 34, osName: 'Android', osVersion: '14' } },
  { name: 'IOS', version: '20.10.4', ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    extra: { deviceModel: 'iPhone16,2', osName: 'iPhone', osVersion: '18.3.2.22D82' } },
  { name: 'ANDROID_VR', version: '1.60.19', ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    extra: { deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, osName: 'Android', osVersion: '12L' } }
];

const pickTrack = (tracks, lang) => tracks.find(t => t.languageCode === lang && t.kind !== 'asr')
  || tracks.find(t => t.languageCode?.startsWith(lang) && t.kind !== 'asr')
  || tracks.find(t => t.languageCode?.startsWith(lang))
  || tracks[0];

async function fetchCaptions(id, lang) {
  let desc = '';
  for (const c of CLIENTS) {
    let j;
    try {
      const body = {
        context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'US', ...c.extra } },
        videoId: id, contentCheckOk: true, racyCheckOk: true
      };
      j = JSON.parse(await http('POST', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { headers: { 'User-Agent': c.ua }, json: body }));
    } catch (e) { note(`  ${c.name}: ${e.message}`); continue; }
    const ps = j.playabilityStatus;
    if (!desc) desc = j.videoDetails?.shortDescription || '';
    const tracks = j.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    if (!tracks.length) {
      note(`  ${c.name}: ${ps?.status || '?'}${ps?.reason ? ` (${short(ps.reason, 48)})` : ''}, no caption tracks`);
      continue;
    }
    const track = pickTrack(tracks, lang);
    if (!track?.baseUrl) { note(`  ${c.name}: caption track has no address`); continue; }
    let text = '';
    try { text = await http('GET', track.baseUrl); } catch (e) { note(`  ${c.name}: caption download failed (${e.message})`); }
    if (!text.trim()) {
      try { text = await http('GET', `${track.baseUrl}&fmt=json3`); } catch { /* still empty */ }
    }
    if (!text.trim()) { note(`  ${c.name}: caption file was empty (YouTube gate)`); continue; }
    const cues = parseAny(text);
    if (!cues.length) { note(`  ${c.name}: could not read the caption file`); continue; }
    note(`  ${c.name}: ${tracks.length} tracks, using ${track.languageCode}${track.kind === 'asr' ? ' (auto)' : ''}, ${cues.length} lines`);
    return { cues, desc };
  }
  return { cues: [], desc };
}

/* ---------- is it the whole book? ---------- */
const SAMPLE_RE = /\b(sample|preview|fragment|proefles|proeflui?ster\w*|luistersample|uittreksel|excerpt|trailer|teaser|inkijkexemplaar|free sample|eerste hoofdstuk|first chapter)\b/i;
const TRAILER_CHANNEL = /google play|play books/i;
const partNo = title => {
  const m = (title || '').match(/(?:deel|part|teil|partie|parte|episode|aflevering|hoofdstuk|chapter)\s*(\d{1,3})/i);
  return m ? Number(m[1]) : null;
};

async function evaluate(v, lang, onStatus) {
  note(`\u2022 ${short(v.title, 44)} (${Math.round(v.seconds / 60)} min, ${short(v.channel, 22)})`);
  onStatus?.(`Checking: ${short(v.title, 40)}`);
  const { cues: raw, desc } = await fetchCaptions(v.id, lang);
  const cues = cleanCues(raw);
  const words = cues.reduce((n, c) => n + wc(c.text), 0);
  if (words < 200) { note(`  not usable: only ${words} words`); return null; }
  const { chapters, sparse } = structure(cues, descChapters(desc));
  if (!chapters.length) { note('  not usable: no readable text'); return null; }
  chapters.forEach(ch => { ch.vid = v.id; });
  note(`  ok: ${words} words`);
  return {
    id: v.id, title: v.title, channel: v.channel, seconds: v.seconds, chapters, words, sparse,
    sample: SAMPLE_RE.test(`${v.title} ${desc.slice(0, 400)}`), part: partNo(v.title)
  };
}

function makeReport(words, expected, seconds, sample, parts) {
  const coverage = expected ? Math.min(1, words / expected) : null;
  const spoken = seconds ? (seconds / 60) * 140 : 0;
  let verdict = 'unknown';
  if (sample) verdict = 'sample';
  else if (coverage !== null) verdict = coverage >= 0.75 ? 'complete' : coverage >= 0.45 ? 'mostly' : 'partial';
  else if (seconds && seconds < 1500) verdict = 'sample';
  else if (seconds) verdict = 'likely';
  return {
    verdict, words, expected: expected || 0, parts,
    coverage: coverage === null ? null : Math.round(coverage * 100),
    minutes: Math.round(seconds / 60),
    captionGap: !!spoken && words < spoken * 0.5
  };
}

const SUFFIX = {
  nl: ['luisterboek', 'luisterboek volledig', 'audiobook'],
  en: ['audiobook', 'full audiobook', 'unabridged audiobook'],
  de: ['H\u00f6rbuch', 'H\u00f6rbuch komplett', 'audiobook'],
  fr: ['livre audio', 'livre audio complet', 'audiobook'],
  es: ['audiolibro', 'audiolibro completo', 'audiobook']
};

async function findText(title, lang, expected, author, onStatus) {
  const suffixes = SUFFIX[lang] || SUFFIX.en;
  const queries = [];
  if (author) queries.push(`${title} ${author} ${suffixes[0]}`);
  suffixes.forEach(s => queries.push(`${title} ${s}`));
  const seen = new Set();
  const cands = [];
  const isGood = c => !c.sample && (expected ? c.words >= expected * 0.6 : c.seconds >= 3000);

  outer: for (let qi = 0; qi < queries.length; qi++) {
    if (qi > 0) onStatus?.(`Still looking for the full book (${qi + 1} of ${queries.length})\u2026`);
    let vids = [];
    try {
      vids = await search(queries[qi], lang, true);
      if (vids.length < 3) {
        const more = await search(queries[qi], lang, false);
        for (const v of more) if (!vids.some(x => x.id === v.id)) vids.push(v);
      }
    } catch (e) { note(`search failed: ${e.message}`); continue; }
    vids = vids.filter(v => v.seconds >= 600 && !seen.has(v.id));
    const real = vids.filter(v => !TRAILER_CHANNEL.test(v.channel) && !SAMPLE_RE.test(v.title));
    note(`search "${short(queries[qi], 40)}": ${vids.length} videos, ${vids.length - real.length} trailers skipped`);
    for (const v of (real.length ? real : vids).slice(0, 6)) {
      seen.add(v.id);
      try {
        const c = await evaluate(v, lang, onStatus);
        if (!c) continue;
        cands.push(c);
        if (isGood(c) && (!expected || c.words >= expected * 0.85)) break outer;
      } catch (e) { note(`  failed: ${e.message}`); }
    }
    if (cands.some(isGood)) break;
  }
  if (!cands.length) return null;

  const rank = c => c.words * (c.sample ? 0.3 : 1);
  const best = [...cands].sort((a, b) => rank(b) - rank(a))[0];
  let chosen = [best];

  /* a book uploaded in several parts: join the parts from the same channel in order */
  const byPart = new Map();
  for (const c of cands) {
    if (c.part !== null && !c.sample && c.channel === best.channel && !byPart.has(c.part)) byPart.set(c.part, c);
  }
  if (byPart.size >= 2) {
    const parts = [...byPart.values()].sort((a, b) => a.part - b.part);
    if (parts.reduce((n, c) => n + c.words, 0) > best.words * 1.3) chosen = parts;
  }

  const chapters = chosen.length === 1
    ? best.chapters
    : chosen.flatMap(c => {
        const ch = c.chapters.map(x => ({ ...x }));
        if (!ch[0].title) ch[0].title = `Part ${c.part}`;
        return ch;
      });
  const words = chosen.reduce((n, c) => n + c.words, 0);
  const seconds = chosen.reduce((n, c) => n + c.seconds, 0);
  const sample = chosen.every(c => c.sample);
  return {
    chapters,
    sparse: chosen.some(c => c.sparse),
    videoId: chosen[0].id,
    videoTitle: chosen.length > 1 ? `${chosen.length} parts` : best.title,
    report: makeReport(words, expected, seconds, sample, chosen.length)
  };
}

/* ---------- cover, author, length of the printed book ---------- */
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
      pages: v.pageCount || 0,
      cover: link.replace('http://', 'https://').replace('&edge=curl', '').replace('zoom=1', 'zoom=2')
    };
  });
  return bestOf(title, items);
}

async function openLibrary(title) {
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(title)}&limit=10&fields=title,author_name,cover_i,number_of_pages_median`;
  const j = JSON.parse(await http('GET', url));
  const items = (j.docs || []).map(d => ({
    title: d.title || '',
    author: (d.author_name || [])[0] || '',
    pages: d.number_of_pages_median || 0,
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : ''
  }));
  return bestOf(title, items);
}

async function findMeta(title) {
  let meta = { cover: '', author: '', pages: 0 };
  for (const source of [googleBooks, openLibrary]) {
    try {
      const r = await source(title);
      if (r) {
        meta = { cover: meta.cover || r.cover, author: meta.author || r.author, pages: meta.pages || r.pages };
        if (meta.cover && meta.author && meta.pages) break;
      }
    } catch (e) { note(`book info lookup failed: ${e.message}`); }
  }
  return meta;
}

export async function findBook(title, lang, onStatus) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  LOG = [];
  const meta = await findMeta(title);
  const expected = meta.pages ? meta.pages * 250 : 0;
  note(`book info: ${meta.author || 'author unknown'}, ${meta.pages ? `${meta.pages} pages (about ${expected} words)` : 'length unknown'}`);

  /* 1. free public-domain libraries: clean text with real punctuation and chapters */
  onStatus?.('Checking the free book libraries\u2026');
  const free = await findGutenberg(title, lang, meta.author, note);
  if (free) {
    return {
      cover: meta.cover,
      author: meta.author || free.author,
      chapters: free.chapters,
      sparse: false,
      videoId: '',
      videoTitle: 'Project Gutenberg (free, public domain)',
      report: { verdict: 'complete', words: free.words, expected: expected || 0, parts: 1, coverage: null, minutes: 0, captionGap: false },
      log: LOG.slice()
    };
  }

  /* 2. YouTube captions */
  onStatus?.('Searching YouTube\u2026');
  const text = await findText(title, lang, expected, meta.author, onStatus);
  const cover = meta.cover || (text ? `https://i.ytimg.com/vi/${text.videoId}/hqdefault.jpg` : '');
  return { cover, author: meta.author, ...(text || {}), log: LOG.slice() };
}
