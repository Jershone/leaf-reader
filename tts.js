/* On-device neural TTS: Piper (VITS) voices running in the browser via ONNX Runtime.
   Voices download once on first use and are cached in the browser's private file system. */
import * as vits from 'https://esm.sh/@diffusionstudio/vits-web';

const PREFIXES = { nl: ['nl_NL-', 'nl_'], en: ['en_US-', 'en_'], de: ['de_DE-', 'de_'], fr: ['fr_FR-', 'fr_'], es: ['es_ES-', 'es_'] };
let voiceIds = null, run = 0, audio = null, playing = false;

async function pickVoice(lang) {
  voiceIds ||= Object.keys(await vits.voices());
  for (const p of PREFIXES[lang] || [lang + '_']) {
    const list = voiceIds.filter(v => v.startsWith(p));
    const best = list.find(v => v.endsWith('medium')) || list[0];
    if (best) return best;
  }
  return null;
}

/* sentences, and long unpunctuated stretches (auto captions) cut into short chunks */
function chunks(text) {
  const out = [];
  for (const s of text.match(/[^.!?]+[.!?]*\s*/g) || [text]) {
    let rest = s.trim();
    while (rest.length > 200) {
      let i = rest.lastIndexOf(' ', 160);
      if (i < 60) i = 160;
      out.push(rest.slice(0, i));
      rest = rest.slice(i).trim();
    }
    if (rest) out.push(rest);
  }
  return out.length ? out : [text];
}

function play(blob, id) {
  return new Promise(resolve => {
    audio = new Audio(URL.createObjectURL(blob));
    audio.onended = audio.onerror = () => { URL.revokeObjectURL(audio.src); resolve(); };
    if (id !== run) return resolve();
    audio.play().catch(resolve);
  });
}

window.TTS = {
  get active() { return playing; },
  async speak(text, lang, ui = {}) {
    this.stop();
    const id = ++run;
    playing = true;
    try {
      const voice = await pickVoice(lang);
      if (!voice) { playing = false; ui.error?.('No neural voice for this language yet.'); return; }
      if (!(await vits.stored()).includes(voice)) {
        await vits.download(voice, p => ui.progress?.(p.total ? p.loaded / p.total : 0));
      }
      if (id !== run) return;
      const parts = chunks(text);
      let next = vits.predict({ text: parts[0], voiceId: voice });
      for (let i = 0; i < parts.length; i++) {
        const wav = await next;
        if (id !== run) return;
        next = i + 1 < parts.length ? vits.predict({ text: parts[i + 1], voiceId: voice }) : null;
        if (i === 0) ui.state?.('playing');
        await play(wav, id);
        if (id !== run) return;
      }
      playing = false;
      ui.done?.();
    } catch (err) {
      if (id === run) { playing = false; ui.error?.('Could not load the voice. Check your connection.'); }
    }
  },
  stop() {
    run++;
    playing = false;
    if (audio) { audio.pause(); audio = null; }
  }
};
