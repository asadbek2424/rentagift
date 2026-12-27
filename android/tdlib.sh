#!/usr/bin/env bash
# Telegram'ning rasmiy TDLib'i: shu repo Actions'ida rasmiy manbadan yig'ilgan (wake-test.yml, nima=tdlib), hashi tekshiriladi
set -euo pipefail
cd "$(dirname "$0")"
SHA=__SHA__
T=$(mktemp -d)
curl -sSfLo "$T/t.zip" https://github.com/asadbek2424/rentagift/releases/download/tdlib/tdlib-android.zip
echo "$SHA  $T/t.zip" | sha256sum -c -
unzip -q "$T/t.zip" -d "$T"
R=$(dirname "$(find "$T" -type d -name java | head -1)")
mkdir -p app/src/main/jniLibs
for a in arm64-v8a armeabi-v7a x86_64; do mkdir -p app/src/main/jniLibs/$a; cp "$R/libs/$a/"*.so app/src/main/jniLibs/$a/; done
cp -r "$R/java/org" app/src/main/java/
