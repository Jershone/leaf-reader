/* Reads an EPUB file (a zip of xhtml pages) into Leaf chapters. Used for public-domain books only. */

async function inflate(data) {
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(data);
  w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That file is not an EPUB');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen));
    files.set(name, { method, csize, off });
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

async function entry(bytes, files, name) {
  const f = files.get(name);
  if (!f) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nlen = dv.getUint16(f.off + 26, true), xlen = dv.getUint16(f.off + 28, true);
  const start = f.off + 30 + nlen + xlen;
  const data = bytes.subarray(start, start + f.csize);
  const out = f.method === 0 ? data : await inflate(data);
  return new TextDecoder().decode(out);
}

const wc = s => s.split(/\s+/).filter(Boolean).length;
const norm = s => s.replace(/\s+/g, ' ').trim();

export async function epubToChapters(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This phone cannot unpack EPUB files');
  const files = readZip(bytes);
  const container = await entry(bytes, files, 'META-INF/container.xml');
  if (!container) throw new Error('EPUB has no container');
  const dp = new DOMParser();
  const rootfile = dp.parseFromString(container, 'application/xml').querySelector('rootfile');
  const opfPath = rootfile && rootfile.getAttribute('full-path');
  if (!opfPath) throw new Error('EPUB has no book file');
  const opf = dp.parseFromString(await entry(bytes, files, opfPath), 'application/xml');
  const manifest = {};
  opf.querySelectorAll('manifest > item').forEach(i => { manifest[i.getAttribute('id')] = i.getAttribute('href'); });
  const spine = [...opf.querySelectorAll('spine > itemref')].map(r => manifest[r.getAttribute('idref')]).filter(Boolean);
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const chapters = [];
  let ch = null;
  const open = title => { ch = { title, paras: [] }; chapters.push(ch); };

  for (const href of spine) {
    const path = decodeURIComponent(new URL(href, `http://x/${dir}`).pathname.slice(1));
    const html = await entry(bytes, files, path);
    if (!html) continue;
    const doc = dp.parseFromString(html, 'text/html');
    if (!doc.body) continue;
    doc.body.querySelectorAll('em,i').forEach(e => { if (e.textContent.trim()) e.textContent = `*${e.textContent.trim()}*`; });
    doc.body.querySelectorAll('strong,b').forEach(e => { if (e.textContent.trim() && !e.closest('h1,h2,h3,h4')) e.textContent = `**${e.textContent.trim()}**`; });
    const nodes = [...doc.body.querySelectorAll('h1,h2,h3,h4,p')];
    if (nodes.length) {
      for (const n of nodes) {
        const text = norm(n.textContent);
        if (!text) continue;
        if (/^H[1-4]$/.test(n.tagName)) {
          if (text.length <= 80) open(text.replace(/\*/g, ''));
          continue;
        }
        if (/\bgoogle\b/i.test(text) && text.length < 400) continue;
        if (!ch) open('');
        ch.paras.push(text);
      }
    } else {
      for (const block of doc.body.textContent.split(/\n\s*\n/)) {
        const text = norm(block);
        if (!text || (/\bgoogle\b/i.test(text) && text.length < 400)) continue;
        if (!ch) open('');
        ch.paras.push(text);
      }
    }
  }
  return chapters.filter(c => c.paras.length && wc(c.paras.join(' ')) >= 15);
}
