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

## 3. Qurilma ulash

Botda `/ulash` yozing yoki saytda **Menyu → Qurilmalar → Qurilma qo'shish** ni bosing. Kod 5 daqiqa ishlaydi va faqat bir marta.

**Windows kompyuter**

1. Botdagi havoladan `ares-agent.exe` ni yuklab oching.
2. Windows ogohlantirsa: **Подробнее (More info) → Выполнить (Run anyway)**.
3. Kodni qo'ying.
4. Botda «Bu sizmisiz?» degan savol chiqadi. O'zingiz bo'lsangiz, **Ha, meniki** ni bosing.
5. Nom bering (Uy, Noutbuk, Ish). Keyin «Noutbukda Word och» deb aytasiz.
6. `/qurilmalar` → **papka va ilovalar**: ARES nimalarga tegishi mumkinligini tanlaysiz.

Eski agent o'zi yangilanadi, qayta ulash shart emas.

**Android telefon**

1. Saytdagi QR rasmni telefon kamerasi bilan o'qiting yoki botdagi havolani oching.
2. `ares.apk` ni o'rnating. «Noma'lum manba» desa, ruxsat bering.
3. **Ilovada ochish va ulash** ni bosing yoki kodni ilovaga qo'lda kiriting.
4. Botda **Ha, meniki** ni bosing.
5. Ilovaning «Ruxsatlar» bo'limida keraklisini yoqing:
   - **Maxsus imkoniyatlar**: ekranni o'qish, bosish, yozish.
   - **Bildirishnomalarga kirish**: kelgan xabarlarni aytib berish.
   - **Barcha fayllar**: fayl topish va yuborish.
6. «Maxsus imkoniyatlar» yoqilmasa: telefon sozlamalari → Ilovalar → ARES → uch nuqta → **Cheklangan sozlamalarga ruxsat berish**.

**«Salom Ares» bilan yoqish (Android)**

