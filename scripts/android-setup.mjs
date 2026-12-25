import fs from 'node:fs';

const javaDir = 'android/app/src/main/java/com/leaf/reader';
fs.mkdirSync(javaDir, { recursive: true });

fs.writeFileSync(`${javaDir}/MainActivity.java`, `package com.leaf.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  private LeafNative leaf;

  @Override
  public void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    leaf = new LeafNative(this, getBridge().getWebView());
    getBridge().getWebView().addJavascriptInterface(leaf, "LeafNative");
  }

  @Override
  public void onBackPressed() {
    if (leaf != null && leaf.browserBack()) { return; }
    super.onBackPressed();
  }
}
`);

fs.writeFileSync(`${javaDir}/LeafBrowser.java`, `package com.leaf.reader;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import org.json.JSONObject;
import org.json.JSONTokener;

/* A library website (login and reader) shown inside Leaf, restyled with Leaf's colours. Nothing is copied out of it. */
public class LeafBrowser {
  private final Activity activity;
  private final LeafNative host;
  private FrameLayout root;
  private WebView view;
  private String css = "";
  private String lang = "nl";

  LeafBrowser(Activity activity, LeafNative host) {
    this.activity = activity;
    this.host = host;
  }

  private int dp(int v) {
    return (int) (v * activity.getResources().getDisplayMetrics().density + 0.5f);
  }

  private Button pill(String label, View.OnClickListener l) {
    Button b = new Button(activity);
    b.setText(label);
    b.setAllCaps(false);
    b.setTextColor(Color.parseColor("#F1E6CC"));
    b.setTextSize(13);
    GradientDrawable g = new GradientDrawable();
    g.setColor(Color.parseColor("#3A2C20"));
    g.setCornerRadius(dp(18));
    g.setStroke(dp(1), Color.parseColor("#55F1E6CC"));
    b.setBackground(g);
    b.setPadding(dp(12), 0, dp(12), 0);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(38));
    lp.setMargins(dp(4), 0, dp(4), 0);
    b.setLayoutParams(lp);
    b.setOnClickListener(l);
    return b;
  }

  private void inject() {
    if (view == null) { return; }
    String js = "(function(){try{var s=document.getElementById('leaf-style');if(!s){s=document.createElement('style');s.id='leaf-style';(document.head||document.documentElement).appendChild(s);}s.textContent=" + JSONObject.quote(css) + ";}catch(e){}})()";
    view.evaluateJavascript(js, null);
  }

  void open(final String url, final String cssText, final String language) {
    activity.runOnUiThread(new Runnable() {
      public void run() {
        shut();
        css = cssText == null ? "" : cssText;
        lang = language == null ? "nl" : language;
        root = new FrameLayout(activity);
        root.setBackgroundColor(Color.parseColor("#1A130F"));
        root.setFitsSystemWindows(true);
        root.setClickable(true);

        view = new WebView(activity);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(view, true);
        view.setBackgroundColor(Color.parseColor("#1A130F"));
        view.setWebViewClient(new WebViewClient() {
          @Override public void onPageStarted(WebView v, String u, Bitmap f) { inject(); }
          @Override public void onPageCommitVisible(WebView v, String u) { inject(); }
          @Override public void onPageFinished(WebView v, String u) { inject(); }
        });
        FrameLayout.LayoutParams wl = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        wl.topMargin = dp(56);
        root.addView(view, wl);

        LinearLayout bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER);
        bar.setBackgroundColor(Color.parseColor("#261C15"));
        bar.addView(pill("Back", new View.OnClickListener() {
          public void onClick(View v) { if (view != null && view.canGoBack()) { view.goBack(); } }
        }));
        bar.addView(pill("Read aloud", new View.OnClickListener() {
          public void onClick(View v) { read(); }
        }));
        bar.addView(pill("Stop", new View.OnClickListener() {
          public void onClick(View v) { host.stopSpeak(); }
        }));
        bar.addView(pill("Close", new View.OnClickListener() {
          public void onClick(View v) { shut(); }
        }));
        root.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)));

        activity.addContentView(root, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        view.loadUrl(url);
      }
    });
  }

  /* Reads the selected text, or the text of the page you are looking at, with the phone's voice. Nothing is saved. */
  private void read() {
    if (view == null) { return; }
    String grab = "(function(){var t='';try{t=String(window.getSelection?window.getSelection():'');}catch(e){}if(!t.trim()){t=document.body?document.body.innerText:'';}return t;})()";
    view.evaluateJavascript(grab, new ValueCallback<String>() {
      public void onReceiveValue(String v) {
        String text = "";
        try {
          Object o = new JSONTokener(v).nextValue();
          if (o instanceof String) { text = (String) o; }
        } catch (Exception e) { /* nothing to read */ }
        text = text.trim();
        if (text.length() > 3900) { text = text.substring(0, 3900); }
        if (text.length() < 3) { return; }
        host.speak("lib", text, lang);
      }
    });
  }

  void shut() {
    if (root == null) { return; }
    try { host.stopSpeak(); } catch (Exception e) { /* ignore */ }
    try { CookieManager.getInstance().flush(); } catch (Exception e) { /* ignore */ }
    ViewGroup p = (ViewGroup) root.getParent();
    if (p != null) { p.removeView(root); }
    if (view != null) { view.destroy(); }
    root = null;
    view = null;
  }

  boolean back() {
    if (root == null) { return false; }
    if (view != null && view.canGoBack()) { view.goBack(); } else { shut(); }
    return true;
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
import com.google.android.gms.codescanner.GmsBarcodeScanner;
import com.google.android.gms.codescanner.GmsBarcodeScannerOptions;
import com.google.android.gms.codescanner.GmsBarcodeScanning;
import com.google.android.gms.tasks.OnCanceledListener;
import com.google.android.gms.tasks.OnFailureListener;
import com.google.android.gms.tasks.OnSuccessListener;
import com.google.mlkit.vision.barcode.common.Barcode;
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
  private final LeafBrowser browser;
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
    this.browser = new LeafBrowser(activity, this);
    initTts(null);
  }

  private void js(final String code) {
    web.post(new Runnable() {
      public void run() { web.evaluateJavascript(code, null); }
    });
  }

  /* ---------- Barcode (ISBN) scanner: Google's code scanner screen ---------- */
  @JavascriptInterface
  public void scanBarcode() {
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try {
          GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
              .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_QR_CODE)
              .build();
          GmsBarcodeScanner scanner = GmsBarcodeScanning.getClient(activity, options);
          scanner.startScan()
              .addOnSuccessListener(new OnSuccessListener<Barcode>() {
                public void onSuccess(Barcode b) {
                  String v = b.getRawValue();
                  js("window.__leafBarcode(" + JSONObject.quote(v == null ? "" : v) + ")");
                }
              })
              .addOnCanceledListener(new OnCanceledListener() {
                public void onCanceled() { js("window.__leafBarcodeErr('cancelled')"); }
              })
              .addOnFailureListener(new OnFailureListener() {
                public void onFailure(Exception e) {
                  js("window.__leafBarcodeErr(" + JSONObject.quote("Scanner problem: " + e.getMessage()) + ")");
                }
              });
        } catch (Exception e) {
          js("window.__leafBarcodeErr(" + JSONObject.quote("Scanner problem: " + e.getMessage()) + ")");
        }
      }
    });
  }

  /* ---------- Library browser (login page and reader inside Leaf) ---------- */
  @JavascriptInterface
  public void openBrowser(String url, String css, String lang) {
    browser.open(url, css, lang);
  }

  @JavascriptInterface
  public void closeBrowser() {
    activity.runOnUiThread(new Runnable() {
      public void run() { browser.shut(); }
    });
  }

  boolean browserBack() {
    return browser.back();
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

/* ---------- barcode scanner library (Google code scanner, scans in a Google Play services screen) ---------- */
const gradlePath = 'android/app/build.gradle';
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (!gradle.includes('play-services-code-scanner')) {
  gradle = gradle.replace(/^dependencies \{/m, "dependencies {\n    implementation 'com.google.android.gms:play-services-code-scanner:16.1.0'");
  fs.writeFileSync(gradlePath, gradle);
}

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
