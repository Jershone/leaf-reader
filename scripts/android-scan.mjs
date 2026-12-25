import fs from 'node:fs';

const javaDir = 'android/app/src/main/java/com/leaf/reader';

function patch(file, pairs) {
  let s = fs.readFileSync(file, 'utf8');
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(`Patch anchor not found in ${file}: ${from.slice(0, 50)}`);
    s = s.replace(from, () => to);
  }
  fs.writeFileSync(file, s);
}

/* ---------- LeafScan: Google code scanner (barcodes), document scanner (crop and clean pages) and text recognition (OCR) ---------- */
fs.writeFileSync(`${javaDir}/LeafScan.java`, `package com.leaf.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.util.Base64;
import android.webkit.WebView;
import com.google.android.gms.tasks.OnCanceledListener;
import com.google.android.gms.tasks.OnFailureListener;
import com.google.android.gms.tasks.OnSuccessListener;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning;
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public class LeafScan {
  static final int REQ = 7311;
  private final Activity activity;
  private final WebView web;
  private String mode = "ocr";
  private TextRecognizer recognizer;

  LeafScan(Activity activity, WebView web) {
    this.activity = activity;
    this.web = web;
  }

  private void js(final String code) {
    web.post(new Runnable() {
      public void run() { web.evaluateJavascript(code, null); }
    });
  }

  private void fail(String message) {
    js("window.__leafScanErr(" + JSONObject.quote(String.valueOf(message)) + ")");
  }

  /* ---------- barcode (ISBN) ---------- */
  void barcode() {
    try {
      GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
          .setBarcodeFormats(Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8, Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E,
              Barcode.FORMAT_CODE_128, Barcode.FORMAT_CODE_39, Barcode.FORMAT_QR_CODE)
          .build();
      GmsBarcodeScanning.getClient(activity, options).startScan()
          .addOnSuccessListener(new OnSuccessListener<Barcode>() {
            public void onSuccess(Barcode code) {
              String v = code.getRawValue();
              js("window.__leafScanCode(" + JSONObject.quote(v == null ? "" : v) + ")");
            }
          })
          .addOnCanceledListener(new OnCanceledListener() {
            public void onCanceled() { fail("cancelled"); }
          })
          .addOnFailureListener(new OnFailureListener() {
            public void onFailure(Exception e) { fail(e.getMessage()); }
          });
    } catch (Exception e) {
      fail(e.getMessage());
    }
  }

  /* ---------- pages: crop and clean with the document scanner ---------- */
  void pages(String scanMode, int limit) {
    mode = scanMode;
    try {
      GmsDocumentScannerOptions options = new GmsDocumentScannerOptions.Builder()
          .setGalleryImportAllowed(true)
          .setPageLimit(limit)
          .setResultFormats(GmsDocumentScannerOptions.RESULT_FORMAT_JPEG)
          .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
          .build();
      GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
          .addOnSuccessListener(new OnSuccessListener<IntentSender>() {
            public void onSuccess(IntentSender sender) {
              try {
                activity.startIntentSenderForResult(sender, REQ, null, 0, 0, 0);
              } catch (Exception e) {
                fail(e.getMessage());
              }
            }
          })
          .addOnFailureListener(new OnFailureListener() {
            public void onFailure(Exception e) { fail(e.getMessage()); }
          });
    } catch (Exception e) {
      fail(e.getMessage());
    }
  }

  void onResult(int requestCode, int resultCode, Intent data) {
    if (requestCode != REQ) { return; }
    if (resultCode != Activity.RESULT_OK || data == null) { fail("cancelled"); return; }
    try {
      GmsDocumentScanningResult result = GmsDocumentScanningResult.fromActivityResultIntent(data);
      List<GmsDocumentScanningResult.Page> list = result == null ? null : result.getPages();
      if (list == null || list.isEmpty()) { fail("No pages were scanned"); return; }
      List<Uri> uris = new ArrayList<Uri>();
      for (GmsDocumentScanningResult.Page p : list) { uris.add(p.getImageUri()); }
      if ("cover".equals(mode)) { cover(uris.get(0)); } else { ocr(uris); }
    } catch (Exception e) {
      fail(e.getMessage());
    }
  }

  /* the cropped page becomes a cover picture (small JPEG, sent to the app as a data address) */
  private void cover(Uri uri) {
    try {
      BitmapFactory.Options bounds = new BitmapFactory.Options();
      bounds.inJustDecodeBounds = true;
      InputStream a = activity.getContentResolver().openInputStream(uri);
      BitmapFactory.decodeStream(a, null, bounds);
      a.close();
      int sample = 1;
      while (bounds.outWidth / sample > 1600 || bounds.outHeight / sample > 1600) { sample *= 2; }
      BitmapFactory.Options o = new BitmapFactory.Options();
      o.inSampleSize = sample;
      InputStream b = activity.getContentResolver().openInputStream(uri);
      Bitmap bmp = BitmapFactory.decodeStream(b, null, o);
      b.close();
      if (bmp == null) { fail("Could not read the picture"); return; }
      int w = bmp.getWidth(), h = bmp.getHeight();
      float scale = Math.min(1f, 800f / Math.max(w, h));
      Bitmap small = Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), true);
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      small.compress(Bitmap.CompressFormat.JPEG, 78, out);
      js("window.__leafScanCover('data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP) + "')");
    } catch (Exception e) {
      fail(e.getMessage());
    }
  }

  /* ---------- OCR: text recognition on every page, one after the other ---------- */
  private void ocr(List<Uri> uris) {
    recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
    next(uris, 0, new StringBuilder());
  }

  private void next(final List<Uri> uris, final int i, final StringBuilder all) {
    if (i >= uris.size()) {
      js("window.__leafScanText(" + JSONObject.quote(all.toString()) + ")");
      return;
    }
    js("window.__leafScanProg(" + (i + 1) + "," + uris.size() + ")");
    try {
      InputImage image = InputImage.fromFilePath(activity, uris.get(i));
      recognizer.process(image)
          .addOnSuccessListener(new OnSuccessListener<Text>() {
            public void onSuccess(Text text) {
              for (Text.TextBlock block : text.getTextBlocks()) {
                all.append(block.getText()).append((char) 10).append((char) 10);
              }
              all.append("@@PAGE@@").append((char) 10).append((char) 10);
              next(uris, i + 1, all);
            }
          })
          .addOnFailureListener(new OnFailureListener() {
            public void onFailure(Exception e) { next(uris, i + 1, all); }
          });
    } catch (Exception e) {
      next(uris, i + 1, all);
    }
  }
}
`);

