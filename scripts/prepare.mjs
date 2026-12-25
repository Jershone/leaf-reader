import fs from 'node:fs';

fs.rmSync('www', { recursive: true, force: true });
fs.mkdirSync('www', { recursive: true });
for (const f of ['index.html', 'app.js', 'yt.js', 'gutenberg.js', 'epub.js', 'books.js', 'ocr.js', 'library.js', 'ytplayer.js', 'native.js', 'ai.js', 'polish.js', 'scenes.js', 'tts.js', 'style.css', 'cover.css', 'scan.css', 'views.css', 'icon.svg']) {
  fs.copyFileSync(f, `www/${f}`);
}
console.log('www ready');
