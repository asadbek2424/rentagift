#!/usr/bin/env bash
# 1) ilova ochiladi va qulamaydi  2) server bilan to'liq ssenariy
adb install -r -g android/app/build/outputs/apk/debug/app-debug.apk
node android/test/server.mjs
