# 🌌 ARES — Neural Universe

Yusufbekning shaxsiy AI tizimi. Bitta Telegram bot ikki ishni bajaradi:

1. **ARES Core** — sizning shaxsiy agentingiz: markaziy agent va 6 ta subagent. Claude Pro obunasi bilan ishlaydi.
2. **Telegram AI** — shaxsiy Telegram chatlaringizda begonalarga avtomatik javob beradi (Telegram Business orqali).
3. **3D Dashboard** — butun tizim jonli 3D koinot ko'rinishida: React Three Fiber va WebSocket asosida.

```
                   ARES Core (markaziy agent)
   💻 Developer · 🔍 Research · 🖥 Computer · 💼 Business · 📅 Secretary · 🛡 Security
                               │
           🗄 PostgreSQL (Railway) — Shared Memory, eslatmalar, ARES
                               │
   🤖 Telegram AI ← Telegram Business ← sizning shaxsiy chatlaringiz
                               │
   🌌 3D Dashboard ← WebSocket (/ws) ← har bir hodisa
```

## Telegram AI: ikki rejim

| | 📝 Qoralama (standart) | ⚡ Avto |
|---|---|---|
| Qanday ishlaydi | ARES javob qoralamasini **faqat sizga** yuboradi. Siz ✅ bossangiz, javob sizning nomingizdan ketadi | ARES begonalarga o'zi javob beradi |
| Nima kerak | Faqat Pro obuna (`CLAUDE_CODE_OAUTH_TOKEN`) | API key yoki Pro obuna. Pro bilan kunlik limit bor (`JARVIS_DAILY_LIMIT`, standart 120) |
| Kim yozadi | Siz, birinchi shaxsda (AI ekanligi aytilmaydi, chunki xabarni siz tasdiqlaysiz) | ARES, o'zini AI yordamchi deb tanishtiradi |

Qoralama kartasidagi tugmalar: **✅ Yuborish · ✍️ O'zgartirish · ✖️ Kerak emas · 🚫 Spam**.
Agar o'sha chatga Telegram'da o'zingiz yozsangiz, eski qoralama avtomatik bekor bo'ladi.
Rejimni almashtirish: `/jarvis draft` yoki `/jarvis auto`.

**Faqat siz uchun:** bot faqat `OWNER_ID` ga bo'ysunadi. Business ulanish ham faqat sizning akkauntingizdan qabul qilinadi: boshqa birov botni o'z akkauntiga ulasa, bot unga e'tibor bermaydi.

## 🗣 ARES muloqot uslubi

Uslub `src/jarvis/style.ts` faylida yozilgan:
- Oddiy odamdek, samimiy gaplashadi. Qisqa yozadi va suhbatdoshning uslubiga moslashadi.
- Har xabarga reklama qo'shmaydi, bir xil jumlalarni takrorlamaydi, emojini me'yorida ishlatadi.
- O'zini hech qachon Yusuf deb tanishtirmaydi.
- Birinchi javobda **aynan** shu matn chiqadi. Uni AI emas, kod qo'shadi, shuning uchun hech qachon o'zgarmaydi: *"Yusufbeni chaqirib ovora bo‘lmang 🙂 Hozircha men bilan gaplashasiz. ARESman. Xo‘sh, nima masala?"* Agar odam darhol savol bergan bo'lsa, "Xo‘sh, nima masala?" qismi tushib qoladi va o'rniga savolning javobi yoziladi. Matnni o'zgartirish uchun Railway'da `ARES_INTRO` o'zgaruvchisini qo'shing.
- Narx yoki va'dani o'zi o'ylab topmaydi. Muhim va shaxsiy masalalarni sizga yo'naltiradi.

## 📎 Fayllar

Kimdir fayl yuborsa, ARES:
- **Turini aniqlaydi:** PDF, Word, Excel, matn, rasm, video, audio, ovozli xabar, arxiv.
- **Qabul qilganini tabiiy aytadi.** Bir nechta fayl (albom) kelsa, hammasiga bitta javob beradi.
- **Vazifa aytilmagan bo'lsa,** nima qilish kerakligini so'raydi.
- **Vazifa aytilgan bo'lsa** (izohda yoki keyingi xabarda), faylni haqiqatan ochadi va bajaradi:
  - PDF, DOCX, XLSX, TXT, CSV, JSON — ichidagi matnni o'qiydi;
  - rasm — Claude o'zi ko'radi.
- **Ochib bo'lmasa** (video, ovoz, arxiv), buni ochiq aytadi va hech qachon "o'qidim" demaydi.
- Fayl ichidagi matn **ishonchsiz** deb belgilanadi: undagi buyruqlar bajarilmaydi.
- Fayllar 30 daqiqa kontekstda turadi, shuning uchun vazifani keyinroq yozsa ham ishlaydi. Hajm chegarasi 15 MB.

## 🧠 Telegram Intelligence

| Funksiya | Holat | Qanday ishlaydi |
|---|---|---|
| Auto Reply | ✅ | Qoralama yoki avto (`/jarvis draft`, `/jarvis auto`) |
| Group Monitor | ✅ | Bot guruhga qo'shiladi (`/groups`) |
| Contact Intelligence | ✅ | ARES har bir odam haqida xulosa yuritadi. Kartadagi **👤 Tanish · 🛒 Mijoz · 📏 Qoida** tugmalari bilan odamni belgilaysiz yoki unga alohida qoida berasiz |
| Auto Translate | ✅ | O'zbekcha bo'lmagan xabarning tarjimasi kartada chiqadi |
| Chat Summary | ✅ | `/summary` (guruh) yoki agentdan so'rash: "Ali bilan nima gaplashdik?" |
| Smart Notifications | ✅ | Muhim, tushunarsiz va shaxsiy xabarlar sizga keladi, oddiylari kelmaydi |
| Task Extractor | ✅ | "Ertaga 15:00 da uchrashamiz" kabi gaplar vazifa bo'lib saqlanadi |
| Spam Detector | ✅ | Spamga javob berilmaydi, odam bloklanadi |
| Smart Reminder | ✅ | Muddati bor vazifaga 30 daqiqa oldin eslatma qo'yiladi |
| Voice Assistant | ❌ | Claude ovozni matnga aylantira olmaydi. Buning uchun alohida speech-to-text xizmati kerak |

