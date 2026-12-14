/**
 * Ochiq sahifalar: /privacy va /terms — Google OAuth (YouTube) consent screen va ilovani "In production" holatiga
 * o'tkazish uchun talab qilinadi. Kirish talab qilinmaydi, hech qanday shaxsiy ma'lumot ko'rsatilmaydi.
 */
import { page } from "./server.js";

const CONTACT = () => process.env.LEGAL_CONTACT ?? "Telegram: ARES bot egasi";
const UPDATED = "2026-12-14";

const shell = (title: string, body: string) =>
  `<!doctype html><html lang="uz"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — ARES</title>` +
  `<style>body{margin:0;background:#02030a;color:#dfe9f7;font:16px/1.65 system-ui,-apple-system,Segoe UI,sans-serif}` +
  `main{max-width:760px;margin:0 auto;padding:48px 22px 64px}h1{letter-spacing:.04em;font-size:28px;margin:0 0 6px}` +
  `h2{font-size:18px;margin:28px 0 8px;color:#9fd4ff}p,li{color:#c3d1e3}a{color:#7fd4ff}.muted{color:#7f93a8;font-size:14px}` +
  `ul{padding-left:22px}</style><main>${body}<p class="muted" style="margin-top:40px">Oxirgi yangilanish: ${UPDATED}</p></main></html>`;

const send = (res: any, html: string) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" });
  res.end(html);
};

export function registerLegalPages() {
  page("GET", "/privacy", async ({ res }) =>
    send(
      res,
      shell(
        "Maxfiylik siyosati",
        `<h1>Maxfiylik siyosati</h1><p class="muted">ARES — shaxsiy AI yordamchi tizimi (repoly.pro)</p>
<h2>1. Bu ilova kim uchun</h2>
<p>ARES bitta egasi tomonidan shaxsiy foydalanish uchun ishlatiladi. Dashboard'ga faqat egasi kira oladi (Telegram orqali keladigan bir martalik kod yoki havola bilan).</p>
<h2>2. Qanday ma'lumotlar ishlatiladi</h2>
<ul>
<li><b>Google / YouTube:</b> egasining YouTube kanaliga video yuklash, video holatini o'qish va egasi tasdiqlaganidan keyin video ko'rinishini o'zgartirish uchun YouTube Data API ishlatiladi. Videolar avval doim <b>maxfiy (private)</b> yuklanadi.</li>
<li><b>Telegram:</b> egasining bot va akkaunti orqali kelgan xabarlar, javob yozish va eslatmalar uchun.</li>
<li><b>AI xizmatlari:</b> topshiriqlarni bajarish uchun matnlar Anthropic (Claude) modellariga yuboriladi.</li>
</ul>
<h2>3. Saqlash va himoya</h2>
<p>Ma'lumotlar ilova serverida (Railway) va uning PostgreSQL bazasida saqlanadi. Google OAuth tokeni shifrlangan holda saqlanadi. Ma'lumotlar sotilmaydi, reklama uchun ishlatilmaydi va uchinchi shaxslarga berilmaydi — yuqorida aytilgan xizmatlar ishlashi uchun zarur bo'lgan holatlar bundan mustasno.</p>
<h2>4. Google foydalanuvchi ma'lumotlari</h2>
<p>ARES Google API'laridan olingan ma'lumotlardan <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a> talablariga, jumladan Limited Use talablariga muvofiq foydalanadi. Ilova YouTube API Services'dan foydalanadi — <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> va <a href="https://policies.google.com/privacy">Google Privacy Policy</a> ham amal qiladi.</p>
<h2>5. Ruxsatni bekor qilish va o'chirish</h2>
<p>Google kirish ruxsatini istalgan vaqtda <a href="https://myaccount.google.com/permissions">Google hisob sozlamalari</a> orqali bekor qilish mumkin. Ilovadagi ma'lumotlarni o'chirish uchun egasiga murojaat qiling: ${CONTACT()}.</p>`
      )
    )
  );
  page("GET", "/terms", async ({ res }) =>
    send(
      res,
      shell(
        "Foydalanish shartlari",
        `<h1>Foydalanish shartlari</h1><p class="muted">ARES — shaxsiy AI yordamchi tizimi (repoly.pro)</p>
<h2>1. Xizmat</h2>
<p>ARES — bitta egasining shaxsiy AI yordamchisi: Telegram xabarlari, eslatmalar, hujjatlar va YouTube uchun video tayyorlashda yordam beradi. Ommaviy xizmat emas; dashboard'ga faqat egasi kiradi.</p>
<h2>2. YouTube</h2>
<p>Video yuklash YouTube API Services orqali amalga oshiriladi va <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> ga bo'ysunadi. Videolar avval maxfiy yuklanadi; ommaga faqat egasi tasdiqlaganidan keyin chiqariladi.</p>
<h2>3. Mas'uliyat</h2>
<p>Xizmat "qanday bo'lsa, shundayligicha" taqdim etiladi. AI tomonidan tayyorlangan natijalar egasi tomonidan tekshirilishi kerak.</p>
<h2>4. Aloqa</h2>
<p>${CONTACT()}</p>`
      )
    )
  );
}
