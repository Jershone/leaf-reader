/* Turns the text from photographed pages (OCR) into clean paragraphs and chapters. */

const MARK = '@@PAGE@@';
const NUM = '(?:\\d{1,3}|[ivxlc]{1,7}|een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|one|two|three|four|five|six|seven|eight|nine|ten|eins|zwei|drei|vier|un|une|deux|trois|uno|dos|tres)';
const CH_RE = new RegExp(`^(?:(?:hoofdstuk|chapter|kapitel|chapitre|cap[i\u00ed]tulo|deel|part|teil|partie|parte|boek|book)\\s+${NUM}\\b.*|[ivxlc]{1,7}\\.?|prologue|proloog|prolog|epiloog|epilogue|epilog|voorwoord|preface|nawoord)$`, 'i');

const sig = l => l.toLowerCase().replace(/\d+/g, '').replace(/[^\p{L}]+/gu, ' ').trim();
const wc = s => s.split(/\s+/).filter(Boolean).length;

export function ocrToChapters(raw) {
  const pages = raw.split(MARK).map(p => p.trim()).filter(Boolean);
  const pageBlocks = pages.map(p => p.split(/\n\s*\n/).map(b => b.split('\n').map(l => l.trim()).filter(Boolean)).filter(b => b.length));

  /* running headers and footers: the same short line at the top or bottom of many pages */
  const counts = new Map();
  for (const blocks of pageBlocks) {
    if (!blocks.length) continue;
    const edges = new Set();
    for (const b of [blocks[0], blocks[blocks.length - 1]]) {
      if (b.length === 1) { const s = sig(b[0]); if (s) edges.add(s); }
    }
    edges.forEach(s => counts.set(s, (counts.get(s) || 0) + 1));
  }
  const minHits = Math.max(3, Math.ceil(pages.length * 0.3));
  const headers = new Set([...counts].filter(([, c]) => c >= minHits).map(([s]) => s));

  const paras = [];
  for (const blocks of pageBlocks) {
    blocks.forEach((lines, bi) => {
      const edge = bi === 0 || bi === blocks.length - 1;
      if (lines.length === 1) {
        const l = lines[0];
        if (/^[-\u2013\u2014 ]*\d{1,4}[-\u2013\u2014 ]*$/.test(l)) return;
        if (edge && headers.has(sig(l))) return;
      }
      let text = '';
      for (const l of lines) {
        if (!text) text = l;
        else if (/[-\u00ad]$/.test(text) && /^\p{Ll}/u.test(l)) text = text.replace(/[-\u00ad]$/, '') + l;
        else text += ` ${l}`;
      }
      text = text.replace(/\s+/g, ' ').trim();
      if (!text) return;
      const prev = paras[paras.length - 1];
      const open = prev && !prev.heading && !/[.!?\u2026"\u201d\u00bb)\u2019']$/.test(prev.text);
      if (bi === 0 && open && /^\p{Ll}/u.test(text)) prev.text += ` ${text}`;
      else paras.push({ text });
    });
  }

  const chapters = [];
  let ch = null;
  const start = title => { ch = { title, paras: [] }; chapters.push(ch); };
  for (let i = 0; i < paras.length; i++) {
    const t = paras[i].text;
    if (t.length <= 60 && CH_RE.test(t)) {
      let title = t.replace(/\.$/, '');
      const next = paras[i + 1] && paras[i + 1].text;
      if (next && next.length <= 50 && !/[.!?,;]$/.test(next) && !CH_RE.test(next)) { title += ` \u2014 ${next}`; i++; }
      start(title);
      continue;
    }
    if (!ch) start('');
    ch.paras.push(t);
  }
  return chapters.filter(c => c.paras.length && wc(c.paras.join(' ')) >= 15);
}
