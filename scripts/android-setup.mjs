import fs from 'node:fs';

const javaDir = 'android/app/src/main/java/com/leaf/reader';
fs.mkdirSync(javaDir, { recursive: true });

fs.writeFileSync(`${javaDir}/MainActivity.java`, `package com.leaf.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getBridge().getWebView().addJavascriptInterface(new LeafNative(this, getBridge().getWebView()), "LeafNative");
  }
}
`);

fs.writeFileSync(`${javaDir}/LeafNative.java`, `package com.leaf.reader;

import android.app.Activity;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

public class LeafNative {
  private final Activity activity;
  private final WebView web;
  private NfcAdapter adapter;
  private TextToSpeech tts;
  private boolean ttsReady = false;
  private String pendingId = null;
  private String pendingText = null;
  private String pendingLang = null;
  private final Set<String> tried = new HashSet<String>();

  LeafNative(Activity activity, WebView web) {
    this.activity = activity;
    this.web = web;
    initTts(null);
  }

  private void js(final String code) {
    web.post(new Runnable() {
      public void run() { web.evaluateJavascript(code, null); }
    });
  }

  /* ---------- NFC ---------- */
  @JavascriptInterface
  public void startNfc() {
    adapter = NfcAdapter.getDefaultAdapter(activity);
    if (adapter == null) { js("window.__leafNfcError('This phone has no NFC')"); return; }
    if (!adapter.isEnabled()) { js("window.__leafNfcError('NFC is turned off in Settings')"); return; }
    final int flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B
        | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V
        | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try {
          adapter.enableReaderMode(activity, new NfcAdapter.ReaderCallback() {
            public void onTagDiscovered(Tag tag) {
              js("window.__leafTag('" + hex(tag.getId()) + "')");
            }
          }, flags, null);
          js("window.__leafNfcReady()");
        } catch (Exception e) {
          js("window.__leafNfcError(" + JSONObject.quote("NFC reader error: " + e.getMessage()) + ")");
        }
      }
    });
  }

  @JavascriptInterface
  public void stopNfc() {
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try {
          if (adapter != null) { adapter.disableReaderMode(activity); }
        } catch (Exception e) { /* already stopped */ }
      }
    });
  }

  /* ---------- Voice: Android text to speech, tries every installed speech engine ---------- */
  private void initTts(final String engine) {
    ttsReady = false;
    TextToSpeech.OnInitListener listener = new TextToSpeech.OnInitListener() {
      public void onInit(int status) {
        if (status == TextToSpeech.SUCCESS) {
          ttsReady = true;
          try {
            String name = engine != null ? engine : tts.getDefaultEngine();
            if (name != null) { tried.add(name); }
          } catch (Exception e) { /* ignore */ }
          tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            public void onStart(String id) { js("window.__leafTtsStart(" + JSONObject.quote(id) + ")"); }
            public void onDone(String id) { js("window.__leafTtsDone(" + JSONObject.quote(id) + ")"); }
            public void onError(String id) { js("window.__leafTtsErr(" + JSONObject.quote(id) + ",'Voice engine error')"); }
          });
          if (pendingId != null) {
            String i = pendingId, t = pendingText, l = pendingLang;
            pendingId = null; pendingText = null; pendingLang = null;
            doSpeak(i, t, l);
          }
        } else {
          if (engine != null) { tried.add(engine); }
          if (pendingId != null) {
            if (!nextEngine()) {
              String i = pendingId;
              pendingId = null; pendingText = null; pendingLang = null;
              js("window.__leafTtsErr(" + JSONObject.quote(i) + "," + JSONObject.quote("NOLANG:no working speech engine on this phone") + ")");
            }
          }
        }
      }
    };
    tts = (engine == null)
        ? new TextToSpeech(activity.getApplicationContext(), listener)
        : new TextToSpeech(activity.getApplicationContext(), listener, engine);
  }

  private boolean nextEngine() {
    try {
      List<TextToSpeech.EngineInfo> list = tts.getEngines();
      for (TextToSpeech.EngineInfo e : list) {
        if (!tried.contains(e.name)) {
          tried.add(e.name);
          tts.shutdown();
          initTts(e.name);
          return true;
        }
      }
    } catch (Exception ex) { /* no more engines */ }
    return false;
  }

  @JavascriptInterface
  public void speak(final String id, final String text, final String lang) {
    activity.runOnUiThread(new Runnable() {
      public void run() {
        if (!ttsReady) { pendingId = id; pendingText = text; pendingLang = lang; return; }
        doSpeak(id, text, lang);
      }
    });
  }

  private void doSpeak(String id, String text, String lang) {
    try {
      Locale loc = Locale.forLanguageTag(lang);
      int r = tts.isLanguageAvailable(loc);
      if (r < TextToSpeech.LANG_AVAILABLE) {
        pendingId = id; pendingText = text; pendingLang = lang;
        if (nextEngine()) { return; }
        pendingId = null; pendingText = null; pendingLang = null;
        js("window.__leafTtsErr(" + JSONObject.quote(id) + "," + JSONObject.quote("NOLANG:" + lang + " voice data is missing (engines tried: " + tried + ")") + ")");
        return;
      }
      tts.setLanguage(loc);
      try {
        Set<Voice> voices = tts.getVoices();
        Voice best = null;
        if (voices != null) {
          for (Voice v : voices) {
            if (!v.getLocale().getLanguage().equals(loc.getLanguage())) { continue; }
            if (v.getFeatures() != null && v.getFeatures().contains("notInstalled")) { continue; }
            if (best == null || v.getQuality() > best.getQuality()) { best = v; }
          }
        }
        if (best != null) { tts.setVoice(best); }
      } catch (Exception e) { /* keep default voice */ }
      tts.setSpeechRate(0.95f);
      tts.speak(text, TextToSpeech.QUEUE_FLUSH, new Bundle(), id);
    } catch (Exception e) {
      js("window.__leafTtsErr(" + JSONObject.quote(id) + "," + JSONObject.quote(String.valueOf(e)) + ")");
    }
  }

  @JavascriptInterface
  public void stopSpeak() {
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try { if (tts != null) { tts.stop(); } } catch (Exception e) { /* ignore */ }
      }
    });
  }

  /* ---------- HTTP (runs on the phone, no CORS) ---------- */
  @JavascriptInterface
  public void http(final String id, final String method, final String url, final String headersJson, final String body) {
    new Thread(new Runnable() {
      public void run() {
        try {
          HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
          c.setRequestMethod(method);
          c.setConnectTimeout(15000);
          c.setReadTimeout(30000);
          c.setInstanceFollowRedirects(true);
          JSONObject h = new JSONObject(headersJson);
          Iterator<String> it = h.keys();
          while (it.hasNext()) {
            String k = it.next();
            c.setRequestProperty(k, h.getString(k));
          }
          if (body != null && body.length() > 0) {
            c.setDoOutput(true);
            OutputStream os = c.getOutputStream();
            os.write(body.getBytes("UTF-8"));
            os.close();
          }
          int status = c.getResponseCode();
          InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
          ByteArrayOutputStream out = new ByteArrayOutputStream();
          if (in != null) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); }
            in.close();
          }
          String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
          js("window.__leafHttp(" + JSONObject.quote(id) + "," + status + ",'" + b64 + "')");
        } catch (Exception e) {
          js("window.__leafHttpErr(" + JSONObject.quote(id) + "," + JSONObject.quote(String.valueOf(e)) + ")");
        }
      }
    }).start();
  }

  private static String hex(byte[] b) {
    StringBuilder s = new StringBuilder();
    for (byte x : b) { s.append(String.format("%02X", x)); }
    return s.toString();
  }
}
`);

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let xml = fs.readFileSync(manifestPath, 'utf8');
const add = '<uses-permission android:name="android.permission.NFC" />\n    <uses-feature android:name="android.hardware.nfc" android:required="false" />';
const internet = '<uses-permission android:name="android.permission.INTERNET" />';
xml = xml.includes(internet)
  ? xml.replace(internet, `${internet}\n    ${add}`)
  : xml.replace('</manifest>', `    ${add}\n</manifest>`);
