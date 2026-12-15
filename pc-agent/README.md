# ARES Agent (Windows)

Kompyuterni ARES'ga ulaydigan kichik dastur. ARES serveriga o'zi ulanadi (port ochish shart emas).

**Ulash:** Telegram'da ARES botiga `/kompyuter` → «Yangi kompyuter ulash» → `ares-agent.exe` ni yuklab ishga tushiring → bot bergan `ARES-…@…` kalitini qo'ying.

**Nima qila oladi (1-bosqich):** ilova (Word, PowerPoint, Excel, Chrome…), sayt va hujjat/papka ochish; ekran rasmi; papka ichini ko'rish;
ARES yasagan faylni `Yuklanmalar\ARES` ga tushirib ochish.

**Nima qila olmaydi:** dastur/skript (.exe, .bat, .ps1 …) ishga tushirish, fayl o'chirish.

Fayllar: `%APPDATA%\ARES\agent.json` (token), `agent.log` (jurnal). Avtomatik ishga tushish:
`Startup\ARES Agent.vbs` (o'chirish — shu faylni o'chiring). Uzish: Telegram `/kompyuter` → «Kompyuterni uzish».

Yig'ish: `.github/workflows/pc-agent.yml` (Node SEA, windows-latest) → Releases: `pc-agent/ares-agent.exe`.
