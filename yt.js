/* Finds the book text (YouTube captions, no API key) and the cover (Open Library).
   Inside the Android app, requests go out natively from the phone, so there is no CORS
   limit and YouTube sees a normal home or mobile connection. */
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
const toSeconds = s => (s || '').split(':').reverse().reduce((a, v, i) => a + Number(v) * 60 ** i, 0);

function parseCaptions(xml) {
  const out = [];
  let m;
  const p = /<p\s+t="\d+"\s+d="\d+"[^>]*>([\s\S]*?)<\/p>/g;
  while ((m = p.exec(xml))) {
    const t = unescapeHtml(unescapeHtml(m[1].replace(/<[^>]+>/g, ''))).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  if (out.length) return out;
  const q = /<text[^>]*>([\s\S]*?)<\/text>/g;
  while ((m = q.exec(xml))) {
    const t = unescapeHtml(unescapeHtml(m[1])).replace(/\s+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}

/* Remove the fluff: sound tags, music notes, speaker marks, channel promo lines, repeats. */
const FLUFF = /subscribe|abonneer|duimpje|notificatie|notification|bel(?:-| )?icoon|bell icon|sponsor|patreon|link in (?:the |de )?(?:description|beschrijving)|thanks for (?:watching|listening)|(?:bedankt|dank) voor het (?:kijken|luisteren)|welkom (?:terug )?(?:bij|op) (?:mijn|ons|het) kanaal|welcome back to (?:my|the) channel/i;

function cleanLines(lines) {
  const out = [];
  for (const raw of lines) {
    const l = raw.replace(/\[[^\]]*\]/g, ' ').replace(/[\u266a\u266b]+/g, ' ').replace(/^>>\s*/, '').replace(/\s+/g, ' ').trim();
    if (!l || FLUFF.test(l) || l === out[out.length - 1]) continue;
    out.push(l);
  }
  return out;
}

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

async function captionTracks(id) {
  for (const c of CLIENTS) {
    try {
      const body = {
        context: { client: { clientName: c.name, clientVersion: c.version, hl: 'en', gl: 'US', ...c.extra } },
        videoId: id, contentCheckOk: true, racyCheckOk: true
      };
      const j = JSON.parse(await http('POST', 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { headers: { 'User-Agent': c.ua }, json: body }));
      const t = j.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (t?.length) return t;
    } catch { /* try the next client */ }
  }
  return [];
}

async function captionsFor(id, lang) {
  const tracks = await captionTracks(id);
  if (!tracks.length) return null;
  const track = tracks.find(t => t.languageCode === lang && t.kind !== 'asr')
    || tracks.find(t => t.languageCode?.startsWith(lang))
    || tracks[0];
  if (!track?.baseUrl) return null;
  const lines = cleanLines(parseCaptions(await http('GET', track.baseUrl)));
  return lines.length ? lines.join(' ') : null;
}

async function findText(title, lang) {
  const q = lang === 'nl' ? `${title} luisterboek` : `${title} audiobook`;
  const vids = (await search(q, lang)).filter(v => v.seconds > 300).slice(0, 5);
  for (const v of vids) {
    try {
      const text = await captionsFor(v.id, lang);
      if (text && text.split(' ').length > 200) return { text, videoId: v.id, videoTitle: v.title };
    } catch { /* next video */ }
  }
  return null;
}

async function findCover(title) {
  try {
    const url = `https://openlibrary.org/search.json?title=${encodeURIComponent(title)}&limit=5&fields=cover_i,title,author_name`;
    const j = JSON.parse(await http('GET', url));
    const d = (j.docs || []).find(x => x.cover_i);
    return d ? { cover: `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` } : { cover: '' };
  } catch { return { cover: '' }; }
}

export async function findBook(title, lang) {
  if (!hasNative()) throw new Error('NATIVE_ONLY');
  const [cover, text] = await Promise.all([findCover(title), findText(title, lang)]);
  return { ...cover, ...(text || {}) };
}
