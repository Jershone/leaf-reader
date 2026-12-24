/* Voice. First choice: the best installed Android voice (fast, offline, many languages; every installed
   speech engine is tried). Fallback: Piper neural voices in the browser. */
import { hasNativeTts, nativeSpeak, nativeStopSpeak } from './native.js';

const PREFIXES = { nl: ['nl_NL-', 'nl_'], en: ['en_US-', 'en_GB-', 'en_'], de: ['de_DE-', 'de_'], fr: ['fr_FR-', 'fr_'], es: ['es_ES-', 'es_'] };
let lib = null, voiceIds = null, run = 0, audio = null, playing = false;

const loadVits = () => (lib ||= import('https://esm.sh/@diffusionstudio/vits-web'));

async function pickVoice(vits, lang) {
  if (!voiceIds) {
    const v = await vits.voices();
    voiceIds = Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : x.key || x.id || x.name)) : Object.keys(v);
    voiceIds = voiceIds.filter(Boolean);
  }
  for (const p of PREFIXES[lang] || [lang + '_']) {
    const list = voiceIds.filter(v => v.startsWith(p));
    const best = list.find(v => v.endsWith('medium')) || list[0];
    if (best) return best;
  }
  return null;
}

/* sentences, and long unpunctuated stretches cut into short chunks */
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

async function speakPiper(id, text, lang, ui, why) {
  const vits = await loadVits();
  const voice = await pickVoice(vits, lang);
  if (!voice) {
    playing = false;
    ui.error?.(`No ${lang} voice found. ${why || ''} Install one in Settings > Text-to-speech.`.trim());
    return;
  }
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
}

window.TTS = {
  get active() { return playing; },
  async speak(text, lang, ui = {}) {
    this.stop();
    const id = ++run;
    playing = true;
    let why = '';
    if (hasNativeTts()) {
      try {
        await nativeSpeak(text, lang, () => { if (id === run) ui.state?.('playing'); });
        if (id !== run) return;
        playing = false;
        ui.done?.();
        return;
      } catch (err) {
        if (id !== run) return;
        const m = String(err.message || err);
        if (!m.startsWith('NOLANG:')) { playing = false; ui.error?.(`Voice error: ${m}`); return; }
        why = `Phone voice: ${m.slice(7)}.`;
      }
    }
    try {
      await speakPiper(id, text, lang, ui, why);
    } catch (err) {
      lib = null;
      if (id === run) { playing = false; ui.error?.(`${why} In-app voice failed: ${err?.message || err}`.trim()); }
    }
  },
  stop() {
    run++;
    playing = false;
    if (audio) { audio.pause(); audio = null; }
    nativeStopSpeak();
  }
};
