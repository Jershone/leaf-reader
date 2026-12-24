/* Library services you can log in to. The library site opens inside Leaf (a native browser layer) and Leaf only
   changes how it looks with the CSS below. Your login happens on the library's own page. */

export const SERVICES = [
  { id: 'obib', name: 'Online Bibliotheek', note: 'Dutch library card: e-books and audiobooks', url: 'https://www.onlinebibliotheek.nl' },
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

export function openService(s, lang, toast) {
  let url = s.id === 'custom' ? (localStorage.getItem('leaf.customUrl') || '').trim() : s.url;
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (!url) { toast('Type the web address first.'); return; }
  const n = window.LeafNative;
  if (!n || !n.openBrowser) { toast('The library browser works in the Leaf Android app only.'); return; }
  n.openBrowser(url, THEME_CSS + (s.css || ''), lang || 'nl');
}
