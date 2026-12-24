/**
 * MIYA ↔ ARES. Har bir harakat serverdagi haqiqiy hodisadan keladi, o'zidan-o'zi "o'ynab" turadigan oqim yo'q:
 *  - yangi yoki o'zgargan yozuv        → fazodan bo'lagiga uchib kiradi, nuqta yonadi
 *  - ARES yozuvni o'qidi (WS "miya")   → nuqtadan nur miya ustuni orqali yurakka oqadi
 *  - bo'lim ishga tushdi / natija keldi → bo'lakka / bo'lakdan oqim
 *  - ARES o'ylayapti                    → yurak tez uradi
 */
const AGENT = { telegram: "chats", social: "chats", business: "chats", research: "facts", memory: "facts", browser: "facts", critic: "facts", security: "facts", data: "files", developer: "files", studio: "files", stickers: "files", computer: "files", secretary: "tasks", planner: "tasks", phone: "skills", pc: "skills", devops: "skills", ops: "skills", cs2: "skills" };
const NAME = { telegram: "Telegram", research: "Internet", memory: "Xotira", browser: "Brauzer", data: "Tahlil", developer: "Kod", computer: "Server", secretary: "Eslatma", planner: "Reja", critic: "Tekshiruv", security: "Xavfsizlik", studio: "Studio", stickers: "Stiker", social: "Kanallar", business: "Biznes", pc: "Kompyuter", devops: "Deploy", ops: "Monitor", cs2: "CS2" };
const $ = (i) => document.getElementById(i);

async function get(url, body) {
  const r = await fetch(url, body ? { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin", cache: "no-store" });
  if (r.status === 401) {
    gate("Miyani ko‘rish uchun ARES’ga kiring.");
    throw new Error("401");
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error ?? r.status), { userText: d.error });
  return d;
}
function gate(text) {
  $("gate").querySelector("p").textContent = text;
  $("gate").hidden = false;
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
  let since = null, thought = null, first = true;
  const keep = (m) => titles.set(m.id, m.title);

  async function load() {
    const d = await get("/api/miya");
    since = d.now;
    d.items.sort((a, b) => (a.date < b.date ? -1 : 1)); // sig'masa — eng eskisi almashadi
    d.items.forEach(keep);
    B.setMemories(d.items);
    B.setState(d.state);
    think(d.items.find((m) => m.id === d.thought));
    $("note").textContent = d.items.length ? "Katta nuqta bitta xotira. Bosib o‘qing." : "Xotira hozircha bo‘sh. ARES bilan gaplashsangiz, shu yerda to‘ladi.";
  }
  function think(m) {
    if (!m) return;
    thought = m.id;
    $("thought").textContent = m.title.replace(/^O'y: /, "");
    $("thought").hidden = false;
  }
  $("thought").onclick = () => B.show(thought);

  // Yangi yozuvlar: hodisadan keyin faqat o'zgarganlari so'raladi
  let timer = 0, busy = false, again = false;
  const refresh = (ms = 900) => {
    if (!since) return;
    clearTimeout(timer);
    timer = setTimeout(pull, ms);
  };
  async function pull() {
    if (busy) return void (again = true);
    busy = true;
    try {
      const d = await get(`/api/miya?since=${encodeURIComponent(since)}`);
      since = d.now;
      d.items.slice(0, 12).forEach((m, i) =>
        setTimeout(() => {
          const old = B.has(m.id);
          keep(m);
          B.addMemory(m);
          if (i < 3) say(old ? "Yangilandi" : "Keldi", m.title);
          if (m.id.startsWith("ong:")) think(m);
        }, i * 260)
      );
      d.items.slice(12).forEach((m) => (keep(m), B.addMemory(m)));
    } catch (e) {
      console.warn("miya:", e.message);
    } finally {
      busy = false;
      if (again) (again = false), refresh();
    }
  }

  B.onAsk = async (q) => {
    say("Savol", q);
    return get("/api/miya/ask", { q });
  };

  // Holat: qaysidir agent o'ylayotgan bo'lsa — yurak tez uradi
  const active = new Map();
  let errAt = 0;
  const state = () => {
    const now = Date.now();
    for (const [k, t] of active) if (now - t > 15 * 60e3) active.delete(k); // tugash xabari yo'qolgan bo'lsa
    B.setState(now - errAt < 5000 ? "error" : active.size ? "thinking" : "idle");
  };
  const seen = new Map();
  const often = (k, ms) => {
    if (Date.now() - (seen.get(k) ?? 0) < ms) return true;
    seen.set(k, Date.now());
    return false;
  };

  const on = {
    miya({ ids }) {
      const n = B.recall(ids);
      const names = ids.map((i) => titles.get(i)).filter(Boolean);
      if (n && names.length) say("O‘qidi", names[0] + (names.length > 1 ? ` va yana ${names.length - 1} ta` : ""));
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
      if (e.kind === "error") {
        errAt = Date.now();
        say("Xato", e.text, true);
        setTimeout(state, 5100);
      }
      state();
      refresh();
    },
    scene(s) {
      if (s.type !== "ai_thinking") return;
      s.active ? active.set(s.agent, Date.now()) : active.delete(s.agent);
      state();
      if (!s.active) refresh();
    },
    tool(t) {
      const r = AGENT[t.agent];
      if (t.phase === "ok") {
        if (r && !often("t" + t.agent, 2500)) B.stream(r, "in", 2);
        refresh(1500);
      }
    },
    graph(g) {
      const id = g.op === "pulse" && g.path.find((x) => x.startsWith("skill:"));
      if (id && B.has(id) && !often(id, 3000)) B.recall([id]), say("Ko‘nikma", titles.get(id) ?? "");
    },
    chat() {},
  };

  let wait = 1000;
  function connect() {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => {
      wait = 1000;
      active.clear();
      if (first) first = false;
      else load().catch(() => {}); // uzilib qolgan paytdagi o'zgarishlar
    };
    ws.onmessage = (m) => {
      let d;
      try {
        d = JSON.parse(m.data);
      } catch {
        return;
      }
      const p = d.event ?? d[d.type];
      if (p) on[d.type]?.(p);
    };
    ws.onclose = () => {
      setTimeout(connect, wait);
      wait = Math.min(wait * 1.7, 20000);
    };
  }

  try {
    await load();
  } catch (e) {
    if (e.message === "401") return;
    $("note").textContent = "Ma’lumot yuklanmadi. Sahifani yangilang.";
    say("Xato", "ARES serveri javob bermadi", true);
  }
  connect();
  addEventListener("visibilitychange", () => document.visibilityState === "visible" && refresh(200));
}
