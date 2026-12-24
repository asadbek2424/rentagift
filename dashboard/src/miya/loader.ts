/** Miyani yuklash: foiz ko'rinadi, aloqa uzilsa o'zi qayta urinadi, baribir bo'lmasa — «Qayta urinish» tugmasi */
const STALL = 12_000; // shuncha vaqt bitta bayt ham kelmasa — uzilgan
const TRIES = 4;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const box = () => document.getElementById("load");
const say = (t: string) => void (box() && (box()!.textContent = t));

function giveUp(text: string) {
  const el = box();
  if (!el) return;
  const b = document.createElement("button");
  b.textContent = "Qayta urinish";
  b.onclick = () => location.reload();
  const p = document.createElement("p");
  p.textContent = text;
  const w = document.createElement("div");
  w.append(p, b);
  el.replaceChildren(w);
}

async function download(url: string, onPart: (share: number) => void): Promise<string> {
  const stop = new AbortController();
  let timer = window.setTimeout(() => stop.abort(), STALL);
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const total = Number(r.headers.get("x-raw-size")) || 1_300_000;
    const dec = new TextDecoder();
    const rd = r.body.getReader();
    let got = 0, out = "";
    for (;;) {
      const { done, value } = await rd.read();
      if (done) return out + dec.decode();
      clearTimeout(timer);
      timer = window.setTimeout(() => stop.abort(), STALL);
      got += value.length;
      out += dec.decode(value, { stream: true });
      onPart(Math.min(1, got / total));
    }
  } finally {
    clearTimeout(timer);
  }
}

async function models() {
  for (let i = 1; ; i++) {
    try {
      const t = await download("/miya/models.js?v=1", (x) => say(`Miya yuklanmoqda… ${Math.round(x * 100)}%`));
      (window as any).BRAIN_MODELS = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
      return;
    } catch (e) {
      console.warn("miya geometriyasi:", e);
      if (i >= TRIES) throw e;
      say("Internet sekin. Qayta ulanyapman…");
      await wait(1000 * i);
    }
  }
}

export async function loadBrain() {
  const slow = window.setTimeout(() => giveUp("Miya juda uzoq yuklanyapti. Internet sekin bo'lishi mumkin."), 120_000);
  let geo = false;
  // brain.js geometriyani o'zi kutadi (top-level await) — kod va geometriya bir vaqtda yuklanadi
  (window as any).MIYA_GEO = models().then(() => ((geo = true), say("Miya tayyorlanmoqda…")));
  try {
    // @ts-expect-error — oddiy JS modul
    const code = import("./brain.js");
    await (window as any).MIYA_GEO;
    await code;
  } catch (e) {
    console.error("miya:", e);
    const net = !geo || /import|fetch|module/i.test(String((e as Error)?.message));
    giveUp(net ? "Miya yuklanmadi. Internetni tekshiring." : "3D miya ochilmadi. Brauzeringiz 3D rasmni qo'llamayotgan bo'lishi mumkin. Menyu ishlayveradi.");
  } finally {
    clearTimeout(slow);
  }
}