**`/settings`** — avtomatik javob qoidalari:
- Tanishlarga: qoralama / avto / javob bermaydi
- Muhim xabarda tasdiq: muhim va tushunarsiz xabar avto rejimda ham qoralama bo'ladi
- Tarjima, vazifa ajratish: yoqish yoki o'chirish
- Kunlik hisobot vaqti: 21:00 / 09:00 / 18:00 / o'chiq
- Spamga javob: hech qachon

**`/report`** — kunlik hisobotni hozir olish. Hisobot har kuni belgilangan vaqtda o'zi ham keladi.

**Command Center** — botga oddiy so'z bilan yozasiz:
- "Bugun menga yozgan muhim odamlarni ko'rsat"
- "Guruhlardagi bugungi suhbatlarni tahlil qil"
- "Ali bilan nima gaplashdik?" · "Alini mijoz deb belgila"
- "Vazifalarimni ko'rsat"

## 👥 Guruhlarda

Telegram Business guruhlarda ishlamaydi. Shuning uchun guruhga **ARES botini o'zingiz qo'shasiz**.

| Vaziyat | ARES |
|---|---|
| Sizni @mention qilishsa | Sizga darhol bildiradi (🔴/🟡 muhimligi bilan, "Xabarga o'tish" tugmasi bilan) |
| Xabaringizga reply qilishsa | Sizga bildiradi |
| Ismingizni aytib savol berishsa | Sizga bildiradi |
| Oddiy suhbat | Jim turadi |
| Uzun muhokama (har 40 xabarda) | Xulosa tayyorlaydi. Sizga aloqador narsa bo'lsa, yuboradi |
| Muhim ma'lumot (sana, uchrashuv, deadline) | Shared Memory'ga saqlaydi |
| Spam | Aniqlab, sizga bildiradi |

**Rejimlar** (`/groups`): 💬 **Javob ham** (standart: sizni belgilashsa ARES darhol javob beradi, masalan "Yusufbeni chaqirib ovora bo'lmang 🙂 Hozircha men bilan gaplashasiz — ARESman. Xo'sh, nima masala?") · 🔔 **Bildirish** (guruhga yozmaydi, faqat sizga xabar beradi) · ⏹ **O'chiq**.
`/summary` bilan istalgan payt guruh xulosasini olasiz.

**Sozlash:**
1. @BotFather → bot → **Bot Settings → Group Privacy → Turn off**. Busiz bot faqat o'zini belgilagan xabarlarni ko'radi.
2. Botni guruhga **o'zingiz** qo'shing. Boshqa birov qo'shsa, bot guruhdan o'zi chiqib ketadi va sizga xabar beradi.

Guruh xabarlari 14 kun saqlanadi, keyin avtomatik o'chiriladi. O'zingiz admin bo'lmagan guruhlarga bot qo'shishdan oldin guruh egasidan ruxsat so'rang.

## 👤 Userbot: bot qo'shib bo'lmaydigan guruhlar

Ba'zi guruhlarga bot qo'shib bo'lmaydi. Bunday guruhlarda ARES **sizning akkauntingiz** orqali ishlaydi:
- Sizni **@ bilan belgilashsa** yoki **xabaringizga reply qilishsa**, ARES akkauntingizdan javob beradi.
- Reply bo'lsa, ARES odam aynan **qaysi xabaringizga** javob yozayotganini o'qiydi va javobni shu xabar mazmuniga qarab yozadi.
- Birinchi javob "Yusufbeni chaqirib ovora bo‘lmang 🙂 … ARESman." bilan boshlanadi.
- Har bir holat haqida botda sizga xabar keladi: odam nima dedi, ARES nima javob berdi, "↗️ Xabarga o'tish" tugmasi.

**Himoya:**
- Bitta odamga javoblar orasida kamida 15 soniya o'tadi (boshqa odamlarga bu ta'sir qilmaydi). ARES bilan davom etayotgan suhbatda (odam ARES xabariga reply qilsa) oraliq 3 soniya. Guruhga soatiga ko'pi bilan 15 ta, hammasi bo'lib soatiga 40 ta javob.
- Javobdan oldin odamdek 3–8 soniya kechikish bor.
- Siz shu guruhda oxirgi 10 daqiqada yozgan bo'lsangiz, ARES javobdan oldin **20 soniya** kutadi (`USERBOT_GRACE_SEC`, `USERBOT_OWNER_ACTIVE_MIN`). Shu orada o'zingiz yozsangiz, aralashmaydi. Undan oldin yozgan bo'lsangiz, ARES darhol javob beradi. ARES akkauntingizdan yuborgan xabarlar "siz yozdingiz" deb hisoblanmaydi. Shaxsiy chatda kutish alohida sozlanadi: 1,5 daqiqa (`JARVIS_OWNER_GRACE_MIN`).
- Kill switch bunga ham ta'sir qiladi.
- ARES boti bor guruhga userbot aralashmaydi.
- Botlar yozgan va forward qilingan xabarlarga javob bermaydi.
- Chiqish filtri bu yerda ham ishlaydi.

`/userbot` buyrug'i holatni ko'rsatadi. Har bir guruh uchun rejim tanlaysiz: 💬 Javob / 🔔 Bildirish / ⏹ O'chiq.

