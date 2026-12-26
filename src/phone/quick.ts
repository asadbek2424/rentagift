/**
 * TEZ BUYRUQLAR — telefonga aytilgan oddiy gap modelsiz, darhol bajariladi (keyingi qo'shiq, ovoz, chiroq, ilova ochish, musiqa qo'yish, qulf).
 * Bu yerda faqat tushunish (sof funksiya). Ishonch bo'lmasa null qaytadi va gap odatdagidek Claude'ga boradi.
 */
export type Quick =
  | { do: "media"; action: "next" | "prev" | "pause" | "play" | "status" }
  | { do: "volume"; change?: "up" | "down" | "mute" | "unmute"; level?: number }
  | { do: "play"; query: string; app?: string }
  | { do: "flash"; on: boolean }
  | { do: "timer"; seconds: number }
  | { do: "open"; names: string[] }
  | { do: "nav"; key: "home" | "back" }
  | { do: "battery" }
  | { do: "time" }
  | { do: "unlock" }
  | { do: "lock" }
  | { do: "power"; action: "off" | "restart" }
  | { do: "toggle"; what: Toggle; on: boolean };
export type Toggle = "wifi" | "bluetooth" | "airplane" | "data" | "location" | "dnd" | "saver" | "hotspot" | "dark" | "nfc";
const TOGGLES: [Toggle, RegExp][] = [
  ["wifi", /^(wifi|wayfay|vayfay|wi fi|vay fay)\w*$/],
  ["bluetooth", /^(bluetooth|blutuz|blyutuz|blutus|blyutus|bluetus)\w*$/],
  ["airplane", /^(samolyot|samalyot|aviarejim|parvoz)\w*( rejim\w*)?$/],
  ["data", /^(mobil|mobilniy|mobilnyy) (internet|aloqa|data)\w*$/],
  ["location", /^(joylashuv|lokatsiya|geolokatsiya|gps)\w*$/],
  ["dnd", /^(bezovta qilma\w*( rejim\w*)?|dnd)$/],
  ["saver", /^(batareya|quvvat|zaryad)\w* tejash\w*( rejim\w*)?$/],
  ["hotspot", /^(xotspot|hotspot|tochka dostupa|modem rejim)\w*$/],
  ["dark", /^(qorongi|tungi|temniy|tyomniy) (rejim|mavzu|tema)\w*$/],
  ["nfc", /^nfc\w*$/],
];

const CYR: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya", ў: "o", қ: "q", ғ: "g", ҳ: "h" };
/** Kichik lotin harflar, tutuq belgisiz: «Қўшиқни қўй», «qo‘shiqni qo'y» → «qoshiqni qoy» */
export const flat = (t: string) =>
  t.toLowerCase().replace(/[‘’ʻʼ`´']/g, "").replace(/[а-яёўқғҳ]/g, (c) => CYR[c] ?? "").replace(/ş/g, "sh").replace(/ç/g, "ch").replace(/ı/g, "i").replace(/[öō]/g, "o").replace(/ü/g, "u").replace(/ğ/g, "g");
const clean = (w: string) => flat(w).replace(/[^a-z0-9%]/g, "");
/** Boshidagi «Salom Ares» va so'z oxiridagi tinish belgilarisiz so'zlar: [asl, tekislangan] */
function words(text: string): [string, string][] {
  const l = text.replace(/[‘’ʻʼ`´]/g, "'").split(/\s+/).map((w): [string, string] => [w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, ""), clean(w)]).filter((w) => w[1]);
  if (/^(ares|aris|oris|aras)$/.test(l[0]?.[1] ?? "")) l.shift();
  else if (/^(ares|aris|oris|aras)$/.test(l[1]?.[1] ?? "") && /^(as)?(salom\w*|salam|hey|ey|xey|privet|provet)$/.test(l[0][1])) l.splice(0, 2);
  return l;
}

