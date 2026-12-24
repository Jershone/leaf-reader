/* On-device formatting model. It only restores punctuation and capital letters; it never writes or changes words.
   Model: ldenoue/punctuator-multilingual-minilm-v2 (MiniLM, 12 layers, quantized, about 35 MB, MIT licence).
   Languages that matter here: nl, en, de, fr, es (it, pl, cs, sk, sl, ro, pt, bg also work). */

const MODEL = 'ldenoue/punctuator-multilingual-minilm-v2';
const PUNCT = ['', ',', '.', '?', '!'];

let T = null, tokenizer = null, model = null, CLS = 0, SEP = 2;

async function load(onStatus) {
  if (model) return;
  T = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
  onStatus('Loading formatting model\u2026');
  tokenizer = await T.AutoTokenizer.from_pretrained(MODEL);
  model = await T.AutoModelForTokenClassification.from_pretrained(MODEL, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: p => {
      if (p && p.status === 'progress' && typeof p.progress === 'number') onStatus(`Downloading formatting model ${Math.round(p.progress)}%`);
    }
  });
  const probe = Array.from(tokenizer.encode('a'), Number);
  CLS = probe[0];
  SEP = probe[probe.length - 1];
}

const strip = w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

async function format(para) {
  if (/^(?:---|[#>])/.test(para) || (para.match(/\p{L}/gu) || []).length < 10) return para;
  const words = para.split(/\s+/).map(w => strip(w).toLowerCase()).filter(Boolean);
  if (words.length < 6) return para;
  const out = [];
  let i = 0;
  while (i < words.length) {
    const ids = [CLS];
    const last = [];
    let j = i;
    while (j < words.length) {
      const wid = Array.from(tokenizer.encode(words[j], { add_special_tokens: false }), Number);
      if (!wid.length) { last.push(ids.length - 1); j++; continue; }
      if (ids.length + wid.length + 1 > 250 && last.length) break;
      ids.push(...wid);
      last.push(ids.length - 1);
      j++;
    }
    ids.push(SEP);
    const n = ids.length;
    const input_ids = new T.Tensor('int64', BigInt64Array.from(ids, x => BigInt(x)), [1, n]);
    const attention_mask = new T.Tensor('int64', new BigInt64Array(n).fill(1n), [1, n]);
    const { logits } = await model({ input_ids, attention_mask });
    const d = logits.data;
    for (let k = 0; k < last.length; k++) {
      const base = last[k] * 8;
      let p = 0, c = 5;
      for (let a = 1; a < 5; a++) if (d[base + a] > d[base + p]) p = a;
      for (let a = 6; a < 8; a++) if (d[base + a] > d[base + c]) c = a;
      let w = words[i + k];
      if (c === 6) w = w.charAt(0).toUpperCase() + w.slice(1);
      else if (c === 7) w = w.toUpperCase();
      out.push(w + PUNCT[p]);
    }
    i = j;
  }

  let text = out.join(' ');
  text = text.replace(/([.?!])\s+(\p{Ll})/gu, (m, p, c) => `${p} ${c.toUpperCase()}`);
  text = text.charAt(0).toUpperCase() + text.slice(1);
  if (!/[.?!]$/.test(text)) text = text.replace(/,$/, '') + '.';
  const marks = (text.match(/[.?!]/g) || []).length;
  if (marks < words.length / 60 || marks > words.length / 3) return para;
  return text;
}

export async function polishBook(book, onProgress, onChapter) {
  await load(msg => onProgress(0, 1, msg));
  const total = book.chapters.reduce((n, c) => n + c.paras.length, 0);
  let done = 0, ok = 0, errors = 0, lastErr = null;
  for (const ch of book.chapters) {
    for (let i = 0; i < ch.paras.length; i++) {
      try {
        ch.paras[i] = await format(ch.paras[i]);
        ok++;
      } catch (err) {
        errors++;
        lastErr = err;
        if (ok === 0 && errors >= 5) throw lastErr;
      }
      done++;
      if (done % 4 === 0) onProgress(done, total);
      await new Promise(r => setTimeout(r, 0));
    }
    onChapter(book.chapters);
  }
}
