/* Optional on-device AI second opinion (runs only when you tap "AI check").
   A small local language model (Qwen2.5 0.5B, about 400 MB, downloaded once) reads the start and the end
   of the book and says whether it looks complete, a sample, or only part of a book.
   It never rewrites your book text. */

let generator = null;

export async function aiVerdict(book, onStatus = () => {}) {
  const T = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
  if (!generator) {
    onStatus('Loading AI model\u2026');
    generator = await T.pipeline('text-generation', 'onnx-community/Qwen2.5-0.5B-Instruct', {
      dtype: 'q4',
      device: 'wasm',
      progress_callback: p => {
        if (p && p.status === 'progress' && typeof p.progress === 'number') onStatus(`Downloading AI model ${Math.round(p.progress)}%`);
      }
    });
  }
  onStatus('Thinking\u2026');
  const words = (book.chapters || []).flatMap(c => c.paras).join(' ').split(/\s+/).filter(Boolean);
  const start = words.slice(0, 200).join(' ');
  const end = words.slice(-200).join(' ');
  const r = book.report || {};
  const facts = `The transcript has ${words.length} words` + (r.minutes ? ` and the video lasts ${r.minutes} minutes` : '') + (r.expected ? `; the printed book has about ${r.expected} words` : '') + '.';
  const messages = [
    { role: 'system', content: 'You check audiobook transcripts. Answer with exactly one word: COMPLETE, SAMPLE or PARTIAL.' },
    { role: 'user', content: `Book title: ${book.title}\n${facts}\n\nTranscript start:\n${start}\n\nTranscript end:\n${end}\n\nIs this the complete book, only a short sample or preview, or only a partial section of the book? Answer COMPLETE, SAMPLE or PARTIAL.` }
  ];
  const out = await generator(messages, { max_new_tokens: 6, do_sample: false });
  const answer = String(out[0].generated_text.at(-1).content || '').toUpperCase();
  if (answer.includes('SAMPLE')) return 'looks like a sample';
  if (answer.includes('PARTIAL')) return 'looks like only part of the book';
  if (answer.includes('COMPLETE')) return 'looks complete';
  return 'not sure';
}