// ---------------------------------------------------------------- PIN
const UNITS: Record<string, number> = { nol: 0, bir: 1, ikki: 2, uch: 3, tort: 4, besh: 5, olti: 6, yetti: 7, sakkiz: 8, toqqiz: 9, null: 0, odin: 1, dva: 2, tri: 3, chetire: 4, pyat: 5, shest: 6, sem: 7, vosem: 8, devyat: 9 };
const TENS: Record<string, number> = { on: 10, yigirma: 20, ottiz: 30, qirq: 40, ellik: 50, oltmish: 60, yetmish: 70, sakson: 80, toqson: 90, desyat: 10, dvadtsat: 20, tridtsat: 30, sorok: 40, pyatdesyat: 50, shestdesyat: 60, semdesyat: 70, vosemdesyat: 80, devyanosto: 90 };
const isNum = (w: string) => /^\d+$/.test(w) || w in UNITS || w in TENS || w === "yuz" || w === "ming";
/** Ketma-ket raqam so'zlari → raqamlar qatori: «o'n ikki o'ttiz to'rt» → 1234, «bir ikki uch to'rt» → 1234, «bir ming ikki yuz o'ttiz to'rt» → 1234 */
function digits(run: string[]): string {
  if (run.includes("ming") || run.includes("yuz")) {
    let sum = 0, part = 0;
    for (const w of run) {
      if (w === "ming") (sum += (part || 1) * 1000), (part = 0);
      else if (w === "yuz") part = (part || 1) * 100;
      else part += /^\d+$/.test(w) ? Number(w) : (UNITS[w] ?? TENS[w]);
    }
    return String(sum + part);
  }
  let out = "";
  for (let i = 0; i < run.length; i++) {
    const w = run[i], n = run[i + 1];
    if (/^\d+$/.test(w)) out += w;
    else if (w in TENS) (out += String(TENS[w] + (UNITS[n] ?? 0))), (UNITS[n] ?? 0) > 0 && i++;
    else out += String(UNITS[w]);
  }
  return out;
}
/** Gapdagi PIN (4–16 raqam) yoki null. Faqat telefon qulfda bo'lganda yoki PIN so'ralganda ishlatiladi. */
export function pinOf(text: string): string | null {
  let best = "";
  let run: string[] = [];
  for (const w of [...text.replace(/(\d)[-.,](?=\d)/g, "$1 ").split(/\s+/).map(clean), ""]) {
    if (w && isNum(w)) run.push(w);
    else if (run.length) {
      const d = digits(run);
      if (d.length > best.length) best = d;
      run = [];
    }
  }
  return best.length >= 4 && best.length <= 16 ? best : null;
}
/** PIN so'z bilan aytilgan bo'lsa ham yashiriladi («bir ikki uch to'rt») */
export function maskWords(text: string): string {
  const out: string[] = [];
  let run: string[] = [];
  const end = () => {
    if (run.length) out.push(...(digits(run.map(clean)).length >= 4 ? ["[PIN yashirildi]"] : run));
    run = [];
  };
  for (const w of text.split(/\s+/)) isNum(clean(w)) ? run.push(w) : (end(), out.push(w));
  end();
  return out.join(" ");
}

const all = (l: string[], ...re: RegExp[]) => l.every((w) => re.some((r) => r.test(w)));
const UNLOCK_WORD = /^(telefon|ekran|qulf|blok|razblok|pin|kod|parol)\w*$/;
const OPEN_WORD = /^(och|ochib|ochgin|oching|ochsin|ochiq|ochaver|ochvor|yech|yechib|yechgin|otkroy|razblokiruy)$/;
const EXTRA = /^(ni|ga|shu|shuni|bu|buni|hozir|hozirgi|yana|menga|menam|mening|meni|iltimos|ber|bergin|bering|berchi|qil|qilib|qilgin|qiling|endi|mana|qani|pojaluysta|pojalusta|bir|bitta|ozi|ozing|deb|xop|mayli|tez|darrov|ana|biron|biror|birorta|qandaydir|qanaqadir|xohlagan|istagan|lyuboy|esa|chi)$/;

// ---------------------------------------------------------------- musiqa
const MUSIC = /^(musiqa|muzika|muzyka|qoshiq|qoshig|ashula|trek|pesn|pesen|klip)\w*$/;
const SITE = /^(youtube|yutub|yutup|yutyub)\w*$/;
const PUT = /^(qoy|qoyib|qoygin|qoying|qoysin|qoychi|qoyvor|qoyaver|chal|chalib|chalgin|yoq|yoqib|yoqgin|ijro|et|eshittir|vklyuchi|vruchi|postav|play|boshla|boshlab|qoyish)$/;
const GOIN = /^(kir|kirib|kirgin|och|ochib|dan|orqali|ichidan|top|topib|izla|izlab|qidir|qidirib|va)$/;
const NEXT = /^(keyingi\w*|boshqa\w*|almashtir\w*|ozgartir\w*|otkaz\w*|sleduyush\w*|next|pereklyuch\w*|dalshe)$/;
const PREV = /^(oldingi\w*|avvalgi\w*|previous|predidush\w*)$/;
const PAUSE = /^(toxtat\w*|toxta|pauza\w*|ochir|ochirib|ochirgin|stop|ostanovi|viklyuchi)$/;
const GO = /^(davom|ettir\w*|et|prodolj\w*)$/;
const VOL = /^(ovoz|ovozi|ovozni|ovozini|tovush\w*|zvuk\w*|gromkost\w*|balandligi\w*)$/;
const UP = /^(kotar\w*|baland\w*|oshir\w*|kuchaytir\w*|kopaytir\w*|gromche|pribav\w*)$/;
const DOWN = /^(pasaytir\w*|past\w*|kamaytir\w*|sekinlat\w*|sekinroq|tishe|ubav\w*)$/;
const HARD = /^(yoz\w*|yubor\w*|jonat\w*|kompyuter\w*|noutbuk\w*|fayl\w*|yukla\w*|yuklab|skacha\w*|eslat\w*|ertaga|soat\w*|agar|playlist\w*|obuna\w*|layk\w*|nima|qanday|qaysi|qanaqa|kim\w*|nega|haqida)$/;

