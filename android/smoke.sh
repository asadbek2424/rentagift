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
# emulyatorning virtual audio qurilmasi AEC/NS effektlarida o'chib qoladi — sinovda bu himoya o'chiriladi
sed 's/name="wake" value="false"/name="wake" value="true"/; s#</map>#<boolean name="echo_guard" value="false" /></map>#' smoke/ares.xml > smoke/ares2.xml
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
if grep -A3 "WakeService" smoke/services2.txt | grep -q "isForeground=true"; then echo "❌ ovoz o'rgatilmasdan tinglayapti"; exit 1; fi
adb shell dumpsys notification --noredact | grep -E "Hey ARES" | head -3 || true
# dizaynni tekshirish uchun kichraytirilgan skrinshotlar (logda base64)
shot() {
  adb exec-out screencap -p > smoke/$1.png
  python3 -c "
from PIL import Image; im = Image.open('smoke/$1.png').convert('RGB'); w = 420
im.resize((w, im.height * w // im.width)).save('smoke/$1.jpg', quality=60)" 2>/dev/null \
    && echo "SHOT_BEGIN $1" && base64 -w0 smoke/$1.jpg && echo && echo "SHOT_END $1"
}
tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb shell cat /sdcard/ui.xml > smoke/ui.xml
  xy=$(python3 - "$1" <<'PY'
import re, sys
s = open("smoke/ui.xml", encoding="utf-8", errors="ignore").read()
m = re.search(r'text="' + re.escape(sys.argv[1]) + r'"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', s)
print("" if not m else "%d %d" % ((int(m[1]) + int(m[3])) // 2, (int(m[2]) + int(m[4])) // 2))
PY
)
  [ -n "$xy" ] && adb shell input tap $xy
  sleep 2
}
python3 -m pip install -q --user pillow >/dev/null 2>&1 || pip3 install -q --user --break-system-packages pillow >/dev/null 2>&1 || true
read W H < <(adb shell wm size | tail -1 | grep -o '[0-9]*x[0-9]*' | tr x ' ')
up() { adb shell input swipe $((W/2)) $((H*3/4)) $((W/2)) $((H/4)) 300; sleep 1; }
shot home
up; sleep 1; shot home2
tap_text "Sozlamalar"; shot settings
up; shot settings2
up; shot settings3
up; shot settings4
tap_text "Tarix"; shot history
adb logcat -d > smoke/logcat3.txt
if grep -E "ANR in uz.ares.phone" smoke/logcat3.txt; then
  echo "❌ ilova qotib qoldi (ANR)"; grep -A20 "ANR in uz.ares.phone" smoke/logcat3.txt | head -40
  adb root >/dev/null 2>&1; sleep 3
  adb shell 'ls -la /data/anr; for f in /data/anr/anr_*; do grep -A45 "^\"main\"" $f; done' | head -120
  exit 1
fi
if grep -E "FATAL EXCEPTION" smoke/logcat3.txt; then
  echo "❌ sahifalarni almashtirganda quladi"; grep -A30 "FATAL EXCEPTION" smoke/logcat3.txt | head -60; exit 1
fi
echo "✅ sinov o'tdi (pid $pid)"
