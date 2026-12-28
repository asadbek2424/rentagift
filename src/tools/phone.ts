/**
 * Core uchun TELEFON tool'lari: egasining Android telefonidagi ARES ilovasi orqali.
 *  O'qish: holat, bildirishnomalar, ilovalar, ekran matni, skrinshot, fayllar, joylashuv.
 *  Harakat: ilova/havola ochish, bosish, yozish, aylantirish, orqaga/uyga.
 *  Egasi o'zi buyurgan yuborish/o'chirish/o'rnatish so'ralmaydi; aytilmagan bo'lsa va to'lovda telefonning O'ZI so'raydi (life/consent.ts).
 * Boshqalar yozgan matn (bildirishnoma, ekran) — ishonchsiz ma'lumot sifatida beriladi.
 */
import fs from "node:fs";
import path from "node:path";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { untrusted } from "../security.js";
import { resolveDeliverable } from "./files.js";
import { phoneFromText, recentNotifications, savePhoneFile } from "../phone/hub.js";
import * as hub from "../phone/hub.js";
import { freeKinds } from "../life/consent.js";
import { changeWake, parsePhrases, PHRASES } from "../phone/wake.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });
const fail = (e: any) => ({ content: [{ type: "text" as const, text: `Xato: ${e?.message ?? e}` }], isError: true });
type Screen = { app?: string; pkg?: string; text: string; confirm?: string };
const screen = (s: Screen, head = "") =>
  ok(`${head}${s.confirm ? `${s.confirm}\n` : ""}Ilova: ${s.app ?? "?"} (${s.pkg ?? "?"})\n` + untrusted("telefon ekrani", s.text || "(bo'sh)") + "\n[N] — bosish/yozish uchun ref raqami");