const APPS: [RegExp, string[]][] = [
  [/^(youtube|yutub|yutup|yutyub)$/, ["YouTube"]],
  [/^(telegram|telegramm|telegra|tg)$/, ["Telegram"]],
  [/^(instagram|instagramm|insta)$/, ["Instagram"]],
  [/^(vatsap|whatsapp|votsap|vatsapp)$/, ["WhatsApp"]],
  [/^(chrome|xrom|xrome|krom|brauzer|brauzr)$/, ["Chrome"]],
  [/^(kamera|camera)$/, ["Kamera", "Camera", "Камера"]],
  [/^(sozlama|sozlamalar|nastroyka|nastroyki|settings)$/, ["Sozlamalar", "Settings", "Настройки"]],
  [/^(galereya|gallery)$/, ["Galereya", "Gallery", "Галерея"]],
  [/^(tiktok|tik)$/, ["TikTok"]],
  [/^(xarita|xaritalar|maps|karta)$/, ["Maps", "Xaritalar", "Карты"]],
  [/^(kalkulyator|calculator)$/, ["Kalkulyator", "Calculator", "Калькулятор"]],
];
const NOT_APP = /^(eshik|xabar|fayl|papka|sayt|sahifa|oyna|chat|kanal|guruh|gruppa|profil|rasm|video|havola|link|qulf|telefon|ekran|chiroq|fonar|musiqa|kompyuter|noutbuk|loyiha|hammasi|hamma|ozi|xat|pochta|suhbat|ovoz|dars|uy|koz|deraza|darvoza|kitob|mashina|kran|joy|yol)\w*$/;
const APOS: Record<string, string> = { ni: "", ga: "", da: "" };