/* ---------- hook it into the app ---------- */
patch(`${javaDir}/LeafNative.java`, [
  ['  private final LeafBrowser browser;', '  private final LeafBrowser browser;\n  private final LeafScan scan;'],
  ['    this.browser = new LeafBrowser(activity, this);', '    this.browser = new LeafBrowser(activity, this);\n    this.scan = new LeafScan(activity, web);'],
  ['  boolean browserBack() {', `  @JavascriptInterface
  public void scanBarcode() {
    activity.runOnUiThread(new Runnable() {
      public void run() { scan.barcode(); }
    });
  }

  @JavascriptInterface
  public void scanPages(final String mode, final int limit) {
    activity.runOnUiThread(new Runnable() {
      public void run() { scan.pages(mode, limit); }
    });
  }

  void onScanResult(int requestCode, int resultCode, android.content.Intent data) {
    scan.onResult(requestCode, resultCode, data);
  }

  boolean browserBack() {`]
]);

patch(`${javaDir}/MainActivity.java`, [
  ['import android.os.Bundle;', 'import android.content.Intent;\nimport android.os.Bundle;'],
  ['  @Override\n  public void onBackPressed() {', `  @Override
  protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (leaf != null) { leaf.onScanResult(requestCode, resultCode, data); }
  }

  @Override
  public void onBackPressed() {`]
]);

/* ---------- Google Play services libraries (barcode, document scanner, text recognition model) ---------- */
const gradle = 'android/app/build.gradle';
let g = fs.readFileSync(gradle, 'utf8');
if (!/^dependencies\s*\{/m.test(g)) throw new Error('dependencies block not found in app/build.gradle');
g = g.replace(/^dependencies\s*\{/m, m => `${m}
    implementation 'com.google.android.gms:play-services-code-scanner:16.1.0'
    implementation 'com.google.android.gms:play-services-mlkit-document-scanner:16.0.0-beta1'
    implementation 'com.google.android.gms:play-services-mlkit-text-recognition:19.0.1'`);
fs.writeFileSync(gradle, g);

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let xml = fs.readFileSync(manifestPath, 'utf8');
if (!xml.includes('com.google.mlkit.vision.DEPENDENCIES')) {
  xml = xml.replace('</application>', '    <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="ocr" />\n    </application>');
  fs.writeFileSync(manifestPath, xml);
}

console.log('scan setup done');
