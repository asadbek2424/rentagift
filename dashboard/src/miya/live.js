/**
 * MIYA ↔ ARES. Har bir harakat serverdagi haqiqiy hodisadan keladi, o'zidan-o'zi "o'ynab" turadigan oqim yo'q:
 *  - yangi yoki o'zgargan yozuv        → fazodan bo'lagiga uchib kiradi, nuqta yonadi
 *  - ARES yozuvni o'qidi (SSE recall)   → nuqtadan nur miya ustuni orqali yurakka oqadi
 *  - bo'lim ishga tushdi / natija keldi → bo'lakka / bo'lakdan oqim
 *  - ARES o'ylayapti                    → yurak tez uradi
 *  Aloqa: SSE (/api/miya/events). Uzilsa brauzer o'zi qayta ulanadi, o'tkazib yuborilganlari qayta yuklanadi.
 */
import { setState } from "../lib/store";

const AGENT = { telegram: "chats", social: "chats", business: "chats", research: "facts", memory: "facts", browser: "facts", critic: "facts", security: "facts", data: "files", developer: "files", studio: "files", stickers: "files", computer: "files", secretary: "tasks", planner: "tasks", phone: "skills", pc: "skills", devops: "skills", ops: "skills", cs2: "skills" };
const NAME = { telegram: "Telegram", research: "Internet", memory: "Xotira", browser: "Brauzer", data: "Tahlil", developer: "Kod", computer: "Server", secretary: "Eslatma", planner: "Reja", critic: "Tekshiruv", security: "Xavfsizlik", studio: "Studio", stickers: "Stiker", social: "Kanallar", business: "Biznes", pc: "Kompyuter", devops: "Deploy", ops: "Monitor", cs2: "CS2" };
const $ = (i) => document.getElementById(i);