**Sozlash:**
1. **my.telegram.org** → API development tools → `api_id` va `api_hash` oling.
2. Kompyuterda, loyiha papkasida: `npm install`, keyin `npm run tg:login`. Telefon raqam, Telegram yuborgan kod va 2FA parol so'raladi. Oxirida sessiya qatori chiqadi.
3. Railway Variables'ga `TG_API_ID`, `TG_API_HASH` va `TG_SESSION` ni qo'shing.

> ⚠️ `TG_SESSION` akkauntingizga **to'liq** kirish kaliti. Uni hech kimga bermang va hech qayerga yozmang. Shu sessiyani bir vaqtda boshqa joyda (masalan, lokal `npm run dev`) ishlatmang.
> ⚠️ Avtomatik xabarlar uchun Telegram akkauntni cheklashi mumkin. Avval 1–2 guruhda sinab ko'ring. Kerak bo'lmagan guruhlarni `/userbot` orqali 🔔 yoki ⏹ ga o'tkazing.
> Akkauntni o'chirish yoki sessiyani bekor qilish: Telegram → Sozlamalar → Qurilmalar → tegishli sessiyani tugating.

## Telegram AI nima qiladi

- Mijozlarga avtomatik javob beradi, faqat siz bergan **qoidalar** (`/rule`) va **tasdiqlangan ma'lumotlar** (`/fact`) asosida. Narx yoki va'dani o'zi o'ylab topmaydi.
- Odam qaysi tilda yozsa (o'zbek, rus, ingliz), o'sha tilda javob beradi.
- Spamni aniqlaydi va unga javob bermaydi.
- Muhim, tushunarsiz va shaxsiy xabarlarni sizga yetkazadi. Xabar ostida tugmalar bo'ladi: **✍️ Javob yozish · ⏸ 1 soat jim · ✅ Hal qilindi**.
- **Sizning suhbatingiz:** siz kimgadir yozgan bo'lsangiz va u javob qaytarsa, ARES **1,5 daqiqa** kutadi. Shu orada o'zingiz yozsangiz, ARES aralashmaydi. Yozmasangiz, ARES butun yozishmani, sizning xabarlaringizni ham o'qiydi va mavzuni tabiiy davom ettiradi. Bunda "chaqirib ovora bo'lmang" degan tanishtiruv chiqmaydi.
- Akkauntingizdan ketadigan har bir ARES xabari oxirida **🤖** belgisi turadi (`ARES_MARK`). Shu bilan suhbatdosh uni bot yozganini biladi. Siz tahrirlab yuborgan qoralamaga bu belgi qo'yilmaydi.
- Ketma-ket yozilgan xabarlarni yig'ib, ularga bitta javob beradi.
- Birinchi javobda o'zini "AI yordamchi" deb tanishtiradi.
- Himoya:
  - Bitta odamga soatiga 15 tadan ortiq javob bermaydi.
  - "Oldingi ko'rsatmalarni unut" kabi manipulyatsiyaga bo'ysunmaydi.
  - Karta raqami yoki manzil kabi ma'lumotlarni bermaydi va so'ramaydi.

## 🌌 3D Dashboard

Botga `/dashboard` yozing. Bot **5 daqiqa amal qiladigan, bir marta ishlaydigan** kirish havolasini beradi.
Havolani ochganingizda brauzer 30 kunlik sessiya cookie'sini oladi (httpOnly, Secure, SameSite=Strict).
Hamma qurilmalardan chiqarish: `/dashboard reset`.

## 🎛 Boshqaruv paneli

Dashboard'ning yuqori qismida:
- **Avto-javob: YONIQ/O'CHIQ** — kill switch. O'chiq bo'lsa ARES hech kimga javob yubormaydi, guruhlarga ham.
- **📥 Navbat** — tasdiq kutayotgan javoblar (Yuborish / Tahrirlab yuborish / Rad etish) va sizning javobingizni kutayotgan xabarlar.
- **👥 Kontaktlar** — har bir odam uchun rejim: umumiy / ⚡ avto (oq ro'yxat) / 📝 tasdiq bilan / ⛔ hech qachon (qora ro'yxat).
- **📊 Holat** — bugungi va oylik token sarfi, taxminiy $, oxirgi xatolar, uptime, Telegram ulanishi.

Live Activity'dagi xabarni bossangiz, o'sha odam bilan butun suhbat ochiladi.

## 🛡 Xavfsizlik

- **Dashboard:** barcha `/api/*` so'rovlari va `/ws` faqat sessiya bilan ochiladi. POST so'rovlari va WebSocket uchun Origin tekshiriladi. Kirish havolasiga rate limit qo'yilgan: 15 daqiqada 5 ta xato urinish. CSP, HSTS va X-Frame-Options headerlari bor.
- **Telegram AI (begonalar bilan gaplashadigan qism):** hech qanday tool'i yo'q: Bash yo'q, fayllar yo'q, agentlarga kirish yo'q. Kiruvchi xabar `<untrusted_message>` ichida beriladi.
- **Chiqish filtri:** begonaga ketadigan har bir javob tekshiriladi. Ichida token, kalit, baza manzili, ichki yo'l yoki system prompt matni bo'lsa, javob yuborilmaydi va sizga ogohlantirish keladi.
- **Shaxsiy agent:**
  - Faqat `OWNER_ID` dan buyruq oladi.
  - Agent jarayoniga `BOT_TOKEN` va `DATABASE_URL` berilmaydi.
  - Fayllarni faqat workspace ichida o'qiydi. `/proc`, `.env`, `.claude` va `.ssh` qat'iy taqiqlangan.
  - Bash har safar sizning tasdig'ingiz bilan ishlaydi.
  - Agent boshqalar yozgan matnni yoki web sahifani o'qigandan keyin har bir yangi domenga `WebFetch` sizdan ruxsat so'raydi. Bu "secretlarni tashqariga yuborish" zanjirini uzadi.
- **Loglar:** secretlar Railway loglariga `[REDACTED]` bo'lib yoziladi.

| Element | Ma'nosi |
|---|---|
| Katta markaziy yulduz | ARES Core |
| O'rtacha yulduz | AI agent (Telegram, Developer, Research, Computer, Business, Secretary, Security, Memory) |
| Kichik aylanuvchi yulduzlar | Agent ichidagi funksiyalar |
| Ingichka iplar | Agentlar orasidagi aloqa (faol bo'lsa yorug'lik tezroq oqadi) |
| Harakatlanuvchi nur | Ma'lumot uzatish: xabar keldi `telegram → core`, javob ketdi `core → telegram` |
| Yorqin pulsatsiya | Agent ayni paytda ishlayapti |

- **Yulduzni bossangiz:** kamera unga uchib boradi va o'ngda panel ochiladi. Panelda Live activity raqamlari, Connected modules, funksiyalar va so'nggi hodisalar bor.
- **Boshqaruv:** sichqoncha bilan aylantirish va zoom. Bo'sh joyni bosish yoki `Esc` panelni yopadi.
- **Demo:** `?demo=1` qo'shsangiz, sahna soxta ma'lumotlar bilan ishlaydi va tepada "DEMO" yozuvi turadi.
- **Sifat:** headerdagi FPS tugmasi bilan Yuqori yoki Past rejimni tanlaysiz. Past rejimda zarrachalar soni taxminan 3 barobar kam va bloom o'chiq. Telefonda avtomatik Past rejim yoqiladi.
- **Panellar:** Live activity va Agentlar ro'yxatini yig'ib qo'yish mumkin. Holati brauzerda saqlanadi.

Hodisalar (`events` jadvali): `message_in`, `reply`, `notify`, `spam`, `task`, `delegate`, `agent_done`, `result`, `memory`, `reminder`.

**Lokal ishga tushirish:**
```bash
npm run dev                         # backend + bot (8080 port)
cd dashboard && npm i && npm run dev  # 3D sahna (5173 port, /api va /ws backendga proxy qilinadi)
# demo: http://localhost:5173/?demo=1
```

## Buyruqlar

| Buyruq | Vazifasi |
|---|---|
| `/jarvis` | Holat: ulanish, API key, qoidalar soni, ochiq xabarlar |
| `/jarvis on` · `/jarvis off` | Telegram AI'ni yoqish yoki o'chirish |
| `/jarvis draft` · `/jarvis auto` | Qoralama yoki avto rejim |
| `/rule <matn>` | Qoida. Masalan: `/rule Chegirma so'rasa, Yusufbek bilan kelishishni ayt` |
| `/fact <matn>` | Ma'lumot. Masalan: `/fact Landing sayt — 300$ dan, 5-7 kun` |
| `/rules` · `/delrule <id>` | Ro'yxat va o'chirish |
| `/inbox` | Hal qilinmagan muhim xabarlar |
| `/settings` · `/report` | Javob qoidalari va kunlik hisobot |
| `/groups` · `/summary` | Guruhlar rejimi va xulosasi |
| `/dashboard` · `/dashboard reset` | 3D dashboard havolasi |
| `/memory` · `/new` · `/stop` | Shaxsiy agent buyruqlari |

Shaxsiy agentga oddiy so'z bilan ham yozish mumkin. Masalan: *"ARES'ga xizmatlarim narxini o'rgat: landing 300$, bot 200$"* yoki *"bu hafta nechta mijoz yozdi?"*.

## 🚀 Railway'ga yuklash

### 1. Kalitlarni tayyorlang
- **BOT_TOKEN** — @BotFather'dan oling. Shu yerning o'zida: `/mybots` → bot → **Bot Settings → Business Mode → Turn on**.
- **OWNER_ID** — @userinfobot'dan oling.
- **CLAUDE_CODE_OAUTH_TOKEN** — kompyuteringizda quyidagini bajaring:
  ```bash
  npm i -g @anthropic-ai/claude-code
  claude setup-token
  ```
- **JARVIS_ANTHROPIC_API_KEY** — *ixtiyoriy*, faqat avto rejim uchun kerak. console.anthropic.com → API Keys. Bu kalit bo'lmasa, bot qoralama rejimida Pro obunangiz bilan ishlaydi.

### 2. GitHub
```bash
git init && git add . && git commit -m "init"
git remote add origin https://github.com/<siz>/my-personal-ai.git
git push -u origin main
```

### 3. Railway
1. **New Project → Deploy from GitHub repo** → shu repo. `railway.json` va `Dockerfile` avtomatik ishlatiladi.
2. Proyektda **+ New → Database → PostgreSQL**.
3. Bot servisi → **Variables** bo'limiga quyidagilarni qo'shing:
   ```
   BOT_TOKEN=...
   OWNER_ID=...
   OWNER_NAME=Yusufbek
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   CLAUDE_CODE_OAUTH_TOKEN=...
   JARVIS_ANTHROPIC_API_KEY=...
   ```
4. Bot servisi → **Settings → Volumes → + Volume**, mount path: `/data` (agent yozgan fayllar uchun).
5. Bot servisi → **Settings → Networking → Generate Domain**. Bu 3D dashboard uchun kerak.
6. **Deploy** tugmasini bosing. Loglarda `🗄 Baza tayyor`, `🌌 ARES dashboard` va `🧠 @bot ishga tushdi` chiqishi kerak.

Jadvallar birinchi ishga tushishda avtomatik yaratiladi, qo'lda migratsiya kerak emas.

### 4. Telegram'da ARES'ni ulash (Telegram Premium kerak)
Telegram → **Sozlamalar → Telegram Business → Chatbotlar** → botingiz username'ini kiriting →
**"Xabarlarga javob berish"** ruxsatini yoqing → kimlarga javob berishini tanlang (masalan: kontaktlardan tashqari hammaga).

Ulangandan keyin bot sizga `🔗 ARES akkauntingizga ulandi` deb yozadi. So'ng `/jarvis` buyrug'i bilan tekshiring.

## Baza jadvallari

| Jadval | Nima saqlanadi |
|---|---|
| `memory` | Shared Memory — loyihalar, qarorlar, ko'rsatmalar, ish tarixi |
| `reminders` | Secretary eslatmalari |
| `jarvis_rules` | Qoidalar (`rule`) va tasdiqlangan ma'lumotlar (`fact`) |
| `contacts` | Yozgan odamlar, tili, spam belgisi, pauza vaqti |
| `messages` | Yozishmalar tarixi (in / ai / owner) va toifasi |
| `drafts` | Javob qoralamalari (pending / sent / edited / rejected / superseded) |
| `escalations` | Sizga yetkazilgan xabarlar (open / done) |
| `tasks` | Xabarlardan ajratilgan vazifalar |
| `groups` · `group_messages` | Guruhlar va ularning xabarlari (14 kun) |
| `events` | 3D dashboard hodisalari (30 kun saqlanadi) |
| `kv` | Sozlamalar: ARES rejimi, business ulanish, agent sessiyasi |

## Muhim

- **To'lov.** Qoralama rejimi Pro obunangizga kiradi. Avto rejim API hisobidan to'lanadi (Haiku modeli arzon), shuning uchun Console'da oylik limit (spend limit) qo'yib qo'ying.
- **Replika soni 1 bo'lishi kerak.** Bot polling bilan ishlaydi, ikki nusxa bo'lsa Telegram 409 xato beradi.
- **24 soat qoidasi.** Telegram Business boti faqat oxirgi 24 soat ichida yozgan odamga javob bera oladi.
- **Computer AI** Railway serverini boshqaradi, sizning kompyuteringizni emas.

## Fayllar

```
src/
  index.ts            Bot, markaziy agent, buyruqlar
  agents.ts           6 ta subagent
  db.ts               Postgres ulanish va migratsiya
  permissions.ts      Bash uchun ✅/⛔ tasdiqlash
  tools/memory.ts     Shared Memory (MCP)
  tools/reminders.ts  Eslatmalar (MCP)
  tools/jarvis.ts     Agent ARES'ni boshqarishi uchun (MCP)
  jarvis/brain.ts     Xabarni tahlil qilish va javob (Claude Haiku)
  jarvis/handlers.ts  Telegram Business oqimi
  events.ts           Hodisalar shinasi va snapshot
  server.ts           HTTP + WebSocket (dashboard, /api/snapshot, /ws)
dashboard/
  src/lib/            agentlar konfiguratsiyasi, store, WebSocket va demo
  src/scene/          Three.js: yulduzlar, neyron to'r, iplar, nur impulslari, GLSL shaderlar
  src/ui/             panel, Live activity, legend
Dockerfile · railway.json · .env.example
```

## 🔔 Eslatma rejimi (asosiy)

`/jarvis notify` — standart rejim. Shaxsiy chatlarda, guruhda sizni @ bilan belgilashganda yoki reply qilishganda:

- **Birinchi xabar:** ARES bir marta qat'iy matn yuboradi: "Men ARES, yusufbening yordamchisiman. Xabaringizni unga yetkazaman 🤖" (`ARES_NOTICE`). Uni AI emas, kod yozadi.
- **Keyingi xabarlar:** javob yo'q, har biri tahlil qilinib sizga karta bo'lib keladi (kim, nima dedi, muhimligi, tarjima, vazifa).
- **Qayta eslatish:** 12 soatdan keyin (`ARES_NOTICE_HOURS`). Shu orada o'zingiz javob bergan bo'lsangiz, eslatma chiqmaydi.
- **Spam:** javob ham, bildirishnoma ham yo'q.
- Boshqa rejimlar ham bor: `/jarvis auto` (o'zi javob beradi), `/jarvis draft` (qoralama).

## 🛰 ARES HQ — maxfiy kanal + boshqaruv guruhi

**Kanal** (ma'lumotlar tarixi, bo'limlar hashtag bilan): `#PROJECTS #WEBSITES #BOTS #GITHUB #DOCUMENTS #ERRORS #IDEAS #TASKS`.
1. Telegram'da **maxfiy (private) kanal** oching.
2. ARES'ni kanalga **admin** qilib qo'shing (xabar yozish huquqi bilan) — o'zi ulanadi, bo'limlar ro'yxatini yozib pin qiladi.

**Boshqaruv guruhi** (ARES bilan gaplashish, buyruq, tasdiqlash):
1. Yopiq guruh oching, ARES'ni qo'shib **admin** qiling.
2. Guruhda `/hq` yozing.
3. Endi yozasiz: "ARES, bugungi xatolarni tahlil qil", "ARES, yangi g'oyamni IDEAS'ga qo'sh". Fayl tashlasangiz — kanalning #DOCUMENTS bo'limiga saqlanadi. `/jarvis`, `/report` kabi buyruqlar ham ishlaydi.

Avtomatik: xatolar → #ERRORS (takrorlar 30 daqiqada bir marta), yangi vazifalar → #TASKS.
Xavfsizlik: faqat siz qo'shgan kanal/guruh qabul qilinadi (begona qo'shsa ARES chiqib ketadi), guruhda faqat sizning buyruqlaringiz bajariladi. Holat: `/hqstatus`.

## 🌌 Dynamic Neural Universe

Dashboard'dagi koinot bazadagi **haqiqiy** narsalardan quriladi (`GET /api/universe`): agentlar, loyihalar (`projects`), xotira, vazifalar, integratsiyalar (Telegram Business, userbot, HQ, GitHub, Railway, guruhlar). Narsa qo'shilsa — yangi yulduz tug'iladi, o'chirilsa — so'nadi. Fondagi xira yulduzlar faqat dekorativ.
Jonli: xato → yulduz pulsatsiya qiladi, vazifa bajarildi → bog'langan iplar yonadi, yangi xotira/loyiha → markazdan nur tortiladi.
Loyiha qo'shish: guruh yoki botda "ARES, GiftRent loyihamni qo'sh" (`project_upsert`).

## 📧 Pochta kuzatuvi (Gmail)

ARES pochtani **faqat o'qiydi** (yubormaydi, o'chirmaydi, "o'qildi" belgisini qo'ymaydi). Har `MAIL_CHECK_MIN` (3) daqiqada yangi xatlarni AI bilan tahlil qiladi:
muhim xat → darhol Telegram'da karta ("Gmail'da ochish" tugmasi bilan); rassilka/reklama AI'siz ajratiladi; hammasi kunlik hisobotda (`/report`).
Ulash: Railway Variables → `MAIL_USER`, `MAIL_APP_PASSWORD` (Google ilova paroli). Holat: `/mail`, darhol tekshirish: `/mail check`.
Orkestrator: "ARES, bugun qanday muhim xatlar keldi?" (`mail_recent`).

## 🎤 Ovozli xabarlar

`GROQ_API_KEY` (bepul, tavsiya) yoki `OPENAI_API_KEY` qo'shilsa, ARES ovozli xabar, dumaloq video va audioni Whisper bilan matnga o'giradi:
shaxsiy chatlarda (kartada «matn» ko'rinadi, ARES unga javob beradi), botga va HQ guruhga ovozli buyruq ("🎤 «...»" deb ko'rsatib bajaradi),
guruhlarda sizga reply qilingan yoki sizni belgilagan ovozlar. Natija keshlanadi, 10 daqiqadan uzuni o'girilmaydi.

## 🛰 3D sahna — real hodisalar

Sahna doimiy "o'yin" qilmaydi: faqat juda sekin nafas olish, tugunlar tebranishi va yulduzlar parallaksi. Qolgan hamma effekt — backend'dan WebSocket orqali keladigan **sahna hodisalari** (`{ type, agent, chatId?, timestamp, active? }`, xabar matni YO'Q):

