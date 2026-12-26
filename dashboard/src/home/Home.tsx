import { useEffect, useRef, useState } from "react";
import { ControlBar } from "../ui/Control";
import { GraphCard } from "../ui/GraphUi";
import { Icon } from "../ui/Icon";
import { IC } from "../ui/icons";
import { closeChat, getChat, openChat } from "../lib/chat";
import { isDemo } from "../lib/api";
import { useStore } from "../lib/store";
import { DevicePanel } from "./DevicePanel";
import { HeartPanel } from "./HeartPanel";
import { MARKUP } from "../miya/markup";
import "../miya/brain.css";
import { loadBrain } from "../miya/loader";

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
/** Geometriya va 3D kod faqat kirilgandan keyin yuklanadi */
function startBrain() {
  if (started) return;
  started = true;
  void loadBrain();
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
  const [dev, setDev] = useState<string | null>(null); // qurilmalar paneli: "" — ro'yxat, "add" — qo'shish, yoki qurilma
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
      setDev(null);
      setMenu((m) => !m);
    };
    btn.addEventListener("click", toggle);
    const beat = () => (setMenu(false), setDev(null), setHeart((h) => !h));
    const device = (e: Event) => (setMenu(false), setHeart(false), setDev((e as CustomEvent<string>).detail));
    window.addEventListener("ares:device", device);
    const stat = el.querySelector("#stat")!;
    stat.addEventListener("click", beat);
    window.addEventListener("ares:heart", beat);
    return () => {
      stat.removeEventListener("click", beat);
      window.removeEventListener("ares:heart", beat);
      window.removeEventListener("ares:device", device);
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
      {dev !== null && <DevicePanel focus={dev} close={() => setDev(null)} />}
      {heart && <HeartPanel close={() => setHeart(false)} />}
      <GraphCard />
    </>
  );
}

/** Yangi sahnalar yoqilganmi (sinovda) — brain.js ham shuni o'qiydi */
const newLook = () => {
  try {
    return localStorage.getItem("sahna") === "1";
  } catch {
    return false;
  }
};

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
        <button className="tab" onClick={() => location.assign(`/?sahna=${newLook() ? 0 : 1}`)} title="Galaktika va boshqa sahnalar (sinovda)">
          <Icon path="M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 12c0-5 6-8 11-6M21 12c0 5-6 8-11 6" size={18} />
          {newLook() ? "Eski ko'rinish" : "Yangi ko'rinish"}
        </button>
        <button className="tab" onClick={() => (close(), window.dispatchEvent(new CustomEvent("ares:device", { detail: "" })))} title="Bot, kompyuter va telefonlar">
          <Icon path="M3 5h13v9H3zM1 17h15M18 9h4v11h-4z" size={18} />
          Qurilmalar
        </button>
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