async function get(url, body) {
  const r = await fetch(url, body ? { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin", cache: "no-store" });
  if (r.status === 401) {
    setState({ link: "locked" }); // kirish sahifasi ochiladi
    throw new Error("401");
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error ?? r.status), { userText: d.error });
  return d;
}

/** Jonli lenta: oxirgi 4 ta hodisa */
const lines = [];
function say(kind, text, bad) {
  if (lines[0]?.key === kind + text && Date.now() - lines[0].at < 4000) return;
  const li = document.createElement("li"), b = document.createElement("b"), s = document.createElement("span");
  if (bad) li.className = "bad";
  b.textContent = kind;
  s.textContent = text;
  li.append(b, s);
  $("feed").append(li);
  lines.unshift({ li, at: Date.now(), key: kind + text });
  while (lines.length > (innerWidth < 760 ? 3 : 4)) lines.pop().li.remove();
  setTimeout(() => li.classList.add("off"), 9000);
}

export async function start(B) {
  const titles = new Map();
  let thought = null, loaded = false;
  const keep = (m) => titles.set(m.id, m.title);

  async function load() {
    const d = await get("/api/miya");
    d.items.sort((a, b) => (a.date < b.date ? -1 : 1)); // sig'masa — eng eskisi almashadi
    d.items.forEach(keep);
    B.setMemories(d.items);
    B.setState(d.brain.state, d.brain.text, d.brain.last);
    B.setInner(d.inner);
    B.setDevices(d.devices ?? [], true);
    approvals(d.approvals);
    control(d.control);
    think(d.items.find((m) => m.id === d.thought));
    $("note").textContent = d.items.length ? "Katta nuqta bitta xotira. Bosib o‘qing." : "Xotira hozircha bo‘sh. ARES bilan gaplashsangiz, shu yerda to‘ladi.";
    loaded = true;
  }
  function think(m) {
    if (!m) return;
    thought = m.id;
    $("thought").textContent = m.title.replace(/^Kundalik: /, "");
    $("thought").hidden = false;
  }
  $("thought").onclick = () => B.show(thought);
  const control = (c) => dispatchEvent(new CustomEvent("ares:control", { detail: c }));

  // ---- RUXSAT: yurak sariq, "Ruxsat / Rad etish". Bir nechta bo'lsa — birin-ketin
  const skipped = new Set();
  let list = [];
  function approvals(l) {
    list = l ?? [];
    const a = list.find((x) => !skipped.has(x.id)), box = $("permit");
    box.hidden = !a;
    if (!a || box.dataset.id === a.id) return;
    box.dataset.id = a.id;
    const mk = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: cls ?? "" });
    const row = mk("div", "", "row"), msg = mk("p", "", "msg"), yes = mk("button", "Ruxsat", "yes"), no = mk("button", "Rad etish"), wait = mk("button", "Keyinroq", "plain");
    const send = async (body) => {
      yes.disabled = no.disabled = wait.disabled = true;
      try {
        const d = await get("/api/miya/approval", { id: a.id, ...body });
        say(body.later ? "Keyinroq" : body.ok ? "Ruxsat" : "Rad etildi", d.message);
        skipped.add(a.id);
        approvals(list);
      } catch (e) {
        yes.disabled = no.disabled = wait.disabled = false;
        msg.textContent = e.userText ?? "Yuborilmadi. Qayta bosing.";
      }
    };
    yes.onclick = () => send({ ok: true });
    no.onclick = () => send({ ok: false });
    wait.onclick = () => send({ later: true });
    row.append(yes, no);
    box.replaceChildren(mk("h2", a.title), mk("p", a.detail), row, wait, msg);
  }
  B.onHeart = () => dispatchEvent(new Event("ares:heart"));
  B.onDevice((key) => dispatchEvent(new CustomEvent("ares:device", { detail: key })));

  // ---- buyruq: Core'da bajariladi, javob SSE bilan keladi (aloqa uzilsa — so'rab olinadi)
  const waiting = new Map();
  let last = 0; // oxirgi buyruqning javobi ko'rsatiladi
  const early = new Map();
  const settle = (a) => {
    const w = waiting.get(a.id);
    if (!a.done) return void (w && last === a.id && B.partial(a.text)); // javob oqib chiqyapti
    if (!w) return void early.set(a.id, a);
    waiting.delete(a.id);
    a.ok ? w.ok(a) : w.no(Object.assign(new Error("bajarilmadi"), { userText: a.text }));
  };
  B.onAsk = async (q) => {
    say("Buyruq", q);
    const { id, paused, scene, text } = await get("/api/miya/ask", { q, ...(window.AresScenes ? { sahna: window.AresScenes.names ?? true } : {}) });
    if (scene) {
      if (text) say("Loyiha", text);
      return B.close(), { text: text ?? (scene === "miya" ? "Miya ochildi." : "Ochildi."), ids: [], quiet: true };
    }
    if (paused) say("Navbatda", "ARES to‘xtatilgan. Davom ettirish uchun yurakni bosing.");
    last = id;
    return new Promise((ok, no) => {
      waiting.set(id, { ok, no });
      if (early.has(id)) settle(early.get(id));
      const poll = async () => {
        if (!waiting.has(id)) return;
        const a = await get(`/api/miya/answer?id=${id}`).catch(() => null);
        if (a?.done) return settle({ ...a, id });
        setTimeout(poll, 8000);
      };
      setTimeout(poll, 8000);
    });
  };

  // ---- xotira kartasi: tahrirlash va o'chirish
  B.onCard = async (m, box) => {
    const r = await get(`/api/miya/item?id=${encodeURIComponent(m.id)}`).catch(() => null);
    if (!r || !box.isConnected || $("card").dataset.id !== m.id || (!r.edit && !r.remove)) return;
    const mk = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? "", className: cls ?? "" });
    const row = mk("div", "", "row"), msg = mk("p", "", "msg");
    msg.hidden = true;
    const fail = (e) => ((msg.hidden = false), (msg.textContent = e.userText ?? "Bajarilmadi. Qayta urinib ko‘ring."));
    if (r.edit) {
      const b = mk("button", "Tahrirlash");
      b.type = "button";
      b.onclick = () => {
        const f = document.createElement("form"), t = mk("input", "", "f"), x = mk("textarea", "", "f"), rr = mk("div", "", "row"), save = mk("button", "Saqlash"), no = mk("button", "Bekor qilish");
        t.value = r.title;
        t.setAttribute("aria-label", "Sarlavha");
        t.hidden = !r.title;
        x.value = r.text;
        x.setAttribute("aria-label", "Matn");
        no.type = "button";
        no.onclick = () => B.show(m.id);
        rr.append(save, no);
        f.append(t, x, rr, msg);
        f.onsubmit = async (e) => {
          e.preventDefault();
          save.disabled = true;
          try {
            await get("/api/miya/item", { id: m.id, title: t.value, text: x.value });
            say("Tuzatildi", t.value || x.value);
            B.close();
          } catch (e) {
            save.disabled = false;
            fail(e);
          }
        };
        box.replaceChildren(f);
        x.focus();
      };
      row.append(b);
    }
    if (r.remove) {
      const b = mk("button", "O‘chirish", "bad");
      b.type = "button";
      let sure = 0;
      b.onclick = async () => {
        if (!sure) {
          sure = setTimeout(() => ((sure = 0), (b.textContent = "O‘chirish")), 4000);
          return void (b.textContent = m.region === "chats" ? "Yozishma ham o‘chadi. Aniqmi?" : "Qaytmaydi. Aniqmi?");
        }
        b.disabled = true;
        try {
          await get("/api/miya/item/delete", { id: m.id });
          say("O‘chirildi", m.title);
          B.close();
        } catch (e) {
          b.disabled = false;
          fail(e);
        }
      };
      row.append(b);
    }
    box.append(row, msg);
  };

  const VIA = { bot: "Telegram", sayt: "Sayt chati", telefon: "Telefon" }, remote = { key: "", open: false, mute: false };
  const seen = new Map();
  const often = (k, ms) => {
    if (Date.now() - (seen.get(k) ?? 0) < ms) return true;
    seen.set(k, Date.now());
    return false;
  };
  const on = {
    thinking: (d) => B.setState("thinking", d.text, d.last),
    idle: (d) => B.setState("idle", "", d.last),
    error: (d) => B.setState("error", d.text, d.last),
    paused: (d) => B.setState("paused", "", d.last),
    approval: (d) => B.setState("approval", `Ruxsat kutmoqda: ${d.text}`, d.last),
    command: () => B.command(),
    // buyruq qayerdan keldi: impuls o'sha joydan miyaga boradi
    via: (d) => B.from(d.via === "bot" ? "bot" : d.via === "telefon" ? d.device : "field"),
    devices: (l) => (B.setDevices(l), dispatchEvent(new Event("ares:devices"))),
    device(d) {
      B.device(d.device, d.phase);
      say(d.phase === "error" ? "Bajarilmadi" : d.phase === "ok" ? "Bajarildi" : "Qurilmada", d.error ? `${d.label}: ${d.error}` : d.label, d.phase === "error");
      dispatchEvent(new Event("ares:devices"));
    },
    inner(d) {
      B.setInner(d);
      dispatchEvent(new CustomEvent("ares:control", { detail: { inner: d } }));
    },
    approvals,
    control,
    answer: settle,
    scene_open: (id) => window.AresScenes?.open(id),
    scene_work: (id) => window.AresScenes?.work?.(id),
    scene_changed: () => window.AresScenes && !often("scene", 700) && setTimeout(() => window.AresScenes.changed(), 750),
    // bot, sayt chati, telefon: javob shu yerda ham oqib chiqadi. Kartani yopsangiz, shu javob qayta ochilmaydi
    live(a) {
      if (a.done && a.via === "bot") B.reply("bot"); // javob botga qaytdi
      if (a.via === "miya" || waiting.size) return;
      const k = `${a.via}:${a.key}`;
      if (remote.key !== k) Object.assign(remote, { key: k, open: false, mute: false });
      if (remote.open && $("card").hidden) remote.mute = true;
      if (remote.mute || (!a.text && !a.done)) return;
      B.tell(`${VIA[a.via] ?? "ARES"}: «${a.q}»\n\n${a.text}`, a.ids, a.done);
      remote.open = !$("card").hidden && !$("card").dataset.id;
    },
    memory_add(m) {
      const old = B.has(m.id);
      keep(m);
      B.addMemory(m);
      if (!often("mem", 350)) say(old ? "Yangilandi" : "Keldi", m.title);
      if (m.id.startsWith("ong:")) think(m);
    },
    memory_delete: (ids) => ids.forEach((id) => B.removeMemory(id)),
    recall(ids) {
      const n = B.recall(ids);
      const names = ids.map((i) => titles.get(i)).filter(Boolean);
      if (n && names.length) say("O‘qidi", names[0] + (names.length > 1 ? ` va yana ${names.length - 1} ta` : ""));
    },
    skill: (id) => B.has(id) && !often(id, 3000) && (B.recall([id]), say("Ko‘nikma", titles.get(id) ?? "")),
    tool: () => B.tool(),
    flow(t) {
      const r = AGENT[t.agent];
      if (t.phase === "ok" && r && !often("t" + t.agent, 2500)) B.stream(r, "in", 2);
    },
    event(e) {
      const from = AGENT[e.from], to = AGENT[e.to];
      if (e.kind === "message_in") {
        if (e.chatId && !B.has(`contact:${e.chatId}`)) B.stream("chats", "in", 1);
        say("Xabar", e.text);
      } else if (e.kind === "delegate" && to) {
        if (!often("d" + e.to, 1500)) B.stream(to, "out", 2), say("Ishga tushdi", NAME[e.to] ?? e.to);
      } else if (e.kind === "agent_done" && from) {
        if (e.status !== "error" && !often("a" + e.from, 1500)) B.stream(from, "in", 3), say("Natija keldi", NAME[e.from] ?? e.from);
      } else if (e.kind === "task") say("Topshiriq", e.text);
      else if (e.kind === "result") B.pulse(), say("Javob", e.text);
      else if (e.kind === "error") say("Xato", e.text, true);
    },
  };

  try {
    await load();
  } catch (e) {
    if (e.message === "401") return;
    $("note").textContent = "Ma’lumot yuklanmadi. Qayta ulanyapman…";
  }
  const es = new EventSource("/api/miya/events");
  let cut = false;
  es.onopen = () => {
    if (cut) window.AresScenes?.changed();
    if (cut || !loaded) load().catch(() => {}); // uzilib qolgan paytdagi o'zgarishlar
    cut = false;
  };
  es.onerror = () => {
    if (!cut) B.setState("error", "Server bilan aloqa uzildi, qayta ulanyapman");
    cut = true;
    if (es.readyState === 2) get("/api/miya/control").then(() => setTimeout(() => location.reload(), 3000), () => {}); // 401 — kirish sahifasi
  };
  es.onmessage = (m) => {
    const { type, data } = JSON.parse(m.data);
    on[type]?.(data);
  };
}