if (!xml.includes('TTS_SERVICE')) {
  xml = xml.replace('</manifest>', '    <queries>\n        <intent>\n            <action android:name="android.intent.action.TTS_SERVICE" />\n        </intent>\n    </queries>\n</manifest>');
}
fs.writeFileSync(manifestPath, xml);

/* ---------- Leaf app icon (adaptive icon: dark brown background, vine-green leaf) ---------- */
const res = 'android/app/src/main/res';
fs.mkdirSync(`${res}/drawable`, { recursive: true });
fs.mkdirSync(`${res}/mipmap-anydpi-v26`, { recursive: true });

fs.writeFileSync(`${res}/drawable/leaf_bg.xml`, `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#1A130F" />
</shape>
`);

fs.writeFileSync(`${res}/drawable/leaf_fg.xml`, `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group android:pivotX="54" android:pivotY="54" android:rotation="30">
        <path android:fillColor="#7D9C68" android:pathData="M54,24 C76,36 78,66 54,86 C30,66 32,36 54,24 Z" />
        <path android:fillColor="#688A58" android:pathData="M54,24 C76,36 78,66 54,86 Z" />
        <path android:strokeColor="#F1E6CC" android:strokeWidth="2.4" android:strokeLineCap="round" android:pathData="M54,32 L54,80" />
        <path android:strokeColor="#F1E6CC" android:strokeWidth="2.4" android:strokeLineCap="round" android:pathData="M54,48 L64,40 M54,58 L65,50 M54,68 L63,60 M54,48 L44,40 M54,58 L43,50 M54,68 L45,60" />
    </group>
</vector>
`);

const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/leaf_bg" />
    <foreground android:drawable="@drawable/leaf_fg" />
</adaptive-icon>
`;
fs.writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher.xml`, adaptive);
fs.writeFileSync(`${res}/mipmap-anydpi-v26/ic_launcher_round.xml`, adaptive);

console.log('android setup done');
