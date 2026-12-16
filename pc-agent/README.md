# ARES Agent (Windows)

Kompyuterni ARES'ga ulaydigan kichik dastur. ARES serveriga o'zi ulanadi (port ochish shart emas).

**Ulash:** Telegram'da ARES botiga `/kompyuter` → «Yangi kompyuter ulash» → `ares-agent.exe` ni yuklab ishga tushiring → bot bergan `ARES-…@…` kalitini qo'ying.

**Nima qila oladi (1-bosqich):** ilova (Word, PowerPoint, Excel, Chrome…), sayt va hujjat/papka ochish; ekran rasmi; papka ichini ko'rish;
ARES yasagan faylni `Yuklanmalar\ARES` ga tushirib ochish.

**Nima qila olmaydi:** dastur/skript (.exe, .bat, .ps1 …) ishga tushirish, fayl o'chirish.

Fayllar: `%APPDATA%\ARES\agent.json` (token), `agent.log` (jurnal). Avtomatik ishga tushish:
`Startup\ARES Agent.vbs` (o'chirish — shu faylni o'chiring). Uzish: Telegram `/kompyuter` → «Kompyuterni uzish».

Yig'ish: `.github/workflows/pc-agent.yml` (Node SEA, windows-latest) → Releases: `pc-agent/ares-agent.exe`.
Exe'ga ikonka va nom beriladi (`ares.ico`, rcedit). Imzosiz bo'lgani uchun "Unknown Publisher" ogohlantirishi
qoladi — uni butunlay yo'qotish uchun code-signing sertifikati kerak (`signtool sign`).

**Xavfsiz avtomatik yangilanish (1.6.9+):** `version.json` ed25519 bilan imzolanadi. Public key `agent.cjs`
ichida (`UPDATE_PUBKEY`), private key — GitHub secret **`ARES_UPDATE_PRIVKEY`** (PKCS8 DER base64). Secret
qo'yilmasa build imzolay olmaydi va `version.json` chiqmaydi (agentlar yangilanmaydi — begona kod tarqalmaydi).
Yangi kalit juftini yasash: `node pc-agent/gen-update-key.mjs` → chiqqan public key'ni `agent.cjs` ga qo'ying,
private key'ni secret'ga saqlang.
