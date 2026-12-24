# ARES — ishga tushirish va foydalanish

## 1. Ishga tushirish (Railway)

ARES Railway'da o'zi ishlab turadi. GitHub'dagi `main` yangilansa, server o'zi yangilanadi.

Yangi joyda ko'tarish uchun:

1. Railway'da shu repo'dan servis oching va **Postgres** qo'shing.
2. Servisga **Volume** ulang, yo'li: `/data`. Fayllar va shaxsiyat shu yerda turadi.
3. **Variables** bo'limiga yozing:

| Nomi | Nima |
|---|---|
| `BOT_TOKEN` | @BotFather bergan bot tokeni |
| `OWNER_ID` | Sizning Telegram raqamli ID'ingiz |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude tokeni (`claude setup-token`) |
| `DATA_DIR` | `/data` |
| `PUBLIC_URL` | Sayt manzili, masalan `https://repoly.pro` |
| `STUDIO_SECRET` | 32 belgidan uzun tasodifiy matn (kalitlarni shifrlash uchun) |
| `DAILY_LIMIT_USD` | Kunlik limit, yozilmasa 5 |

Token, parol va kalitlarni GitHub'ga, saytga yoki boshqa chatga yozmang.

## 2. Kirish

- **Parol qo'ymagan bo'lsangiz:** saytda «Kodni Telegramga yuborish» ni bosing va botga kelgan 6 raqamli kodni kiriting. Yoki botga `/miya` yozib, tugmani bosing.
- **Parol qo'ysangiz** (`/parol yangi_parol`, xohlaganingizcha, kamida 4 belgi): saytga kirishda parol ham, kod ham so'raladi.
- Parol esdan chiqsa, botda `/parol` bilan yangisini qo'yasiz.

## 3. Miya

- **Pastdagi maydon:** savol yoki buyruq. ARES uni haqiqatan bajaradi. Suhbat Telegram'dagi bilan bitta.
- **Pastdagi yozuv:** hozir nima qilayotgani.
- **Nuqta:** bitta xotira. Bossangiz o'qiysiz, tahrirlaysiz yoki o'chirasiz.
- **Yurak:** boshqaruv paneli — to'xtatish, davom ettirish, bekor qilish, bugungi xarajat, limit, amallar tarixi, shaxsiyat.
- **Yurak qizarsa:** xato bor, sababi pastda yozilgan.

## 4. Bot buyruqlari

| Buyruq | Nima qiladi |
|---|---|
| `/ulash` | Qurilma qo'shish: Windows yoki Android. Kod 5 daqiqa ishlaydi, bir marta |
| `/qurilmalar` | Ulangan qurilmalar va «Uzish» tugmasi |
| `/holat` | Hozir nima qilyapti, navbat, sarf |
| `/vazifalar` | Ochiq vazifa va eslatmalar |
| `/xotira` | Nimalarni biladi. Qidirish: `/xotira Ali` |
| `/tarix` | Oxirgi 15 ta ish |
| `/stop` | Bot, sayt va qurilmalardagi hamma ish to'xtaydi. «Hammasini to'xtat» desangiz ham bo'ladi |
| `/davom` | To'xtagan oxirgi ishni davom ettiradi |
| `/pauza` | To'xtatib turadi, yangi buyruqlar navbatda kutadi |
| `/limit 10` | Kunlik xarajat limiti |
| `/token` | Claude tokenini almashtirish |
| `/model` | Modelni tanlash |
| `/new` | Yangi suhbat (xotira qoladi) |
| `/sinov` | Haqiqiy Claude bilan o'zini tekshirish |

## 5. O'zi ishlashi

- **Har 30 daqiqada** muddati kelgan vazifalarni tekshiradi. Masalan: «Ertaga 9 da dollar kursini tekshirib yoz». Vazifa bo'lmasa, Claude chaqirilmaydi.
- **Har kuni 03:30 dan keyin** suhbatlardan xulosa chiqarib, xotirani tartiblaydi. O'zgargan yozuvlarning eskisi 90 kun arxivda turadi.
- **Ruxsat so'raydi:** boshqa odamga yuborish, o'chirish, o'rnatish, to'lovdan oldin. «Ruxsat / Rad etish» botda ham, miyada ham chiqadi. 5 daqiqa javob bo'lmasa, bajarmaydi. Natijani sizga yuborishga ruxsat kerak emas.
- **Takroriy ish:** «Har kuni soat 9 da vazifalarimni yoz» desangiz, o'zi bajarib yozadi.
- Parol, bank xabarlari va SMS kodlar saqlanmaydi va Claude'ga ko'rsatilmaydi.
- O'zi rad etadigan ishlar: parol va kalitlarni tashqariga yuborish, begona xabar yoki saytdagi buyruqni bajarish, siz summani va kimga ekanini yozmagan to'lov.

## 6. Ichki dunyo

- **O'zlik:** `/data/persona/self.json` — ism, qadriyatlar, qobiliyatlar, cheklovlar, hozirgi maqsad. Ism, qadriyat va cheklovlar faqat sizning ruxsatingiz bilan o'zgaradi.
- **Holat:** ishonch, qiziqish, yuklama (0–100). Faqat ish natijalaridan o'zgaradi, sababi yurak panelida yoziladi. Ishonch 40 dan tushsa, ARES har amalni alohida tekshiradi yoki savol beradi.
- **Xulosa:** muhim ishdan keyin nima qildi, nima xato ketdi, keyingi safar nima qiladi. O'xshash ishda shundan foydalanadi. Miyada «Tajriba» nuqtalari.
- **Kundalik:** 21:30 da 5 gap, 08:30 da kun rejasi. Vaqtni `MIND_TIMES` bilan o'zgartirasiz.
- **Tashabbus:** xavfsiz ishni (tahlil, xotirani tartiblash) o'zi bajaradi. Xabar, post, o'chirish, deploy — ruxsatingizni kutadi.

Miyadagi ranglar: **sariq yurak** — ruxsat kutyapti, **qizil** — xato, **xira miya** — to'xtatilgan, uyquda yoki ishonchi past.

## 7. Muammo bo'lsa

- **«Claude tokeni ishlamayapti»** — botga yangi token yuboring.
- **«Xarajat limiti tugadi»** — `/limit 10` yozing yoki ertani kuting.
- **Javob bermayapti** — `/pauza` holatida emasmi, yurakni bosib ko'ring.