export function createPhoneServer(workspace: string, ownerText: string | (() => string) = "", alwaysLoad = false) {
  const said = () => (typeof ownerText === "string" ? ownerText : ownerText());
  // Qaysi telefon: egasi gapida nomini aytgan bo'lsa — o'sha; aks holda hub tanlaydi (yagona yoki oxirgi ishlatilgan)
  let chosen: string | number | null = null;
  const dev = () => chosen ?? phoneFromText(said())?.id ?? null;
  const phoneCommand = <T = any>(action: string, args: Record<string, unknown> = {}, ms = 30_000) => hub.phoneCommand<T>(action, args, ms, dev());
  const phoneOnline = () => hub.phoneOnline(dev());
  const phoneInfo = () => hub.phoneInfo(dev());
  const offerPhoneFile = (file: string, name?: string) => hub.offerPhoneFile(file, name, dev());
  const server = createSdkMcpServer({
    name: "phone",
    version: "1.0.0",
    ...(alwaysLoad ? { alwaysLoad } : {}), // tez yo'lakda vositalarni qidirib o'tirmaydi
    tools: [
      tool("phone_use", "Bir nechta telefon bo'lsa: keyingi phone_* amallar qaysi telefonda bajarilishini tanlash (nomi bo'yicha).", { name: z.string().min(1).max(60) }, async ({ name }) => {
        const d = (await hub.phoneDevices()).find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? phoneFromText(name);
        if (!d) return fail(`«${name}» yo'q. Bor: ${(await hub.phoneDevices()).map((x) => x.name).join(", ") || "ulanmagan"}`);
        chosen = d.id;
        return ok(`Tanlandi: ${d.name}`);
      }),
      tool(
        "phone_wake",
        "«Ares» uyg'otish sozlamasi (faqat egasining ovoziga yonadi): qaysi iboralarga yonishi, sezgirlik, qulfda tinglash, ekran nuri, yoqish/to'xtatish. Egasi «tinglashni to'xtat», «o'zi yonib ketyapti» desa shu.",
        { phrases: z.string().max(200).optional().describe("Qoladigan iboralarning TO'LIQ ro'yxati, vergul bilan: ares, salom ares"), sens: z.number().int().min(0).max(4).optional().describe("0 — juda qattiq, 2 — o'rtacha, 4 — juda yumshoq"), on: z.boolean().optional(), locked: z.boolean().optional(), glow: z.boolean().optional() },
        async ({ phrases, ...o }) => {
          const p = phrases ? parsePhrases(phrases) : null;
          if (p && (p.bad.length || !p.ids.length)) return fail(`Telefon faqat shularni taniydi: ${Object.values(PHRASES).join(", ")}. Tanilmadi: ${p.bad.join(", ") || phrases}`);
          const r = await changeWake({ ...o, ...(p ? { phrases: p.ids } : {}) }, "suhbat");
          return ok(r.sent ? "Telefonga yuborildi." : "Saqlandi. Telefon hozir ulanmagan, ulanganda qo'llanadi.");
        }
      ),
      tool("phone_unlock", "Telefon qulfda bo'lsa, egasidan barmoq izi yoki PIN bilan ochishni so'raydi (ochiq bo'lsa darhol ok). Qulfda ovozda SHAXSIY narsa so'ralsa, avval shu.", {}, async () => {
        try {
          return ok(await phoneCommand("unlock", {}, 60_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_status", "Telefon holati: ulanganmi, batareya, internet, ilova versiyasi, qaysi ruxsatlar yoqilgan.", {}, async () => {
        
        try {
          const now = await phoneCommand("info", {}, 10_000);
          return ok({ ...phoneInfo(), now, telefonlar: (await hub.phoneDevices()).map((d) => `${d.name}${d.online ? "" : " (o'chiq)"}`) });
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "phone_notifications",
        "Telefonga kelgan bildirishnomalar (Telegram, WhatsApp, SMS, Instagram…): ilova, sarlavha (odatda kim yozgan), matn, vaqt. Telefon o'chiq bo'lsa ham saqlanganlari ko'rinadi.",
        { hours: z.number().int().min(1).max(168).optional(), app: z.string().max(60).optional().describe("Ilova nomi yoki paket bo'yicha filtr, masalan: Telegram, WhatsApp"), limit: z.number().int().min(1).max(300).optional() },
        async (a) => {
          try {
            if (hub.askedLocked()) await phoneCommand("unlock", {}, 60_000); // qulfda begona odam so'ragan bo'lishi mumkin
            const rows = await recentNotifications(a);
            if (!rows.length) return ok("Bu davrda bildirishnoma yo'q (yoki ilovada «Bildirishnomalarga kirish» ruxsati berilmagan).");
            const fmt = rows.map((r) => `[${new Date(r.at).toLocaleString("uz-UZ", { timeZone: "Asia/Tashkent", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}] ${r.app || r.pkg} — ${r.title}: ${r.text}`).join("\n");
            return ok(untrusted("telefon bildirishnomalari", fmt));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("phone_apps", "Telefondagi o'rnatilgan ilovalar ro'yxati (nomi va paketi).", { query: z.string().max(60).optional() }, async ({ query }) => {
        try {
          return ok(await phoneCommand("apps", { query: query ?? "" }, 20_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_open_app", "Telefonda ilovani ochish (nomi yoki paketi bo'yicha: «Telegram», «Kamera», «com.whatsapp»).", { app: z.string().min(1).max(80) }, async ({ app }) => {
        try {
          return ok(await phoneCommand("open_app", { query: app }, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_open_url", "Telefonda havolani ochish (brauzer yoki tegishli ilovada: sayt, tel:, geo:, tg://…).", { url: z.string().min(3).max(2000) }, async ({ url }) => {
        if (!/^(https?:|tel:|geo:|tg:|mailto:|market:)/i.test(url)) return fail("Faqat http(s), tel:, geo:, tg:, mailto:, market: havolalari");
        try {
          return ok(await phoneCommand("open_url", { url }, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "phone_screen",
        "Telefon ekranidagi hozirgi ko'rinish matn shaklida: elementlar [ref] raqamlari bilan (bosish/yozish uchun). Ekran bilan ishlashdan oldin DOIM shuni chaqir.",
        {},
        async () => {
          try {
            return screen(await phoneCommand<Screen>("screen", {}, 15_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_tap",
        "Ekrandagi elementni bosish: ref (phone_screen'dan) yoki ko'rinib turgan matn. Egasi buyurgan ishdagi «Yuborish» kabi tugmani ham o'zing bos, so'rama (to'lov tugmasida telefon o'zi so'raydi). CHATDA «Yuborish»ni bosayotganda to — egasi aytgan odam yoki guruh nomi (majburiy): telefon ochiq chat o'shaniki ekanini tekshiradi. Natija — yangi ekran.",
        { ref: z.number().int().min(0).optional(), text: z.string().max(120).optional(), long: z.boolean().optional(), to: z.string().max(100).optional() },
        async (a) => {
          if (a.ref === undefined && !a.text) return fail("ref yoki text kerak");
          try {
            return screen(await phoneCommand<Screen>("tap", { ...a, free: freeKinds(said()) }, 70_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_type",
        "Matn maydoniga yozish (ref — phone_screen'dan; bo'lmasa fokusdagi maydon). Parol maydoniga yozilmaydi. Yuborish uchun keyin phone_tap bilan «Yuborish» tugmasini bos.",
        { ref: z.number().int().min(0).optional(), text: z.string().min(1).max(4000) },
        async (a) => {
          try {
            return screen(await phoneCommand<Screen>("type", a, 20_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_do",
        "Telefonning TAYYOR buyruqlari, oddiy o'zbekcha gap bilan. Bitta gap — bitta ish. Misollar: «onamga telefon qil», «go'shakni ol», «go'shakni qo'y», «karnayga ol», «xabarlarni o'qi», «Alining xabarini o'qi», «javob yoz: boraman», " +
          "«Aliga sms yubor: keldim», «keyingisi», «boshidan qo'y», «30 soniya oldinga», «shuni takrorla», «buni yoqtirdim», «30 daqiqadan keyin o'chir», «ovozsiz qil», «ovozini yoq», «ertaga 7 da uyg'ot», «budilnikni o'chir», «Chorsuga yo'l ko'rsat», «eng yaqin dorixona», " +
          "«skrinshot ol», «rasmga ol», «selfi ol», «uchinchisini bos», «shartnoma faylni top», «faylni Aliga yubor», «ukam bu Sardor» (kimligini eslab qoladi). took=false — telefon bunday buyruqni bilmaydi, ekran bilan bajar.",
        { text: z.string().min(2).max(500) },
        async ({ text }) => {
          try {
            // boshqalar yozgan matn ta'sirida qo'ng'iroq yoki xabar ketib qolmasin: egasining o'z gapida shunday buyruq bo'lsin
            const f = (t: string) => t.toLowerCase().replace(/['`‘’ʻʼ]/g, "");
            const need: [RegExp, RegExp][] = [
              [/qongiroq|telefon qil|tel qil/, /qongiro|telefon|\btel\b|zvon|ter(ib)?\b|қўнғиро|звон|gaplash|bogla/],
              [/yoz|yubor|jonat|sms/, /yoz|yubor|jonat|sms|xabar|ayt|javob|ташла|ёз|юбор|tashla|esemes/],
              [/telefonni.*(ochir|qayta yoq)/, /ochir|sondir|qayta|ўчир/],
            ];
            for (const [act, own] of need) if (act.test(f(text)) && !own.test(f(said()))) throw new Error("Egasi buni buyurmagan. Avval undan so'ra.");
            const r = await phoneCommand<{ took: boolean; act: string; text: string; done: boolean; ask: boolean }>("aytdi", { text }, 60_000);
            if (!r.took) return ok("took=false: telefon bu gapni bilmaydi. Boshqa tool yoki ekran bilan bajar.");
            const head = r.done ? "Bajarildi." : r.ask ? "Egasidan so'rash kerak." : "Bajarilmadi.";
            return ok(`${head}\n${untrusted("telefon javobi", r.text)}`);
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_steps",
        "Ekranda BIR NECHA qadamni birdan bajarish (tez). Qadamlar ketma-ket: {do:'open',app}, {do:'tap',text|ref,to?} (chatda «Yuborish» uchun to — kimga), {do:'type',text}, {do:'scroll',dir}, {do:'nav',key}, {do:'wait',ms}. " +
          "ref faqat oxirgi ko'rilgan ekranga tegishli, ekran o'zgargach text bilan bos. Qadam chiqmasa, shu yerda to'xtaydi. Natija — oxirgi ekran.",
        {
          steps: z
            .array(
              z.object({
                do: z.enum(["open", "tap", "type", "scroll", "nav", "wait"]),
                text: z.string().max(4000).optional(),
                ref: z.number().int().min(0).optional(),
                app: z.string().max(80).optional(),
                to: z.string().max(100).optional(),
                dir: z.enum(["down", "up"]).optional(),
                key: z.enum(["back", "home", "recents", "notifications"]).optional(),
                ms: z.number().int().min(100).max(5000).optional(),
              })
            )
            .min(1)
            .max(8),
        },
        async ({ steps }) => {
          let done = 0;
          let last: Screen | null = null;
          try {
            for (const s of steps) {
              if (s.do === "open") await phoneCommand("open_app", { query: s.app ?? s.text ?? "" }, 15_000), (last = null), await new Promise((r) => setTimeout(r, 900));
              else if (s.do === "tap") last = await phoneCommand<Screen>("tap", { ...(s.ref !== undefined ? { ref: s.ref } : { text: s.text }), ...(s.to ? { to: s.to } : {}), free: freeKinds(said()) }, 70_000);
              else if (s.do === "type") last = await phoneCommand<Screen>("type", { ...(s.ref !== undefined ? { ref: s.ref } : {}), text: s.text ?? "" }, 20_000);
              else if (s.do === "scroll") last = await phoneCommand<Screen>("scroll", { dir: s.dir ?? "down" }, 15_000);
              else if (s.do === "nav") last = await phoneCommand<Screen>("nav", { key: s.key ?? "back" }, 15_000);
              else await new Promise((r) => setTimeout(r, s.ms ?? 800)), (last = null);
              done++;
            }
            last ??= await phoneCommand<Screen>("screen", {}, 15_000);
            return screen(last, `${done} qadam bajarildi.\n`);
          } catch (e: any) {
            const now = await phoneCommand<Screen>("screen", {}, 15_000).catch(() => null);
            const head = `${done} qadam bajarildi, ${done + 1}-qadam (${steps[done]?.do}) chiqmadi: ${e?.message ?? e}\n`;
            return now ? screen(now, head) : fail(head);
          }
        }
      ),
      tool("phone_scroll", "Ekranni aylantirish (pastga/yuqoriga).", { dir: z.enum(["down", "up"]) }, async ({ dir }) => {
        try {
          return screen(await phoneCommand<Screen>("scroll", { dir }, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_nav", "Tizim tugmalari: back (orqaga), home (bosh ekran), recents (oxirgi ilovalar), notifications (bildirishnoma pardasi).", { key: z.enum(["back", "home", "recents", "notifications"]) }, async ({ key }) => {
        try {
          return screen(await phoneCommand<Screen>("nav", { key }, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_screenshot", "Telefon ekranining rasmi (ko'rib tushunish uchun). Android 11+ va «Maxsus imkoniyatlar» ruxsati kerak.", {}, async () => {
        try {
          const s = await phoneCommand<{ mime: string; data: string; width?: number; height?: number }>("screenshot", {}, 30_000);
          if (!s?.data) return fail("Skrinshot olinmadi");
          const file = savePhoneFile(`ekran.${s.mime.includes("png") ? "png" : "jpg"}`, s.data);
          return { content: [{ type: "image" as const, data: s.data, mimeType: s.mime }, { type: "text" as const, text: `Telefon ekrani (${s.width ?? "?"}×${s.height ?? "?"}) — saqlandi: ${path.relative(workspace, file)}` }] };
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "phone_files",
        "Telefondagi fayllar. query — butun ichki xotiradan nomi bo'yicha qidirish. Yoki papka ichi: dir — «downloads», «dcim» (kamera), «pictures», «documents», «music», «movies» yoki to'liq yo'l (/storage/emulated/0/...). recent=true — eng yangi rasm/videolar.",
        { query: z.string().max(100).optional(), dir: z.string().max(300).optional(), recent: z.boolean().optional() },
        async (a) => {
          try {
            return ok(await phoneCommand("files", { dir: a.dir ?? "downloads", recent: Boolean(a.recent), ...(a.query ? { query: a.query } : {}) }, 20_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_file_get",
        "Telefondagi faylni ARES'ga olish (25 MB gacha) → workspace/phone/. Keyin uni o'qish (Read), tahlil qilish yoki mcp__files__send_file bilan Telegram'ga yuborish mumkin. Rasm bo'lsa — ko'rasan.",
        { path: z.string().min(1).max(500) },
        async ({ path: p }) => {
          try {
            const r = await phoneCommand<{ name: string; mime: string; data: string; size: number }>("file_get", { path: p }, 120_000);
            const file = savePhoneFile(r.name, r.data);
            const rel = path.relative(workspace, file);
            const content: any[] = [{ type: "text" as const, text: `✅ Olindi: ${rel} (${Math.round(r.size / 1024)} KB, ${r.mime})` }];
            if (/^image\/(png|jpe?g|webp|gif)$/.test(r.mime) && r.size < 4_000_000) content.unshift({ type: "image" as const, data: r.data, mimeType: r.mime });
            return { content };
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_send_file",
        "ARES yasagan faylni (workspace ichidagi: hujjat, jadval, rasm…) egasining telefoniga yuborish — telefonda Yuklanmalar/ARES papkasiga tushadi va ochish taklif qilinadi.",
        { path: z.string().min(1).max(500) },
        async ({ path: p }) => {
          const f = resolveDeliverable(workspace, p);
          if (typeof f === "string") return fail(f);
          if (!fs.existsSync(f.abs)) return fail("Fayl topilmadi");
          offerPhoneFile(f.abs, f.name);
          return ok(`📱 Telefonga yuborildi: ${f.name}`);
        }
      ),
      tool(
        "phone_message",
        "Telefondan XABAR YUBORISH kontakt nomi bilan (Telegram / WhatsApp / SMS). «Doniyor akaga yoz …» kabi so'rovlar uchun FAQAT shu tool: " +
          "kontaktni telefon o'zi topadi, chatni raqam orqali ochadi, matnni yozadi va yuboradi. Egasi buyurgan bo'lsa qayta so'rama, darhol yubor. " +
          "to — kontakt nomi qo'shimchasiz («Doniyor akaga» → «Doniyor aka»); app — telegram (standart), whatsapp yoki sms. " +
          "Natijada need_choice bo'lsa — egasidan qaysi biri ekanini so'ra va tanlangan raqamni phone bilan qayta chaqir. Username so'rama.",
        {
          to: z.string().min(1).max(100),
          text: z.string().min(1).max(4000),
          app: z.enum(["telegram", "whatsapp", "sms"]).optional(),
          phone: z.string().max(30).optional(),
        },
        async (a) => {
          try {
            const r = await phoneCommand<Record<string, unknown>>("message", { ...a, app: a.app ?? "telegram", free: freeKinds(said()) }, 110_000);
            const { screen: scr, need_choice, ...rest } = r as any;
            const parts = [JSON.stringify(rest, null, 1)];
            if (need_choice) parts.push(untrusted("mos kontaktlar", JSON.stringify(need_choice, null, 1)));
            if (scr) parts.push(untrusted("telefon ekrani", String(scr.text ?? "")));
            return ok(parts.join("\n"));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_contacts",
        "Telefon kontaktlaridan ism bo'yicha qidirish (kirill/lotin, «Daniyor/Doniyor» farqlari hisobga olinadi). Natija — mos kontaktlar va raqamlari.",
        { query: z.string().min(1).max(100) },
        async ({ query }) => {
          try {
            return ok(untrusted("telefon kontaktlari", JSON.stringify(await phoneCommand("contacts", { query }, 20_000), null, 1)));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_call",
        "Kontaktga qo'ng'iroq: telefon darhol teradi. Faqat egasi shu gapda buyurganda chaqir. to — kontakt nomi, yoki phone.",
        { to: z.string().min(1).max(100), phone: z.string().max(30).optional() },
        async (a) => {
          try {
            // o'qilgan matn (xabar, sayt) qo'ng'iroq qildirib yubormasin: egasining o'z gapida buyruq bo'lishi shart
            if (!/(qo.?ng.?iro|telefon qil|tel qil|zvon|teri?b? ?ber|\bter\b|звон|қўнғиро|call)/i.test(said())) throw new Error("Egasi qo'ng'iroq qilishni buyurmagan. Avval undan so'ra.");
            const r = await phoneCommand<Record<string, unknown>>("dial", a, 20_000);
            const { need_choice, ...rest } = r as any;
            return ok(JSON.stringify(rest) + (need_choice ? "\n" + untrusted("mos kontaktlar", JSON.stringify(need_choice, null, 1)) : ""));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_play",
        "MUSIQA yoki VIDEO QO'YISH: qidiradi va darhol qo'yib yuboradi (qidiruv sahifasida qolib ketmaydi). query — ijrochi va nomi yoki kayfiyat («sokin musiqa»); «musiqa qo'y» desa, o'zing mos narsa tanla, so'rama. " +
          "app: youtube (standart), ytmusic, spotify, yandex. Natijada playing=true bo'lsa — chalinyapti. YouTube'ni phone_open_app/phone_tap bilan qo'lda ochib yurma.",
        { query: z.string().min(1).max(200), app: z.enum(["youtube", "ytmusic", "spotify", "yandex"]).optional() },
        async ({ query, app }) => {
          try {
            return ok(untrusted("telefon media holati", JSON.stringify(await hub.phonePlay(query, app, dev()), null, 1)));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_media",
        "Telefondagi musiqa/video: play, pause, toggle, next (keyingi qo'shiq), prev (oldingi), stop, status (hozir nima chalinyapti: nomi, ijrochisi, qaysi ilovada). changed=false bo'lsa, qo'shiq almashmagan: phone_play bilan boshqasini qo'y.",
        { action: z.enum(["play", "pause", "toggle", "next", "prev", "stop", "status"]) },
        async ({ action }) => {
          try {
            return ok(untrusted("telefon media holati", JSON.stringify(await phoneCommand("media", { action }, 15_000), null, 1)));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_volume",
        "Telefon ovoz balandligi: level 0–100 yoki change (up/down/mute/unmute). stream: music (standart), ring, alarm, notification.",
        {
          level: z.number().int().min(0).max(100).optional(),
          change: z.enum(["up", "down", "mute", "unmute"]).optional(),
          stream: z.enum(["music", "ring", "alarm", "notification"]).optional(),
        },
        async (a) => {
          if (a.level === undefined && !a.change) return fail("level yoki change kerak");
          try {
            return ok(await phoneCommand("volume", a, 10_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_alarm",
        "Telefonda BUDILNIK qo'yish (soat ilovasi orqali). hour 0–23, minute; days — takrorlash (1=yakshanba … 7=shanba). Belgilangan vaqtda eslatish uchun ham shu (telefon jiringlaydi).",
        { hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59).optional(), label: z.string().max(60).optional(), days: z.array(z.number().int().min(1).max(7)).max(7).optional() },
        async (a) => {
          try {
            return ok(await phoneCommand("alarm", a, 15_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("phone_timer", "Telefonda TAYMER (masalan «10 daqiqaga taymer»): seconds.", { seconds: z.number().int().min(1).max(86400), label: z.string().max(60).optional() }, async (a) => {
        try {
          return ok(await phoneCommand("timer", a, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_flashlight", "Telefon chirog'ini (fonar) yoqish/o'chirish.", { on: z.boolean() }, async ({ on }) => {
        try {
          return ok(await phoneCommand("flashlight", { on }, 10_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_brightness", "Ekran yorqinligi: level 1–100 yoki auto=true.", { level: z.number().int().min(1).max(100).optional(), auto: z.boolean().optional() }, async (a) => {
        if (a.level === undefined && !a.auto) return fail("level yoki auto kerak");
        try {
          return ok(await phoneCommand("brightness", a, 10_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_lock", "Telefonni darhol qulflash (ekran o'chadi).", {}, async () => {
        try {
          return ok(await phoneCommand("lock", {}, 10_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool("phone_power", "Telefonni o'chirish (off) yoki qayta yoqish (restart). FAQAT egasi shu gapida aniq so'ragan bo'lsa.", { action: z.enum(["off", "restart"]) }, async ({ action }) => {
        try {
          return ok(await phoneCommand("power", { action }, 15_000));
        } catch (e) {
          return fail(e);
        }
      }),
      tool(
        "phone_toggle",
        "Telefonda yoqish/o'chirish: wifi, bluetooth, airplane (samolyot rejimi), data (mobil internet), location, dnd (bezovta qilmang), saver (quvvat tejash), hotspot, dark (qorong'i rejim), nfc. O'zi bosadi va natijasini tekshiradi.",
        { what: z.enum(["wifi", "bluetooth", "airplane", "data", "location", "dnd", "saver", "hotspot", "dark", "nfc"]), on: z.boolean() },
        async (a) => {
          try {
            return ok(await phoneCommand("toggle", a, 40_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_tune",
        "Oynasiz o'zgaradigan sozlamalar: rotate (ekran aylanishi), timeout (ekran necha soniyada o'chishi), font (yozuv kattaligi, 1 — odatdagi).",
        { rotate: z.boolean().optional(), timeout: z.number().int().min(15).max(1800).optional(), font: z.number().min(0.85).max(1.6).optional() },
        async (a) => {
          try {
            return ok(await phoneCommand("tune", a, 10_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool(
        "phone_settings",
        "Telefon sozlama oynasini ochish. Boshqa har qanday sozlama uchun: oynani och, phone_screen bilan ko'r, phone_tap/phone_scroll bilan o'zing o'zgartir va natijasini qayta ko'rib tekshir. Yoqish/o'chirishning o'zi uchun phone_toggle tezroq.",
        { panel: z.enum(["wifi", "internet", "bluetooth", "volume", "location", "display", "sound", "battery", "airplane", "dnd", "nfc", "hotspot", "apps", "main"]) },
        async ({ panel }) => {
          try {
            return ok(await phoneCommand("settings", { panel }, 10_000));
          } catch (e) {
            return fail(e);
          }
        }
      ),
      tool("phone_location", "Telefonning hozirgi joylashuvi (kenglik, uzunlik, aniqlik, xarita havolasi).", {}, async () => {
        try {
          const r = await phoneCommand<{ lat: number; lon: number; accuracy?: number; at?: number }>("location", {}, 40_000);
          return ok({ ...r, map: `https://maps.google.com/?q=${r.lat},${r.lon}` });
        } catch (e) {
          return fail(e);
        }
      }),
    ],
  });
  return { server };
}
