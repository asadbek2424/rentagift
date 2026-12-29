#!/usr/bin/env bash
# Emulyator sinovi uchun: vaqtinchalik sertifikat (faqat debug yig'ma ishonadi) va kodsiz sinov ilovalari.
# Hammasi CI ichida yaratiladi, repoga ham, haqiqiy (release) ilovaga ham tushmaydi.
set -euo pipefail
cd "$(dirname "$0")/.."
T=$PWD/test/tmp; mkdir -p "$T" app/src/debug/res/raw app/src/debug/res/xml
openssl req -x509 -newkey rsa:2048 -nodes -days 3 -keyout "$T/ca.key" -out "$T/ca.crt" -subj "/CN=ARES test CA" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout "$T/s.key" -out "$T/s.csr" -subj "/CN=10.0.2.2" 2>/dev/null
openssl x509 -req -in "$T/s.csr" -CA "$T/ca.crt" -CAkey "$T/ca.key" -CAcreateserial -days 3 -out "$T/s.crt" -extfile <(echo "subjectAltName=IP:10.0.2.2") 2>/dev/null
cp "$T/ca.crt" app/src/debug/res/raw/test_ca.crt
cat > app/src/debug/res/xml/net.xml <<'X'
<?xml version="1.0" encoding="utf-8"?>
<network-security-config><base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system" /><certificates src="@raw/test_ca" /></trust-anchors></base-config></network-security-config>
X
cat > app/src/debug/AndroidManifest.xml <<'X'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:networkSecurityConfig="@xml/net" /></manifest>
X
# kodsiz ilovalar: oyna sarlavhasi — sinov matni
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1); PL=$(ls -d "$ANDROID_HOME"/platforms/android-* | sort -V | tail -1)/android.jar
keytool -genkeypair -keystore "$T/k.jks" -storepass sinov123 -alias a -keyalg RSA -validity 9 -dname CN=t >/dev/null 2>&1
mk() { # paket, nomi, oyna sarlavhasi
  cat > "$T/m.xml" <<X
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="$1" android:versionCode="1" android:versionName="1">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="33" />
<application android:hasCode="false" android:label="$2" android:theme="@android:style/Theme.DeviceDefault.Light.DarkActionBar">
<activity android:name="android.app.Activity" android:label="$3" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity>
</application></manifest>
X
  "$BT/aapt2" link -o "$T/imzosiz-$1.apk" -I "$PL" --manifest "$T/m.xml"
  "$BT/apksigner" sign --ks "$T/k.jks" --ks-pass pass:sinov123 --out "$T/$1.apk" "$T/imzosiz-$1.apk"
}
mk uz.sinov.hamyonbank "Sinov Bank" "Hisobingiz 1250000"
mk uz.sinov.kodli "Kodli oyna" "Kirish kodi 482913"
mk uz.sinov.yubor "Sinov oyna" "Yuborish tugmasi"
mk uz.sinov.tolov "Sinov to'lov" "To'lash tugmasi"
# YouTube o'rnidagi sinov ilovasi: havolani ochadi, «chaladi», keyingisiga o'tadi
D=$T/tube; mkdir -p "$D/o"
cat > "$D/Main.java" <<'X'
package uz.sinov.tube;
import android.app.Activity;import android.content.Intent;import android.media.*;import android.media.session.*;import android.os.Bundle;
public class Main extends Activity{
  MediaSession s;int n=1;String v="?";boolean on;AudioTrack t;AudioManager am;AudioFocusRequest fr;
  public void onCreate(Bundle b){super.onCreate(b);am=getSystemService(AudioManager.class);
    t=new AudioTrack.Builder().setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build()).setAudioFormat(new AudioFormat.Builder().setSampleRate(8000).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()).setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(16000).build();
    t.write(new short[8000],0,8000);t.setLoopPoints(0,8000,-1);
    fr=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setOnAudioFocusChangeListener(new AudioManager.OnAudioFocusChangeListener(){public void onAudioFocusChange(int c){if(c==AudioManager.AUDIOFOCUS_GAIN){if(on)st(true);}else if(c==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT)st(false);else{on=false;st(false);}}}).build();
    s=new MediaSession(this,"tube");s.setCallback(new MediaSession.Callback(){
      public void onPlay(){go();}public void onPause(){on=false;st(false);}public void onSkipToNext(){n++;md();go();}public void onSkipToPrevious(){n--;md();go();}public void onSeekTo(long p){android.util.Log.i("SINOV","seek "+p);st(on);}public void onCustomAction(String a,Bundle e){android.util.Log.i("SINOV","custom "+a);}});
    s.setActive(true);in(getIntent());}
  protected void onNewIntent(Intent i){in(i);}
  void in(Intent i){if(i.hasExtra("kim")){xabar(i.getStringExtra("kim"),i.getStringExtra("matn"));return;}if(i.getData()!=null){v=i.getData().getQueryParameter("v");n=1;}md();if(i.getData()!=null)go();}
  void go(){on=true;am.requestAudioFocus(fr);st(true);}
  void md(){s.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE,v+" "+n).putString(MediaMetadata.METADATA_KEY_ARTIST,"Sinov").build());setTitle(v+" "+n);}
  void st(boolean p){android.util.Log.i("SINOV","holat "+p);try{if(p)t.play();else t.pause();}catch(Exception e){}s.setPlaybackState(new PlaybackState.Builder().setActions(PlaybackState.ACTION_PLAY|PlaybackState.ACTION_PAUSE|PlaybackState.ACTION_SKIP_TO_NEXT|PlaybackState.ACTION_SKIP_TO_PREVIOUS|PlaybackState.ACTION_SEEK_TO).addCustomAction("like","Like",android.R.drawable.star_on).setState(p?PlaybackState.STATE_PLAYING:PlaybackState.STATE_PAUSED,0,1f).build());}
  void xabar(String kim,String matn){android.app.NotificationManager nm=getSystemService(android.app.NotificationManager.class);nm.createNotificationChannel(new android.app.NotificationChannel("x","x",4));
    android.app.PendingIntent pi=android.app.PendingIntent.getBroadcast(this,kim.hashCode(),new Intent(this,Rx.class).putExtra("kim",kim),android.app.PendingIntent.FLAG_MUTABLE|android.app.PendingIntent.FLAG_UPDATE_CURRENT);
    android.app.Notification.Action a=new android.app.Notification.Action.Builder(null,"Reply",pi).addRemoteInput(new android.app.RemoteInput.Builder("r").setLabel("r").build()).build();
    nm.notify(kim.hashCode(),new android.app.Notification.Builder(this,"x").setSmallIcon(android.R.drawable.star_on).setCategory("msg").setStyle(new android.app.Notification.MessagingStyle("Men").addMessage(matn,System.currentTimeMillis(),kim)).setContentTitle(kim).setContentText(matn).addAction(a).build());moveTaskToBack(true);}
}
X
cat > "$D/Rx.java" <<'X'
package uz.sinov.tube;
public class Rx extends android.content.BroadcastReceiver{public void onReceive(android.content.Context c,android.content.Intent i){android.os.Bundle b=android.app.RemoteInput.getResultsFromIntent(i);android.util.Log.i("SINOV","javob "+i.getStringExtra("kim")+": "+(b==null?null:b.getCharSequence("r")));}}
X
cat > "$D/m.xml" <<'X'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="uz.sinov.tube" android:versionCode="1" android:versionName="1">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="33" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<application android:label="Sinov musiqa"><receiver android:name=".Rx" android:exported="false" /><activity android:name=".Main" android:launchMode="singleTask" android:exported="true">
<intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>
<intent-filter><action android:name="android.intent.action.VIEW" /><category android:name="android.intent.category.DEFAULT" /><category android:name="android.intent.category.BROWSABLE" /><data android:scheme="https" android:host="www.youtube.com" /></intent-filter>
</activity></application></manifest>
X
javac -nowarn -source 8 -target 8 -bootclasspath "$PL" -d "$D/o" "$D/Main.java" "$D/Rx.java"
"$BT/d8" --min-api 26 --lib "$PL" --output "$D" $(find "$D/o" -name '*.class')
"$BT/aapt2" link -o "$D/a.apk" -I "$PL" --manifest "$D/m.xml"
(cd "$D" && zip -q a.apk classes.dex)
"$BT/zipalign" -f 4 "$D/a.apk" "$D/b.apk"
"$BT/apksigner" sign --ks "$T/k.jks" --ks-pass pass:sinov123 --out "$T/uz.sinov.tube.apk" "$D/b.apk"
# Telegram o'rnidagi sinov ilovasi: ochilganda ESKI chat (guruh) turadi, so'ralgan odamning chati 2 soniyadan keyin ochiladi
D=$T/xabar; mkdir -p "$D/o"
cat > "$D/Main.java" <<'X'
package uz.sinov.xabar;
import android.app.Activity;import android.content.Intent;import android.os.*;import android.view.*;import android.widget.*;
public class Main extends Activity{
  TextView t;EditText e;
  public void onCreate(Bundle b){super.onCreate(b);requestWindowFeature(Window.FEATURE_NO_TITLE);LinearLayout l=new LinearLayout(this);l.setOrientation(1);l.setFitsSystemWindows(true);
    t=new TextView(this);t.setText("Sinfdoshlar guruhi");l.addView(t);View v=new View(this);l.addView(v,new LinearLayout.LayoutParams(-1,0,1));
    LinearLayout r=new LinearLayout(this);e=new EditText(this);r.addView(e,new LinearLayout.LayoutParams(0,-2,1));Button s=new Button(this);s.setText("Send");r.addView(s);l.addView(r);setContentView(l);
    s.setOnClickListener(new View.OnClickListener(){public void onClick(View x){android.util.Log.i("SINOV","chat ["+t.getText()+"] "+e.getText());e.setText("");}});in(getIntent());}
  protected void onNewIntent(Intent i){in(i);}
  void in(Intent i){if(i.getData()==null)return;final String p=""+i.getData().getQueryParameter("phone");new Handler().postDelayed(new Runnable(){public void run(){if(p.endsWith("1112233"))t.setText("Onajonim");}},2000);}
}
X
cat > "$D/m.xml" <<'X'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="uz.sinov.xabar" android:versionCode="1" android:versionName="1">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="33" />
<application android:label="Sinov chat"><activity android:name=".Main" android:launchMode="singleTask" android:exported="true">
<intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter>
<intent-filter><action android:name="android.intent.action.VIEW" /><category android:name="android.intent.category.DEFAULT" /><category android:name="android.intent.category.BROWSABLE" /><data android:scheme="tg" /></intent-filter>
</activity></application></manifest>
X
javac -nowarn -source 8 -target 8 -bootclasspath "$PL" -d "$D/o" "$D/Main.java"
"$BT/d8" --min-api 26 --lib "$PL" --output "$D" $(find "$D/o" -name '*.class')
"$BT/aapt2" link -o "$D/a.apk" -I "$PL" --manifest "$D/m.xml"
(cd "$D" && zip -q a.apk classes.dex)
"$BT/zipalign" -f 4 "$D/a.apk" "$D/b.apk"
"$BT/apksigner" sign --ks "$T/k.jks" --ks-pass pass:sinov123 --out "$T/uz.sinov.xabar.apk" "$D/b.apk"
# reklama filtri sinovi: bir xil kodli ikkita ilova, bittasi tanlanadi, ikkinchisi yo'q
for V in reklama oddiy; do
D=$T/$V; mkdir -p "$D/o"
cat > "$D/Main.java" <<X
package uz.sinov.$V;
import android.app.Activity;import android.os.*;import android.widget.*;import java.net.*;
public class Main extends Activity{
  public void onCreate(Bundle b){super.onCreate(b);TextView t=new TextView(this);t.setText("Sinov $V");setContentView(t);}
  protected void onResume(){super.onResume();new Thread(new Runnable(){public void run(){StringBuilder s=new StringBuilder();
    for(String h:new String[]{"googleads.g.doubleclick.net","example.com"}){try{s.append(h+"="+InetAddress.getByName(h).getHostAddress()+" ");}catch(Exception e){s.append(h+"=xato ");}}
    try{HttpURLConnection c=(HttpURLConnection)new URL("https://example.com/").openConnection();c.setConnectTimeout(8000);c.setReadTimeout(8000);s.append("sayt="+c.getResponseCode());}catch(Exception e){s.append("sayt="+e);}
    android.util.Log.i("SINOV","tarmoq $V "+s);}}).start();}
}
X
cat > "$D/m.xml" <<X
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="uz.sinov.$V" android:versionCode="1" android:versionName="1">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="33" /><uses-permission android:name="android.permission.INTERNET" />
<application android:label="Aa sinov $V"><activity android:name=".Main" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity></application></manifest>
X
javac -nowarn -source 8 -target 8 -bootclasspath "$PL" -d "$D/o" "$D/Main.java"
"$BT/d8" --min-api 26 --lib "$PL" --output "$D" $(find "$D/o" -name '*.class')
"$BT/aapt2" link -o "$D/a.apk" -I "$PL" --manifest "$D/m.xml"
(cd "$D" && zip -q a.apk classes.dex)
"$BT/zipalign" -f 4 "$D/a.apk" "$D/b.apk"
"$BT/apksigner" sign --ks "$T/k.jks" --ks-pass pass:sinov123 --out "$T/uz.sinov.$V.apk" "$D/b.apk"
done
# sinov ovozlari: «egasi» (ayol), begona ikki kishi — o'rgatishda ishlatilmagan ovozlar
V=$T/v; mkdir -p "$V"; B=https://huggingface.co/rhasspy/piper-voices/resolve/main
for v in ru/ru_RU/irina/medium ru/ru_RU/dmitri/medium tr/tr_TR/dfki/medium; do IFS=/ read -r a b c d <<< "$v"; for e in onnx onnx.json; do curl -sSfLo "$V/$c.$e" "$B/$v/$b-$c-$d.$e"; done; done
pip install -q piper-tts scipy numpy vosk 2>/dev/null || pip install -q --break-system-packages piper-tts scipy numpy vosk
curl -sSfLo "$T/nutq.zip" https://github.com/asadbek2424/rentagift/releases/download/vosk-uz/vosk-uz.zip && (cd "$T" && unzip -qo nutq.zip)
python3 test/ovoz.py "$T"
ls "$T"
