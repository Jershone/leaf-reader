/* Library services you can log in to. The library site opens inside Leaf (a native browser layer) and Leaf only
   changes how it looks with the CSS below. Your login happens on the library's own page. */

export const SERVICES = [
  { id: 'obib', name: 'Online Bibliotheek', note: 'Dutch library card · official sign-in and protected reader', url: 'https://www.onlinebibliotheek.nl', allowReadAloud: false },
  { id: 'libby', name: 'Libby (OverDrive)', note: 'Library card: e-books and audiobooks', url: 'https://libbyapp.com' },
  { id: 'storytel', name: 'Storytel', note: 'Subscription', url: 'https://www.storytel.com' },
  { id: 'nextory', name: 'Nextory', note: 'Subscription', url: 'https://nextory.com' },
  { id: 'custom', name: 'Other library', note: 'Type its web address below', url: '' }
];

export const THEME_CSS = `
html,body{background:#1a130f!important;color:#f1e6cc!important;font-family:Georgia,'Times New Roman',serif!important}
body *:not(img):not(video):not(canvas):not(svg):not(path):not(iframe){background-color:transparent!important;color:inherit!important;border-color:rgba(241,230,204,.18)!important}
header,nav,footer,[role=dialog],[class*=modal],[class*=Modal],[class*=drawer],[class*=menu]{background-color:#1a130f!important}
a,a *{color:#a0be8c!important}
button,input,select,textarea,[role=button]{background-color:rgba(255,255,255,.07)!important;color:#f1e6cc!important;border:1px solid rgba(241,230,204,.22)!important;border-radius:14px!important}
::placeholder{color:rgba(241,230,204,.5)!important}
img{border-radius:8px}
::selection{background:rgba(160,190,140,.4)}
`;

/* Keep the provider's own protected reader functional. This deliberately styles only the page surface,
   text and links; it does not rewrite reader controls or extract protected book content. */
export const ONLINE_BIBLIOTHEEK_CSS = `
html,body{background:#1a130f!important;color:#f1e6cc!important;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif!important}
a,a *{color:#a0be8c!important}
::selection{background:rgba(160,190,140,.35)}
`;

export function openService(s, lang, toast) {
  let url = s.id === 'custom' ? (localStorage.getItem('leaf.customUrl') || '').trim() : s.url;
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (!url) { toast('Type the web address first.'); return; }
  const n = window.LeafNative;
  if (!n || !n.openBrowser) { toast('The library browser works in the Leaf Android app only.'); return; }
  const css = s.id === 'obib' ? ONLINE_BIBLIOTHEEK_CSS : THEME_CSS;
  n.openBrowser(url, css + (s.css || ''), lang || 'nl', s.allowReadAloud !== false);
}
