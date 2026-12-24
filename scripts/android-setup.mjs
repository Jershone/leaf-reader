import fs from 'node:fs';

const javaDir = 'android/app/src/main/java/com/leaf/reader';
fs.mkdirSync(javaDir, { recursive: true });

fs.writeFileSync(`${javaDir}/MainActivity.java`, `package com.leaf.reader;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(LeafNfcPlugin.class);
    super.onCreate(savedInstanceState);
  }
}
`);

fs.writeFileSync(`${javaDir}/LeafNfcPlugin.java`, `package com.leaf.reader;

import android.app.Activity;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "LeafNfc")
public class LeafNfcPlugin extends Plugin {
  private NfcAdapter adapter;

  @PluginMethod
  public void start(final PluginCall call) {
    final Activity activity = getActivity();
    adapter = NfcAdapter.getDefaultAdapter(activity);
    if (adapter == null) { call.reject("This phone has no NFC"); return; }
    if (!adapter.isEnabled()) { call.reject("NFC is turned off in Settings"); return; }
    final int flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B
        | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V
        | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try {
          adapter.enableReaderMode(activity, new NfcAdapter.ReaderCallback() {
            public void onTagDiscovered(Tag tag) {
              JSObject o = new JSObject();
              o.put("id", hex(tag.getId()));
              StringBuilder techs = new StringBuilder();
              for (String t : tag.getTechList()) { techs.append(t.replace("android.nfc.tech.", "")).append(" "); }
              o.put("techs", techs.toString().trim());
              notifyListeners("tag", o);
            }
          }, flags, null);
          call.resolve();
        } catch (Exception e) {
          call.reject("NFC reader error: " + e.getMessage());
        }
      }
    });
  }

  @PluginMethod
  public void stop(final PluginCall call) {
    final Activity activity = getActivity();
    activity.runOnUiThread(new Runnable() {
      public void run() {
        try {
          if (adapter != null) { adapter.disableReaderMode(activity); }
        } catch (Exception e) { /* already stopped */ }
        call.resolve();
      }
    });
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
fs.writeFileSync(manifestPath, xml);
console.log('android setup done');
