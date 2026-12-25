# Leaf (NFC book reader)

Minimal, earthy reading app for Android. Tap a library book's NFC tag, name the book once, and Leaf finds the text on YouTube (captions, no API key) and the cover image, then reads it page by page with an on-device neural voice. No server needed.

## Get the APK
Every push to `main` runs the **Build Android APK** workflow (Actions tab). When it finishes, open **Releases** and download `Leaf.apk`, or grab it from the workflow run under Artifacts.

Install: open the APK on the phone and allow "install unknown apps" for the browser or file manager when asked. It is a debug build.

## How it works
- **App shell:** Capacitor wraps the web UI (`index.html`, `app.js`, `style.css`, `cover.css`) in an Android WebView.
- **NFC:** a small native plugin (`LeafNfc`, written by `scripts/android-setup.mjs` during the build) listens for NFC-A/B/F/V tags, including ISO 15693 library tags, and returns the tag UID. In plain Chrome the app falls back to Web NFC (NDEF tags only).
- **Book text:** `yt.js` searches YouTube and reads the caption track through Capacitor's native HTTP, so the requests leave from the phone itself (no CORS limit, normal phone connection).
- **Cover:** Open Library search, then the cover image by id.
- **Voice:** Piper (VITS) voices via `@diffusionstudio/vits-web`, downloaded on first use and cached.

## Notes
- Captions only exist for some videos. Auto-generated captions have no punctuation, so speech can sound flat.
- Many Dutch books have no cover on Open Library; a book-spine shape is shown instead.
- YouTube changes its internal API often, so the caption lookup in `yt.js` may need updates.
- Books are stored on the phone (localStorage).


## Online Bibliotheek support

Leaf can open the Online Bibliotheek sign-in and authorised reading experience inside its in-app library browser. The connector uses the provider's own website session and keeps its protected reader and borrowing controls in charge. For this provider, Leaf's generic **Read aloud** toolbar action is disabled so the app does not extract protected page text; use the audio and accessibility features offered by the provider's authorised reader.

This is an in-app sign-in / reader hand-off, not a native DRM implementation. Leaf does not download, decrypt, strip DRM from, or export protected books. A future native Leaf reading experience requires an officially supported provider SDK or permissioned integration.