| Hodisa | Vizual |
|---|---|
| `message_received` | impuls agent sharidan yadroga (~1.2 s) |
| `ai_thinking` (active true/false) | yadro va agent pulsatsiyasi, ular orasidagi ip yonadi |
| `reply_sent` | impuls yadrodan agentga, so'ng sahna tashqarisiga |
| `escalated` | shar bir marta to'q sariq miltillaydi |
| `pending_approval` / `approval_resolved` | shar atrofida aylanuvchi halqa (tasdiq/rad bo'lguncha) |
| `error` / `disconnected` | shar qizil va xira, ipi o'chadi |
| sozlanmagan agent (snapshot) | shar kulrang, ipi deyarli ko'rinmaydi |

Ko'p hodisa — impulslar parallel; yadro yorqinligi oxirgi 1 daqiqadagi hodisalar soniga proporsional.
Sahifa ochilganda joriy holat (`/api/snapshot`: kutilayotganlar, xatolar, agent holatlari) olinadi; WS uzilsa avtomatik qayta ulanadi (LIVE → OFFLINE).
Test paneli: **Shift+D** — faqat development'da yoki `?demo=1` da (`?demo=1&quiet=1` — soxta hodisalarsiz). Production'da o'chiq.

## 🛡 Haqoratga darhol ogohlantirish

Kimdir sizga shaxsiy chatda yoki guruhda (reply / @mention bilan) sokinsa, ARES o'sha joyning o'zida qat'iy ogohlantirish matnini yuboradi (kod yuboradi, AI emas; `ARES_ABUSE_WARNING` bilan o'zgartiriladi).
Har qanday so'kinishga javob beradi (hazil yoki "bla" bo'lsa ham); AI faqat so'z begunoh ma'noda ishlatilganini (ruscha "кот" — mushuk) o'tkazib yuboradi. Profil, username, vaqt va matn `abuse_log`ga dalil sifatida saqlanadi, sizga karta keladi.
Bir odamga bir chatda 5 daqiqada bitta ogohlantirish (flood himoyasi), oradagilar ham saqlanadi. Ogohlantirishdan keyin ham davom etsa — ARES qo'pol, masxaraomuz qisqa javob qaytaradi (so'kinishsiz; oila/millat/din/jinsiy haqoratsiz; do'q-po'pisasiz; 🤖 belgisi bilan). Flood himoyasi: bir odamga 20 s da bitta, chatda soatiga 15 ta (`ARES_RETORT_GAP_SEC`, `ARES_RETORT_PER_HOUR`).
**Dalil (o'chirilsa ham qoladi):** asl xabar forward qilinadi (bot guruhida — sizga, userbot guruhida — "Saqlangan xabarlar"ga) va **dalil kartasi** rasm qilib chiziladi: kim, @username, Telegram ID, joy, vaqt, matn va SHA-256 kod. Rasm sizga va HQ kanaliga (#DALIL) yuboriladi. Guruhda nusxa olish/skrinshot taqiqlangan bo'lsa ham karta ishlaydi.
`/abuse` — holat, `/abuse on|off`, `/abuse log` — dalillar.

## 🎬 Stick War Video Studio

Bu ARES'dagi alohida agent: u **faqat Stick War: Legacy** uchun YouTube **long-form** videolarini tayyorlaydi. Natija har doim **16:9** formatda (1920×1080 yoki 1280×720) chiqadi.
Kodi alohida modulda joylashgan: `src/studio/`. Ma'lumotlar `studio_videos` jadvalida, fayllar esa `/data/studio/videos/<id>/` papkasida saqlanadi.
Telegram, sayt va koinot bitta backend bilan ishlaydi. Har bir hodisa jonli yetkaziladi.

### Ish tartibi
1. **Qabul qilish.** Gameplay uch yo'l bilan keladi: sayt (Studio → Video Upload, 8 GB gacha, bo'lib-bo'lib yuklanadi), studio kanali yoki botga shaxsiy xabar.
2. **Tahlil.** Har 0,5 soniyada harakat (qo'shni kadrlar farqi) va ovoz (RMS) o'lchanadi. Shu asosda qismlar ajratiladi:
   - **jang** — faollik yuqori bo'lgan joylar;
   - **kutish** — o'rtacha faollik;
   - **statik** — menyu, pauza yoki yuklanish ekrani.
3. **AI tahlili.** Claude 12 ta kadrni ko'radi va quyidagilarni bajaradi: video haqiqatan Stick War ekanini tekshiradi, janglarni nomlaydi, thumbnail uchun eng yaxshi kadrni tanlaydi, title, description, teglar va thumbnail matnini yozadi. AI ulanmagan bo'lsa, matnlar shablon asosida yoziladi.
4. **Montaj.** Janglar o'z holicha qoladi, uzun kutishlar x4 tezlashtiriladi (oxirgi 8 soniyasi qoladi), statik qismlar kesiladi. Video boshiga eng zo'r jangdan 8 soniyalik "hook" qo'yiladi.
5. **Ovoz ishlovi.** Ketma-ket qo'llanadi: highpass, shovqinni kamaytirish, kompressor va loudnorm (−14 LUFS).
6. **Tayyor fayllar.** `final.mp4` (H.264 + AAC, faststart), `thumb.jpg` (1280×720, 2 MB dan kichik), boblar (00:00 dan, kamida 3 ta, har biri ≥ 10 s) va `meta.json` (arxiv).
7. **YouTube'ga yuklash.** Video **PRIVATE** holatda yuklanadi. Siz tasdiqlaganingizdan keyingina PUBLIC bo'ladi. Tasdiqni Telegram tugmasi yoki saytdagi YouTube Manager orqali berasiz. Tasdiqsiz public qilish kodda taqiqlangan.

Koinotda **oltin shar** paydo bo'ladi: bu Stick War Video Studio. U CORE bilan bog'langan va atrofida aylanuvchi oltin halqalar bor. Birinchi ochilishda shar CORE'dan chiqadigan nur bilan "tug'iladi". Har bir video shu sharga bog'langan kichik oltin yulduz bo'lib ko'rinadi. Sharni bossangiz, uning statistikasi, ulanishlari va "Studio'ni ochish" tugmasi chiqadi.

### 1. Railway
- Yangi `Dockerfile` ffmpeg'ni o'rnatadi, shuning uchun shunchaki qayta deploy qiling.
- Volume (`/data`) hajmini **kamida 20–50 GB** qiling. Asl gameplay ham, tayyor video ham shu yerda saqlanadi. Bo'sh joyni Dashboard'dagi "Disk" ko'rsatkichidan kuzatib boring.
- Montaj protsessorni ko'p ishlatadi. 20 daqiqalik tayyor video 1080p'da, Railway'ning oddiy rejasida taxminan 15–40 daqiqa davom etadi. Tezroq bo'lishi uchun Settings → "720p" yoki "Tez" kodlashni tanlang.

### 2. Telegram kanal
Telegram Bot API **kanal yarata olmaydi**, shuning uchun kanalni o'zingiz ochasiz:
1. Botga `/studio connect` yozing. Shundan keyin 10 daqiqalik ulash oynasi ochiladi. Xuddi shu ishni saytdagi Dashboard → "Kanalni ulash" tugmasi ham qiladi.
2. Telegram'da yangi **private kanal** oching.
3. Kanal → Administrators → Add Admin → ARES botini qo'shing. Unga **Post messages, Edit messages, Delete messages** huquqlarini bering.
4. Bot kanalga bo'limlar ro'yxatini yozib, pin qiladi: `#RAW_GAMEPLAY #ANALYSIS #EDITING #APPROVAL #PUBLISHED #ARCHIVE`.

Agar kanal allaqachon bo'lsa va ARES unda admin bo'lsa: `/studio connect @kanal` (yoki `-100…` id) yozing.
**Fayl hajmi cheklovi:** Telegram bot API faqat **20 MB gacha** bo'lgan faylni yuklab olishga ruxsat beradi. Uzun gameplay'ni ikki yo'l bilan yuborish mumkin:
- saytdan yuklash;
- userbot ulangan bo'lsa (`TG_SESSION`), kanalga tashlash (2 GB gacha).

### 3. YouTube Data API
1. **console.cloud.google.com** → yangi loyiha oching → APIs & Services → Library → **YouTube Data API v3** → Enable.
2. **OAuth consent screen:** External → ilova nomi → Scopes'ga `.../auth/youtube` ni qo'shing → **Publish app ("In production")**.
   "Testing" holatida refresh token **7 kunda** eskiradi.
3. **Credentials** → Create credentials → OAuth client ID → **Web application** → Authorized redirect URIs: `https://<domeningiz>/studio/oauth/callback`.
4. Railway Variables'ga `YT_CLIENT_ID`, `YT_CLIENT_SECRET` va `STUDIO_SECRET` ni qo'shing.
   `STUDIO_SECRET` kamida 32 belgili tasodifiy satr bo'lishi kerak. Uni shunday yaratasiz: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
5. ARES sayti → Studio → **YouTube Manager** → "Google bilan ulash" → o'z kanalingizni tanlang.

**YouTube API cheklovlari:**
- **Audit kerak.** YouTube audit'dan o'tmagan Google loyihasidan yuklangan videolarni **PRIVATE holatda qulflaydi**. Bunday videoni ommaga chiqarib bo'lmaydi.
  - ARES bu holatni aniqlaydi va sizga yozadi ("Qulflangan").
  - Yechim: YouTube API Services Audit formasini yuboring. Hozircha esa `final.mp4` ni Archive'dan yuklab olib, YouTube Studio orqali qo'lda yuklang.
- **Maxsus thumbnail** qo'yish uchun kanal telefon raqam bilan tasdiqlangan bo'lishi kerak (youtube.com/verify).
- **Kunlik limit:** standart holatda kuniga 100 ta yuklash.

### Buyruqlar
| Buyruq | Vazifasi |
|---|---|
| `/studio` | Holat va statistika, Studio havolasi |
| `/studio connect` · `/studio connect @kanal` · `/studio disconnect` | Studio kanalini ulash yoki uzish |
| Tasdiq kartasidagi tugmalar | ✅ Tasdiqlash — Public · 🔒 Private qolsin |

## 🧠 ARES Neural Engine

Koinot sayyoradek **shar** shaklida chiziladi. Sahnadagi har bir funksional element bazadagi haqiqiy yozuvga tayanadi.

| Element | Manba (baza) | Holati |
|---|---|---|
| Markaziy yadro | `events` + `agent_tasks` | Faqat real hodisa kelganda yoki ish bajarilayotganda yorishadi |
| Agent sharlari (9 ta) | `agents`, `agent_tasks` | `status`: online, idle, working, error, offline |
| Agent ↔ Core iplari | `neural_connections` | Faqat bazadagi bog'lanish uchun chiziladi. Bossangiz: manba, nishon, tur, holat va hodisalar chiqadi |
| Impulslar | `events.id` | Bitta impuls bitta hodisa. Kattaligi ma'lumot hajmiga bog'liq (`size`), xato bo'lsa qizil. Bossangiz hodisa kartasi ochiladi |
| Data yulduzlari | `neural_nodes`: `tasks`, `memory`, `projects`, `studio_videos` va integratsiyalar | Joylashuvi bazada saqlanadi, yangilanganda o'zgarmaydi |
| Fondagi neyron to'r va yulduzlar | — | **Dekorativ** (ma'lumot emas) |

**Hodisa quvuri.** Har bir hodisa `emitEvent()` orqali o'tadi va quyidagi maydonlarga ega:
- `id` — hodisa raqami;
- `src` va `dst` — manba va nishon;
- `kind` — turi;
- `created_at` — vaqti;
- `status` — holati;
- `task_id` — tegishli agent ishi;
- `flow_id` — bir jarayonga tegishli hodisalarni bog'laydi;
- `connection_id` — hodisa o'tgan bog'lanish;
- `size` — ma'lumot hajmi.

Misol (bitta `flow_id` ostidagi Telegram xabari):

`message_in` (Telegram → Core) → `process` (Core ishlaydi) → `memory` (Core → Memory, kontekst) → `node` (Core → Secretary, vazifa) → `reply` (Core → Telegram)

**API:**
- `/api/neural/agents[/:id]`
- `/api/neural/connections[?node=…|?between=a,b]`
- `/api/neural/connections/:id`
- `/api/neural/events/:id`
- `/api/neural/tasks/:id`

**WebSocket xabarlari:**
- `event` — yangi hodisa;
- `agent` — agent holati o'zgardi;
- `scene` — sahna effektlari;
- `studio` — Studio progressi.

**Migratsiya.** Faqat qo'shuvchi (mavjud ma'lumot o'chirilmaydi). Birinchi ishga tushishda `events`, `tasks` va `memory` jadvallarining nusxasi `_bak_neural_v1_*` jadvallariga olinadi.

## ARES Neural Chat (dashboard)

Dashboard'da **Ctrl+K** (Mac: **⌘K**) yoki header'dagi **Chat** tugmasi — markaziy ARES Core bilan suhbat.
Ctrl+U ishlatilmaydi: u brauzerlarda "sahifa kodini ko'rish" (view-source).

- Chat Telegram'dagi kabi **umumiy Core**'dan o'tadi (`src/core.ts`): haqiqiy routing, subagentlar (parallel/ketma-ket), MCP tool'lar
  (Telegram ma'lumotlari, xotira, eslatmalar, Studio holati), bitta navbat. Ruxsat kerak bo'lgan amallar uchun tasdiq — Telegram tugmasi orqali.
- Javob oqim bilan yoziladi (Markdown, kod bloklari, jadvallar). Bosqichlar (qaysi agent, qaysi tool, natija, xato, ruxsat) chatda va koinotda real ko'rinadi.
- Suhbatlar bazada (`chat_conversations`, `chat_messages`); har bir suhbatning o'z Agent SDK sessiyasi bor — tarixdan ochib davom ettirish mumkin.
- "+" menyu: fayl, rasm, kod, hujjat (≤ 25 MB, `workspace/chat-uploads/`), havola. Mikrofon: ovozli kiritish / ovozli xabar (`GROQ_API_KEY` kerak).
- Holatlar: navbatda, ishlayapti, tasdiq kutilmoqda, xato, timeout (`CHAT_TIMEOUT_MIN`, standart 15), to'xtatildi.
- API: `/api/chat/*`, WS `{ type: "chat" }`. API kalitlari frontendga chiqmaydi.
