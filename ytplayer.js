/* Plays the audio of the original YouTube video (the video itself is hidden) with YouTube's official player API. */

let yt = null, apiPromise = null, current = '', hooks = {};

const ERR = {
  2: 'YouTube rejected this video.',
  5: 'YouTube could not play this video here.',
  100: 'This video is no longer available.',
  101: 'The uploader blocked playing this video inside other apps.',
  150: 'The uploader blocked playing this video inside other apps.',
  153: 'YouTube refused to play inside this app.'
};

function api() {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) return resolve();
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error('Could not load the YouTube player. Check your connection.')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

async function ensure() {
  await api();
  if (yt) return yt;
  await new Promise((resolve, reject) => {
    let settled = false;
    yt = new window.YT.Player('yt-player', {
      width: 200,
      height: 200,
      playerVars: { playsinline: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, origin: location.origin },
      events: {
        onReady: () => { settled = true; resolve(); },
        onError: e => {
          const m = ERR[e.data] || `YouTube error ${e.data}.`;
          current = '';
          if (!settled) { settled = true; reject(new Error(m)); } else if (hooks.error) hooks.error(m);
        },
        onStateChange: e => { if (e.data === 0 && hooks.ended) hooks.ended(); }
      }
    });
  }).catch(err => { yt = null; throw err; });
  return yt;
}

export const original = {
  hooks(h) { hooks = h || {}; },
  async play(vid, t = 0) {
    const p = await ensure();
    if (current !== vid) {
      current = vid;
      p.loadVideoById({ videoId: vid, startSeconds: Math.max(0, t) });
    } else {
      p.seekTo(Math.max(0, t), true);
      p.playVideo();
    }
  },
  pause() { try { if (yt) yt.pauseVideo(); } catch { /* ignore */ } },
  stop() { try { if (yt) yt.stopVideo(); } catch { /* ignore */ } current = ''; },
  time() { try { return yt && yt.getCurrentTime ? yt.getCurrentTime() : 0; } catch { return 0; } },
  vid() { return current; }
};