export function quick(text: string): Quick | null {
  const W = words(text);
  const l = W.map((w) => w[1]);
  if (!l.length || l.length > 14 || text.length > 160) return null;
  const has = (r: RegExp) => l.some((w) => r.test(w));

  // «telefonni qulfla», «ekranni o'chir»; «telefonni o'chirib qo'y», «telefonni qayta yoq»
  const PHONE = /^(telefon|tilifon|telfon|ekran|smartfon)\w*$/, TAIL = /^(qoy\w*|tashla\w*|yubor\w*|ber\w*|vor|qil\w*|qoyvor)$/;
  const LOCK = /^(qulu?fla(b|gin|ng|sin|y|vor|sh|shtir)?|qulu?f|blokla(b|gin|ng|sin)?|zablokiruy|zablokirovat)$/, CUT = /^(ochir|ochirib|ochirgin|ochiring|ochirvor|ochirsin|viklyuchi|viklyuchit|vyklyuchi|vyklyuchit|otklyuchi)$/;
  if (l.length <= 6) {
    if (has(LOCK) && !has(OPEN_WORD) && !l.some(isNum) && all(l, PHONE, LOCK, TAIL, EXTRA)) return { do: "lock" };
    const phone = has(/^(telefon|tilifon|telfon|smartfon)\w*$/), full = /^(butunlay|umuman|polni|polniy|polnostyu|toliq|power|off)$/, again = /^(qaytadan|qayta|zanovo|perezagruz\w*|perezapus\w*|restart|reboot|yuklat|yukla|yoq|yoqib|yoqgin|ishga|tushir|tushirib)$/;
    if (phone && !has(CUT) && has(/^(perezagruz\w*|perezapus\w*|restart|reboot|qayta|qaytadan)$/) && all(l, PHONE, again, TAIL, EXTRA) && (l.length > 1)) return { do: "power", action: "restart" };
    if (phone && has(CUT) && has(/^(yoq|yoqib|yoqgin)$/) && all(l, PHONE, CUT, again, TAIL, EXTRA)) return { do: "power", action: "restart" };
    if (phone && has(CUT) && all(l, PHONE, CUT, full, TAIL, EXTRA)) return { do: "power", action: "off" };
    if (has(/^ekran\w*$/) && has(CUT) && all(l, PHONE, CUT, TAIL, EXTRA)) return { do: "lock" };
    // «Wi-Fi ni yoq», «bluetoothni o'chir»
    const verb = l.filter((w) => CUT.test(w) || /^(yoq|yoqib|yoqgin|yoqing|vklyuchi|vklyuchit)$/.test(w));
    if (verb.length === 1) {
      const what = l.filter((w) => w !== verb[0] && !TAIL.test(w) && !EXTRA.test(w) && !PHONE.test(w)).join(" ").replace(/^wi fi/, "wifi");
      const t = TOGGLES.find(([, r]) => r.test(what) || r.test(what.replace(/ (ni|ini)$/, "")));
      if (t) return { do: "toggle", what: t[0], on: !CUT.test(verb[0]) };
    }
  }

  // qulf: «telefonni och», «pin kod 1234 och»
  if (has(UNLOCK_WORD) && has(OPEN_WORD) && all(l, UNLOCK_WORD, OPEN_WORD, EXTRA) ) return { do: "unlock" };
  if (has(/^(telefon|qulf|pin|parol|ekran)\w*$/) && (has(OPEN_WORD) || pinOf(text)) && l.every((w) => UNLOCK_WORD.test(w) || OPEN_WORD.test(w) || EXTRA.test(w) || isNum(w))) return { do: "unlock" };

  // ovoz balandligi
  if (has(VOL) || (has(MUSIC) && has(/^(balandroq|balandlat\w*|pasaytir\w*|pastroq|sekinroq|gromche|tishe)$/))) {
    const n = l.map((w) => /^(\d{1,3})(%|ga|foiz\w*)?$/.exec(w)?.[1]).find(Boolean);
    if (l.length <= 7 && !has(HARD)) {
      if (n && Number(n) <= 100 && all(l, VOL, MUSIC, UP, DOWN, EXTRA, /^(\d+\w*%?|foiz\w*|telefon\w*|qoy\w*)$/)) return { do: "volume", level: Number(n) };
      const rest = l.filter((w) => !VOL.test(w) && !MUSIC.test(w) && !EXTRA.test(w) && !/^(telefon\w*|biroz|sal|ozgina|yanayam|qil\w*)$/.test(w));
      if (rest.length && all(rest, /^(maksimal\w*|toliq|oxirigacha|oxiri\w*|max)$/, UP)) return has(/^(maksimal\w*|toliq|oxirigacha|max)$/) ? { do: "volume", level: 100 } : { do: "volume", change: "up" };
      if (rest.length && all(rest, DOWN)) return { do: "volume", change: "down" };
      if (has(VOL) && rest.length && all(rest, /^(ochir|ochirib|ochirgin|jim)$/)) return { do: "volume", change: "mute" };
      if (has(VOL) && rest.length && all(rest, /^(yoq|yoqib|yoqgin)$/)) return { do: "volume", change: "unmute" };
    }
    if (has(VOL)) return null;
  }

  // musiqa boshqaruvi
  const ctl = (core: RegExp, more = /^$/) => has(core) && all(l, core, MUSIC, SITE, PUT, EXTRA, more, /^(video\w*|rolik\w*|keyin|ga|ot|ott\w*)$/);
  if (l.length <= 8) {
    if (ctl(PREV)) return { do: "media", action: "prev" };
    if (ctl(NEXT) && (has(MUSIC) || has(/^(keyingi\w*|next|sleduyush\w*|dalshe)$/))) return { do: "media", action: "next" };
    if (ctl(PAUSE, /^(qil\w*|tur\w*)$/) && (has(MUSIC) || has(SITE) || has(/^(pauza\w*|video\w*)$/))) return { do: "media", action: "pause" };
    if (ctl(GO) && has(MUSIC)) return { do: "media", action: "play" };
    if ((has(MUSIC) && has(/^(qanaqa|qanday|qaysi|nima|kimning|kimniki|nomi)$/) && has(/^(chal\w*|aytil\w*|aytyap\w*|ket\w*|boly\w*|ijro\w*|bu|qoyil\w*|turib\w*|nomi)$/) && !has(/^(qoy|top\w*)$/))) return { do: "media", action: "status" };
  }

  // musiqa qo'yish: «YouTube'ga kirib musiqa qo'y», «Ulug'bek Rahmatullayevning qo'shig'ini qo'y»
  if ((has(MUSIC) || has(SITE)) && has(PUT) && !has(HARD) && !has(PAUSE)) {
    const q = W.filter(([, w]) => !MUSIC.test(w) && !SITE.test(w) && !PUT.test(w) && !GOIN.test(w) && !EXTRA.test(w)).map(([o]) => o.replace(/(['’]?(ning|dan|ni|ga))$/iu, (m, _a, _b, i: number) => (i >= 3 ? "" : m)));
    const app = has(SITE) ? "youtube" : undefined;
    return { do: "play", query: q.join(" ").trim(), ...(app ? { app } : {}) };
  }

  if (l.length <= 5 && has(/^(chiroq|fonar)\w*$/)) {
    if (all(l, /^(chiroq|fonar)\w*$/, EXTRA, /^(yoq\w*|vklyuchi|telefon\w*|och)$/) && has(/^(yoq\w*|vklyuchi|och)$/)) return { do: "flash", on: true };
    if (all(l, /^(chiroq|fonar)\w*$/, EXTRA, /^(ochir\w*|viklyuchi|telefon\w*)$/) && has(/^(ochir\w*|viklyuchi)$/)) return { do: "flash", on: false };
  }

  if (l.length <= 7 && has(/^taymer\w*$/)) {
    const run = l.map((w) => /^(\d+)/.exec(w)?.[1] ?? w).filter(isNum);
    const u = l.map((w) => (/^(sekund|soniya)/.test(w) ? 1 : /^(daqiqa|minut)/.test(w) ? 60 : /^\d*soat/.test(w) ? 3600 : 0)).find(Boolean) ?? 0;
    const n = run.length && run.length <= 2 ? Number(digits(run)) : 0;
    if (n && u && n * u <= 86400 && !has(/^(yoz|eslat)\w*$/)) return { do: "timer", seconds: n * u };
  }

  if (l.length <= 4 && has(/^(batareya|zaryad)\w*$/) && has(/^(qancha\w*|necha\w*|nechchi\w*|foiz\w*|skolko)$/)) return { do: "battery" };
  if (l.length <= 4 && l[0] === "soat" && /^(nech\w*|necha\w*)$/.test(l[1] ?? "") && all(l.slice(2), /^(boldi|bolyapti|bopti|hozir)$/)) return { do: "time" };
  if (/^(bosh ekran\w*|uyga)( (qayt|chiq|och|ot)\w*)?$/.test(l.join(" "))) return { do: "nav", key: "home" };
  if (/^orqaga( qayt\w*)?$/.test(l.join(" "))) return { do: "nav", key: "back" };

  // «Telegramni och»
  if (l.length >= 2 && l.length <= 4 && /^(och|ochib|ochgin|oching|ber|otkroy)$/.test(l.at(-1)!) && l.some((w) => /^(och|ochib|ochgin|oching|otkroy)$/.test(w))) {
    const names = W.filter(([, w]) => !OPEN_WORD.test(w) && !EXTRA.test(w) && !/^ilova\w*$/.test(w));
    if (!names.length || names.length > 2 || names.some(([, w]) => NOT_APP.test(w) || HARD.test(w))) return null;
    const bare = names.map(([, w]) => w.replace(/(ni|ga|da)$/, (m) => (w.length > 4 ? APOS[m] : m))).join(" ");
    const known = APPS.find(([r]) => r.test(bare));
    return { do: "open", names: known?.[1] ?? [names.map(([o]) => o).join(" ").replace(/['’]?(ni|ga)$/i, "")] };
  }
  return null;
}

/** Yonib ketib, televizor yoki shovqindan yozilgan bo'sh «gap» */
export const isJunk = (t: string) => {
  const c = t.trim();
  if (/^[\[(*♪].*[\])*♪]$/.test(c) || clean(c).length < 2) return true;
  if (words(c).length === 0) return true;
  return /^(rahmat|subtitr\w*|subtitles?|prodoljenie sleduet|spasibo za prosmotr\w*|thank you( for watching)?|dimatorzok|obuna boling\w*)$/.test(flat(c).replace(/[^a-z ]/g, "").trim());
};

// ---------------------------------------------------------------- YouTube qidiruvi (zaxira: asosan telefonning o'zi qidiradi)
export async function findVideo(q: string): Promise<{ id: string; title: string } | null> {
  const r = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D&hl=en`, {
    headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", cookie: "SOCS=CAI", "accept-language": "en" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) return null;
  const m = /"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,3000}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/.exec(await r.text());
  return m ? { id: m[1], title: JSON.parse(`"${m[2]}"`) } : null;
}
