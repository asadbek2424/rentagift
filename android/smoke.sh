#!/usr/bin/env bash
# Emulyatorda ARES ilovasini sinash: o'rnatish → ochish → ruxsatlar → xizmat → qulash yo'qligini tekshirish
set -u
APK="$1"
mkdir -p smoke
adb install -r -g "$APK"
adb logcat -c
adb shell am start -W -n uz.ares.phone/.MainActivity
sleep 6
adb exec-out screencap -p > smoke/main.png
# xizmatni sun'iy kalit bilan ishga tushiramiz (server yo'q — qayta ulanishga urinishi kerak, qulamasligi kerak)
cat > smoke/ares.xml <<'X'
<?xml version="1.0" encoding="utf-8" standalone="yes" ?>
<map><string name="host">127.0.0.1:9</string><string name="token">xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx</string><boolean name="wake" value="false" /></map>
X
adb push smoke/ares.xml /data/local/tmp/ares.xml
adb shell chmod 644 /data/local/tmp/ares.xml
adb shell run-as uz.ares.phone mkdir -p shared_prefs
adb shell run-as uz.ares.phone cp /data/local/tmp/ares.xml shared_prefs/ares.xml
adb shell run-as uz.ares.phone cat shared_prefs/ares.xml
adb shell am force-stop uz.ares.phone
adb shell am start -W -n uz.ares.phone/.MainActivity
sleep 8
adb exec-out screencap -p > smoke/paired.png
# Maxsus imkoniyatlar xizmatini yoqamiz va ekranni o'qitib ko'ramiz
adb shell settings put secure enabled_accessibility_services uz.ares.phone/uz.ares.phone.AresAccessibility
adb shell settings put secure accessibility_enabled 1
sleep 4
adb shell dumpsys activity services uz.ares.phone | grep -E "ServiceRecord|isForeground" | head -10 | tee smoke/services.txt
adb logcat -d > smoke/logcat.txt
if grep -E "FATAL EXCEPTION|AndroidRuntime: Process: uz.ares.phone" smoke/logcat.txt; then
  echo "❌ ilova quladi"; grep -A30 "FATAL EXCEPTION" smoke/logcat.txt | head -60; exit 1
fi
pid=$(adb shell pidof uz.ares.phone || true)
if [ -z "$pid" ]; then echo "❌ jarayon yo'q"; exit 1; fi
grep -q "AresService" smoke/services.txt || { echo "❌ AresService ishlamayapti"; exit 1; }
# «Hey ARES» tinglagichi: alohida mikrofon xizmati ochiq bildirishnoma bilan ishga tushishi kerak
sed 's/name="wake" value="false"/name="wake" value="true"/' smoke/ares.xml > smoke/ares2.xml
adb push smoke/ares2.xml /data/local/tmp/ares2.xml
adb shell chmod 644 /data/local/tmp/ares2.xml
adb shell am force-stop uz.ares.phone
adb shell run-as uz.ares.phone cp /data/local/tmp/ares2.xml shared_prefs/ares.xml
adb shell run-as uz.ares.phone cat shared_prefs/ares.xml
adb shell am force-stop uz.ares.phone
adb logcat -c
adb shell am start -W -n uz.ares.phone/.MainActivity
sleep 10
adb exec-out screencap -p > smoke/wake.png
adb shell dumpsys activity services uz.ares.phone | grep -E "ServiceRecord|isForeground|foregroundServiceType" | head -20 | tee smoke/services2.txt
adb logcat -d > smoke/logcat2.txt
if grep -E "FATAL EXCEPTION" smoke/logcat2.txt; then
  echo "❌ tinglash yoqilganda quladi"; grep -A30 "FATAL EXCEPTION" smoke/logcat2.txt | head -60; exit 1
fi
grep -q "WakeService" smoke/services2.txt || { echo "❌ WakeService ishlamayapti"; exit 1; }
adb shell dumpsys notification --noredact | grep -E "Hey ARES" | head -3 || true
echo "✅ sinov o'tdi (pid $pid)"
