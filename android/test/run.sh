#!/usr/bin/env bash
# 1) ilova ochiladi va qulamaydi  2) server bilan to'liq ssenariy
if bash android/smoke.sh android/app/build/outputs/apk/debug/app-debug.apk > smoke.log 2>&1; then tail -1 smoke.log; else cut -c1-300 smoke.log | tail -60; exit 1; fi
node android/test/server.mjs
