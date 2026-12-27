#!/usr/bin/env bash
# Telegram'ning rasmiy TDLib'i: shu repo Actions'ida rasmiy manbadan yig'ilgan (wake-test.yml, nima=tdlib), hashi tekshiriladi
set -euo pipefail
cd "$(dirname "$0")"
SHA=2ddc373a50536db3b8dcc92339658a3eee8d1db197a2e27e97853a4387ef52c8
T=$(mktemp -d)
curl -sSfLo "$T/t.zip" https://github.com/asadbek2424/rentagift/releases/download/tdlib/tdlib-android.zip
echo "$SHA  $T/t.zip" | sha256sum -c -
unzip -q "$T/t.zip" -d "$T"
R="$T/tdlib"
mkdir -p app/src/main/jniLibs
for a in arm64-v8a armeabi-v7a x86_64; do mkdir -p app/src/main/jniLibs/$a; cp "$R/libs/$a/"*.so app/src/main/jniLibs/$a/; done
cp -r "$R/java/org" app/src/main/java/
