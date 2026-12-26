/**
 * RUXSAT DARVOZASI — yuborish, o'chirish, o'rnatish, to'lov. Qaysi rejim (/avto, ONG rejasi, "shu ish oxirigacha") bo'lmasin,
 * bu amallar egasi o'zi buyurgan bo'lsa (life/consent.ts) yoki «Ruxsat» bosganda bajariladi (botda yoki miyada). To'lov har doim so'raladi. Qaror kodda: modelning niyatiga bog'liq emas.
 * Mustasno: natija va faylni egasining o'ziga yuborish; telefondan xabar (telefonning o'zi har safar so'raydi);
 *           xotira va eslatmani unutish (egasi aytganda; xotira nusxasi memory_archive da qoladi).
 */
import fs from "node:fs";
import path from "node:path";
import { PAY_WORDS } from "../autonomy.js";
import type { Kind } from "./consent.js";

export type Ask = { title: string; detail: string; kind?: Kind; to?: string };
const s = (v: unknown, n = 1500) => String(v ?? "").slice(0, n);
const pc = (i: any) => (i.device ? `\nKompyuter: ${s(i.device, 60)}` : "");

/** Bash: ish boshlanishidan oldin bor bo'lgan faylni o'chirish yoki ma'lumotni tashqariga yuborish */
export function bashAsk(cmd: string, ws: string, since: number): Ask | null {
  const del = (why: string): Ask => ({ kind: "delete", title: "Fayl o'chirilsinmi?", detail: `${why}\n\n${s(cmd, 800)}` });
  for (const seg of cmd.split(/\|\||&&|;|\||\n/).map((x) => x.trim())) {
    const a = (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((x) => x.replace(/^['"]|['"]$/g, ""));
    if (/^(rm|rmdir|unlink|shred)$/.test(a[0] ?? "")) {
      for (const t of a.slice(1).filter((x) => !x.startsWith("-"))) {
        if (/[*?$~`[{]/.test(t)) return del(`Nima: ${t}`);
        const st = fs.statSync(path.resolve(ws, t), { throwIfNoEntry: false });
        if (st && Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs) < since) return del(`Nima: ${t}`); // shu ishda yaratilgan vaqtinchalik fayl so'ralmaydi
      }
    }
    if (a[0] === "find" && a.some((x) => x === "-delete" || x === "rm")) return del("Qidirib topilganlarning hammasi");
  }
  if (/\bxargs\b[^|;&]*\brm\b/.test(cmd) || /\b(os\.(remove|unlink|rmdir)|shutil\.rmtree|unlinkSync|rmSync|rmdirSync)\s*\(/.test(cmd)) return del("Skript orqali");
  if (
    (/\bcurl\b/.test(cmd) && /\s(-d|--data\S*|--json|-F|--form\S*|-T|--upload-file)(\s|=|['"])|(-X|--request)[\s=]*['"]?(POST|PUT|PATCH|DELETE)/i.test(cmd)) ||
    (/\bwget\b/.test(cmd) && /--(post|body)-(data|file)|--method/i.test(cmd)) ||
    /\b(scp|sftp|rsync|sendmail|mailx?|nc|ncat)\s+\S/.test(cmd.replace(/["'][^"']*["']/g, "''")) ||
    /\b(requests|httpx)\.(post|put|patch|delete)\s*\(|smtplib|method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(cmd)
  )
    return { kind: "send", title: "Internetga yuborilsinmi?", detail: s(cmd, 1200) };
  return null;
}

/** Vosita chaqiruvi uchun ruxsat kerakmi. null — so'ralmaydi */
export function gate(name: string, i: any, ctx: { ws: string; since: number; socialAsks: boolean; tainted?: boolean }): Ask | null {
  if (name === "Bash") return bashAsk(String(i?.command ?? ""), ctx.ws, ctx.since);
  switch (name.replace(/^mcp__[a-z0-9]+__/, "")) {
    case "telegram_send":
      return { kind: "send", to: s(i.to, 100), title: "Xabar yuborilsinmi?", detail: `Kimga: ${s(i.to, 100)}\n\n${s(i.text, 3000)}` };
    case "social_tg_post":
    case "social_ig_post":
      return ctx.socialAsks ? null : { kind: "send", title: "Post joylansinmi?", detail: Object.entries(i ?? {}).map(([k, v]) => `${k}: ${s(v, 1500)}`).join("\n") };
    case "pc_file_delete":
      return { kind: "delete", title: "Kompyuterdagi fayl o'chirilsinmi?", detail: `${s(i.path, 300)}\n(Savatga tushadi, qaytarsa bo'ladi)${pc(i)}` };
    case "pc_app_install":
      return { kind: "install", title: "Dastur o'rnatilsinmi?", detail: `${s(i.name ?? i.id, 200)}${pc(i)}` };
    case "pc_app_uninstall":
      return { kind: "delete", title: "Dastur o'chirilsinmi?", detail: `${s(i.name ?? i.id, 200)}${pc(i)}` };
    case "pc_app_upgrade":
      return { kind: "install", title: "Dastur yangilansinmi?", detail: `${s(i.name ?? i.id ?? "hammasi", 200)}${pc(i)}` };
    case "pc_activate":
      return { kind: "install", title: "Windows kaliti o'rnatilsinmi?", detail: `Kalit yashirildi${pc(i)}` };
    case "project_delete":
      return { kind: "delete", title: "Loyiha o'chirilsinmi?", detail: s(i.name ?? i.id ?? JSON.stringify(i), 200) };
    case "jarvis_rule_delete":
      return { kind: "delete", title: "Qoida o'chirilsinmi?", detail: `#${s(i.id, 40)}` };
    case "reminder_add": // begona xabar yoki sahifa ta'sirida o'zini keyin ishga tushirib qo'ymasin
      return i.run && ctx.tainted ? { kind: "run", title: "Vaqti kelganda shu ish bajarilsinmi?", detail: `${s(i.at, 40)}\n${s(i.text, 600)}` } : null;
    case "devops_redeploy":
      return { kind: "system", title: "Server qayta yuklansinmi?", detail: "ARES bir necha daqiqa javob bermaydi." };
  }
  return null;
}

const SEND = /(yubor|jo'?nat|send\b|submit|отправ|опубликов|publish|\bpost\b|joylash|tweet|reply|ответить|javob ber)/i;
const DELETE = /(o'?chir|delete|remove|удал|trash|savat(ga)?\b)/i;
const INSTALL = /(o'?rnat|install|установ)/i;
const CHAT_SITE = /(^|\.)(web\.telegram\.org|web\.whatsapp\.com|instagram\.com|facebook\.com|messenger\.com|mail\.google\.com|outlook\.(live|office)\.com|mail\.ru|mail\.yandex\.\w+|vk\.com|x\.com|twitter\.com|linkedin\.com|discord\.com|slack\.com|ok\.ru)$/i;
const plain = (t: string) => t.replace(/[‘’ʻʼ`´]/g, "'").replace(/\s+/g, " ").trim();
const CHAT_APP = /^(telegram|whatsapp|whatsapp\.root|viber|discord|slack|skype|ms-teams|teams|outlook|olk|hxoutlook|thunderbird|signal|zoom)$/i;
const CHAT_TITLE = /(telegram|whatsapp|instagram|facebook|messenger|gmail|outlook|mail\.ru|вконтакте|\bvk\b|discord|slack)/i;
/** Kompyuterdagi ilova oynasi (sichqoncha/klaviatura) */
export function appAsk(o: { name: string; proc: string; title: string; enter?: boolean; text?: string }): Ask | null {
  const browser = /^(chrome|msedge|firefox|opera|browser|brave)$/i.test(o.proc);
  if (o.enter) return CHAT_APP.test(o.proc) || (browser && CHAT_TITLE.test(o.title)) ? { kind: "send", title: "Yozilgani yuborilsinmi?", detail: `Oyna: ${o.title || o.proc}${o.text ? `\n\n${o.text.slice(0, 1500)}` : ""}` } : null;
  const a = webAsk({ label: o.name, url: "" });
  return a && { ...a, detail: `Oyna: ${o.title || o.proc}\nTugma: ${o.name.slice(0, 120)}` };
}
/** Saytda tugma bosish / Enter: yuborish, o'chirish, o'rnatish yoki to'lovga o'xshasa — so'raladi */
export function webAsk(o: { label: string; url: string; enter?: boolean; text?: string }): Ask | null {
  const label = plain(o.label);
  let host = "", at = "";
  try {
    const u = new URL(o.url);
    host = u.hostname;
    at = u.pathname;
  } catch {}
  const mk = (kind: Kind, title: string): Ask => ({ kind, title, detail: `Sayt: ${host || "?"}\nTugma: ${label.slice(0, 120) || (o.enter ? "Enter" : "?")}${o.text ? `\n\n${o.text.slice(0, 1500)}` : ""}` });
  if (PAY_WORDS.test(label) || /(checkout|payment|\/pay\b|\/oplata|\/cart\/confirm)/i.test(at)) return mk("pay", "To'lov qilinsinmi?");
  if (o.enter) return CHAT_SITE.test(host) ? mk("send", "Yozilgani yuborilsinmi?") : null;
  if (/qidir|search|поиск|найти/i.test(label)) return null;
  if (DELETE.test(label)) return mk("delete", "Saytda o'chirilsinmi?");
  if (SEND.test(label)) return mk("send", "Saytda yuborilsinmi?");
  if (INSTALL.test(label)) return mk("install", "O'rnatilsinmi?");
  return null;
}