1. Hech narsa o'rgatish shart emas: «Salom Ares», «Hey Ares» yoki «Privet Ares» deb kim aytsa ham yonadi. Faqat o'zingizga yonsin desangiz: **Sozlamalar → Faqat mening ovozimga** (2 daqiqa o'rgatasiz).
2. **Ruxsatlar → Asosiy yordamchi** da ARES'ni tanlang. Shunda ekran o'chiq bo'lsa ham, telefon qayta yonsa ham tinglaydi.
3. Xiaomi bo'lsa: **Boshqa ruxsatlarni ochish** → «Qulf ekranida ko'rsatish» va «Fonda ishlaganda qalqib chiquvchi oynalar» ni yoqing.
4. «Salom Ares» deng, signaldan keyin buyruq bering. Signalni kutsangiz, aniqroq eshitadi.

- Botda `/uygotish`: qaysi iboralarga yonishi, sezgirligi, qulfda tinglashi va gapiradigan ovozi.
- Telefon qulfda bo'lsa ham buyuravering: ilova ochish kerak bo'lsa, barmoq izi yoki PIN oynasi chiqadi, ochsangiz ish o'zi davom etadi.
- PIN'ni aytib ochish: «Salom Ares, telefonni och, PIN 1 2 3 4». Aytmasangiz, o'zi so'raydi. PIN saqlanmaydi, lekin ovozi matnga aylantirish xizmatiga boradi va yoningizdagilar eshitadi. 3 marta noto'g'ri bo'lsa, 10 daqiqa ovozda olmaydi. O'chirish: **Sozlamalar → PIN'ni aytib qulfni ochish**. Telefon qayta yongandan keyin birinchi marta qo'lda ochasiz.
- Musiqa: «musiqa qo'y», «Yulduz Usmonova qo'shig'ini qo'y», «keyingisi», «to'xtat», «ovozini ko'tar», «bu qaysi qo'shiq».
- O'chirish: ekranning istalgan joyiga teging yoki quvvat tugmasini bosing. Ovoz ham to'xtaydi. Ish tugasa, o'zi jim turadi.
- Yonmay qolsa, yumshoqroq qiling. O'zi yonib ketsa, qattiqroq. Nega yongani botda ko'rinadi: `/uygotish` → «Oxirgi yonishlar».
- O'zingiz buyurgan ish so'ralmaydi: xabar yuborish, o'chirish, o'rnatish darhol bajariladi. Faqat to'lov va siz aytmagan narsada barmoq izi so'raydi.
- Naushnikda musiqa paytida telefon o'z mikrofoni bilan eshitadi. Telefon cho'ntakda bo'lsa, naushnik tugmasini bosib turing: unda naushnikning o'z mikrofoni ishlaydi.
- **Sozlamalar → Sinov**: necha marta to'g'ri va yolg'on yonganini, batareya sarfini o'lchaydi.

**Mac va iPhone:** hali tayyor emas.

**Uzish:** `/qurilmalar` → «Uzish» yoki saytda qurilma shaklini bosib «Uzish».

## 4. Buyruq misollari

Botga ham, saytga ham bir xil yozasiz. Ovozli xabar ham bo'ladi.

| Yozasiz | Nima bo'ladi |
|---|---|
| «Kompyuterda Chrome och» | Ilova ochiladi |
| «Hisobot faylini top va menga yubor» | Fayl botga keladi |
| «Ekranni ko'rsat» | Skrinshot botga keladi |
| «Telefonimga nima xabar keldi, qisqa ayt» | Bildirishnomalardan xulosa |
| Rasm yuborib: «Shuni kompyuterga saqla» | Rasm kompyuterga tushadi |
| «Har kuni 9 da vazifalarimni yoz» | Har kuni o'zi yozadi |
| «Eslab qol: mashina raqamim …» | Xotiraga yozadi |
| «… ni unut» | Xotiradan o'chiradi |
| «Hammasini to'xtat» yoki `/stop` | Hamma joyda to'xtaydi |

- Bir nechta qurilma bo'lsa, nomini ayting. Aytmasangiz, ARES bitta savol beradi.
- Qurilma o'chiq bo'lsa, ish 3 kun navbatda turadi. Qurilma yonganda «Hozir bajaraymi?» deb so'raydi.
- Bajarolmasa, sababini yozadi.

## 5. Miya

- **Pastdagi maydon:** savol yoki buyruq. ARES uni haqiqatan bajaradi. Suhbat Telegram'dagi bilan bitta.
- **Pastdagi yozuv:** hozir nima qilayotgani.
- **Nuqta:** bitta xotira. Bossangiz o'qiysiz, tahrirlaysiz yoki o'chirasiz.
- **Yurak:** boshqaruv paneli — to'xtatish, davom ettirish, bekor qilish, bugungi xarajat, limit, amallar tarixi, shaxsiyat.
- **Yurak qizarsa:** xato bor, sababi pastda yozilgan.
- **Qurilma shakllari:** qog'oz samolyot — bot, qolganlari — kompyuter va telefonlaringiz. Yorug'lik iplar bo'ylab faqat haqiqiy buyruq ketganda yuradi. Xirasi — o'chiq. Bossangiz: holati, oxirgi amallar, «To'xtatish», «Uzish».

## 6. Bot buyruqlari

| Buyruq | Nima qiladi |
|---|---|
| `/ulash` | Qurilma qo'shish: Windows yoki Android. Kod 5 daqiqa ishlaydi, bir marta |
| `/qurilmalar` | Ulangan qurilmalar va «Uzish» tugmasi |
| `/uygotish` | «Salom Ares» sozlamalari |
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

## 7. O'zi ishlashi

- **Har 30 daqiqada** muddati kelgan vazifalarni tekshiradi. Masalan: «Ertaga 9 da dollar kursini tekshirib yoz». Vazifa bo'lmasa, Claude chaqirilmaydi.
- **Har kuni 03:30 dan keyin** suhbatlardan xulosa chiqarib, xotirani tartiblaydi. O'zgargan yozuvlarning eskisi 90 kun arxivda turadi.
- **Ruxsat so'raydi:** to'lovdan oldin va siz aytmagan yuborish, o'chirish, o'rnatishda. O'zingiz buyurganini so'ramaydi. Har doim so'rasin desangiz: `/avto off`. «Ruxsat / Rad etish» botda ham, miyada ham chiqadi. 5 daqiqa javob bo'lmasa, bajarmaydi. Natijani sizga yuborishga ruxsat kerak emas.
- **Takroriy ish:** «Har kuni soat 9 da vazifalarimni yoz» desangiz, o'zi bajarib yozadi.
- Parol, bank xabarlari va SMS kodlar saqlanmaydi va Claude'ga ko'rsatilmaydi. Telefonda ular serverga ham chiqmaydi: bank ilovasi ochiq bo'lsa, ARES o'qimaydi, bosmaydi va skrinshot olmaydi.
- O'zi rad etadigan ishlar: parol va kalitlarni tashqariga yuborish, begona xabar yoki saytdagi buyruqni bajarish, siz summani va kimga ekanini yozmagan to'lov.

## 8. Ichki dunyo

- **O'zlik:** `/data/persona/self.json` — ism, qadriyatlar, qobiliyatlar, cheklovlar, hozirgi maqsad. Ism, qadriyat va cheklovlar faqat sizning ruxsatingiz bilan o'zgaradi.
- **Holat:** ishonch, qiziqish, yuklama (0–100). Faqat ish natijalaridan o'zgaradi, sababi yurak panelida yoziladi. Ishonch 40 dan tushsa, ARES har amalni alohida tekshiradi yoki savol beradi.
- **Xulosa:** muhim ishdan keyin nima qildi, nima xato ketdi, keyingi safar nima qiladi. O'xshash ishda shundan foydalanadi. Miyada «Tajriba» nuqtalari.
- **Kundalik:** 21:30 da 5 gap, 08:30 da kun rejasi. Vaqtni `MIND_TIMES` bilan o'zgartirasiz.
- **Tashabbus:** xavfsiz ishni (tahlil, xotirani tartiblash) o'zi bajaradi. Xabar, post, o'chirish, deploy — ruxsatingizni kutadi.

**Yangi sahnalar (sinovda):** saytda **Menyu → Yangi ko'rinish** (qaytish: **Eski ko'rinish**). Galaktika — loyihalar: faoli markazga yaqin va yorqin, tashlab qo'yilgani chetda. «Loyihalarimni ko'rsat» desangiz o'zi ochiladi. Vazifa yoki fayl nomida loyiha nomi bo'lsa, o'zi bog'lanadi; eskilarini «Tasdiqlang» dan ko'rasiz.

Miyadagi ranglar: **sariq yurak** — ruxsat kutyapti, **qizil** — xato, **xira miya** — to'xtatilgan, uyquda yoki ishonchi past.

## 9. Muammo bo'lsa

- **«Claude tokeni ishlamayapti»** — botga yangi token yuboring.
- **«Xarajat limiti tugadi»** — `/limit 10` yozing yoki ertani kuting.
- **Javob bermayapti** — `/pauza` holatida emasmi, yurakni bosib ko'ring.
- **Kompyuter «o'chiq» deb turibdi** — kompyuter yoniq va internetda ekanini tekshiring. Bo'lmasa `ares-agent.exe` ni qayta oching.
- **Telefon uzilib qolyapti** — ilovada «Fon rejimi» yoqilganini tekshiring va telefon sozlamalarida ARES uchun batareya cheklovini oling.
