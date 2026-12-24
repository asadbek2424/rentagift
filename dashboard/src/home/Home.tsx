import { useEffect, useRef, useState } from "react";
import { ControlBar } from "../ui/Control";
import { GraphCard } from "../ui/GraphUi";
import { Icon } from "../ui/Icon";
import { IC } from "../ui/icons";
import { closeChat, getChat, openChat } from "../lib/chat";
import { isDemo } from "../lib/api";
import { useStore } from "../lib/store";
import { HeartPanel } from "./HeartPanel";
import { MARKUP } from "../miya/markup";
import "../miya/brain.css";

/**
 * ARES BOSH SAHIFASI — 3D miya (src/miya). Bo'limlar (navbat, chat, studio…) uning ustida ochiladi.
 * Sahna bitta va React'dan tashqarida: element bir marta yaratiladi, qayta chizishlar unga tegmaydi.
 */
let root: HTMLElement | null = null;
let started = false;
function brainRoot() {
  if (root) return root;
  root = document.createElement("main");
  root.id = "miya";
  root.innerHTML = MARKUP;
  return root;
}
const fail = (text: string) => {
  const el = document.getElementById("load");
  if (el) el.textContent = text;
};
/** Geometriya (1,3 MB) va 3D kod faqat kirilgandan keyin yuklanadi */
function startBrain() {
  if (started) return;
  started = true;
  const s = document.createElement("script");
  s.src = "/miya/models.js?v=1";
  s.onload = () =>
    // @ts-expect-error — oddiy JS modul
    void import("../miya/brain.js").catch((e) => {
      console.error("miya:", e);
      fail("3D miya ochilmadi. Brauzeringiz WebGL ni qo'llamayotgan bo'lishi mumkin. Menyu ishlayveradi.");
    });
  s.onerror = () => fail("Miya yuklanmadi. Internetni tekshirib, sahifani yangilang.");
  document.head.append(s);
}

/** Shu qurilmadan chiqish: serverda sessiya o'chiriladi, cookie tozalanadi */
async function logout() {
  if (!confirm("Bu qurilmadan chiqasizmi?")) return;
  await fetch("/api/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
  location.reload();
}

export function Home() {
  const host = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [heart, setHeart] = useState(false);
  const link = useStore((s) => s.link);
  const queue = useStore((s) => s.snapshot?.telegram.queue?.total ?? 0);
  const covered = useStore((s) => Boolean(s.studio || s.stickersOpen || s.command || s.workflows));

  useEffect(() => {
    const el = brainRoot();
    host.current!.append(el);
    const btn = el.querySelector("#menu")!;
    const toggle = () => {
      (el.querySelector("#card") as HTMLElement).hidden = true; // ochiq xotira kartasi bo'lim ostida qolib ketmasin
      setHeart(false);
      setMenu((m) => !m);
    };
    btn.addEventListener("click", toggle);
    const beat = () => (setMenu(false), setHeart((h) => !h));
    const stat = el.querySelector("#stat")!;
    stat.addEventListener("click", beat);
    window.addEventListener("ares:heart", beat);
    return () => {
      stat.removeEventListener("click", beat);
      window.removeEventListener("ares:heart", beat);
      btn.removeEventListener("click", toggle);
      el.remove();
    };
  }, []);
  useEffect(() => {
    if (link === "live" || link === "demo") startBrain();
  }, [link]);
  // To'liq ekranli bo'lim ochiq paytda miya chizilmaydi — telefon qizimaydi
  useEffect(() => {
    (window as any).__miyaPaused = covered;
  }, [covered]);
  useEffect(() => {
    const btn = brainRoot().querySelector("#menu")!;
    const b = btn.querySelector("b")!;
    btn.setAttribute("aria-expanded", String(menu));
    b.hidden = !queue;
    b.textContent = String(queue);
  }, [menu, queue]);
  useEffect(() => {
    if (!menu) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    const out = (e: PointerEvent) => !(e.target as Element).closest(".home-sheet, #menu") && setMenu(false);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", out, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", out, true);
    };
  }, [menu]);

  return (
    <>
      <div ref={host} />
      <Menu open={menu} close={() => setMenu(false)} />
      {heart && <HeartPanel close={() => setHeart(false)} />}
      <GraphCard />
    </>
  );
}

function Menu({ open, close }: { open: boolean; close: () => void }) {
  const tg = useStore((s) => s.snapshot?.telegram);
  const studio = useStore((s) => s.snapshot?.studio);
  const drawer = useStore((s) => s.drawer);
  useEffect(() => {
    if (drawer) close(); // bo'lim ochilsa menyu yopiladi
  }, [drawer]);
  const go = (h: string) => {
    close();
    location.hash = h;
  };
  return (
    <div className="home-sheet" hidden={!open}>
      <div className="home-stats">
        <span>
          <b>{tg?.received ?? "—"}</b>Bugun keldi
        </span>
        <span>
          <b>{tg?.replies ?? "—"}</b>AI javob
        </span>
        <span>
          <b>{tg?.queue?.total ?? "—"}</b>Navbatda
        </span>
      </div>
      <ControlBar>
        <button className="tab" onClick={() => go("#command")} title="ARES Command Center: agentlar va holat">
          <Icon path="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" size={18} />
          Command
        </button>
        <button className="tab" onClick={() => go("#workflows")} title="Workflows — avtomatlashtirish">
          <Icon path={IC.bolt} size={18} />
          Workflow
        </button>
        <button
          className="tab"
          onClick={() => {
            close();
            if (getChat().open && !getChat().minimized) closeChat();
            else void openChat();
          }}
          title="ARES Neural Chat"
        >
          <Icon path={IC.chat} size={18} />
          Chat
        </button>
        <button className="tab" onClick={() => go("#studio/dashboard")} title="Stick War Video Studio">
          <Icon path={IC.clapper} size={18} />
          Studio{(studio?.awaiting ?? 0) > 0 ? <b className="count">{studio!.awaiting}</b> : null}
        </button>
        <button className="tab" onClick={() => go("#stickers")} title="Sticker Studio">
          <Icon path={IC.smile} size={18} />
          Stiker
        </button>
        {!isDemo() && (
          <button className="tab" onClick={() => void logout()} title="Bu qurilmadan chiqish">
            <Icon path={IC.logout} size={18} />
            Chiqish
          </button>
        )}
      </ControlBar>
    </div>
  );
}
