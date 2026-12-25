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
# sinov ovozlari: «egasi» (ayol), begona ikki kishi — o'rgatishda ishlatilmagan ovozlar
V=$T/v; mkdir -p "$V"; B=https://huggingface.co/rhasspy/piper-voices/resolve/main
for v in ru/ru_RU/irina/medium ru/ru_RU/dmitri/medium tr/tr_TR/dfki/medium; do IFS=/ read -r a b c d <<< "$v"; for e in onnx onnx.json; do curl -sSfLo "$V/$c.$e" "$B/$v/$b-$c-$d.$e"; done; done
pip install -q piper-tts scipy numpy 2>/dev/null || pip install -q --break-system-packages piper-tts scipy numpy
python3 test/ovoz.py "$T"
ls "$T"
