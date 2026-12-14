import { useEffect, useRef } from "react";
import { coreScreen } from "../../scene/coreScreen";
import { getChat } from "../../lib/chat";

/**
 * Chat ochiq: koinot qorong'ilashadi (yadro atrofi yorug' qoladi) va ARES Core'dan chat oynasiga energiya tolasi tushadi.
 * Tolaning doimiy yumshoq oqimi — uslub. Yorqin zarrachalar — faqat real hodisalarda:
 *   fx.up   — server xabarni qabul qildi → zarracha chatdan yadroga
 *   fx.down — javobning birinchi bo'lagi/yakuni keldi → zarracha yadrodan chatga
 *   oqim    — javob yozilayotgan paytda (real delta'lar) — tola bo'ylab pastga zarrachalar
 */
const STRANDS = 16;

export function ChatFiber() {
  const cv = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = cv.current!;
    const g = c.getContext("2d")!;
    let raf = 0;
    let dim = 0;
    const t0 = performance.now();
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = innerWidth * dpr;
      c.height = innerHeight * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const point = (ax: number, ay: number, bx: number, by: number, k: number, wob: number, t: number, i: number) => {
      // kubik egri: yadrodan pastga, chat tepasiga; o'rtada to'lqinlanadi, uchlarida yig'iladi
      const y = ay + (by - ay) * k;
      const env = Math.sin(Math.PI * k) * (1 - k * 0.35);
      const x = ax + (bx - ax) * k * k * (3 - 2 * k) + Math.sin(k * 7 + t * 1.6 + i * 0.9) * wob * env + Math.sin(k * 13 - t * 2.3 + i) * wob * 0.35 * env;
      return [x, y] as const;
    };

    const draw = () => {
      const now = performance.now();
      const t = (now - t0) / 1000;
      const W = innerWidth;
      const H = innerHeight;
      g.clearRect(0, 0, W, H);
      dim = Math.min(1, dim + 0.06);
      const panel = document.getElementById("ares-chat")?.getBoundingClientRect();
      const cx = coreScreen.x;
      const cy = coreScreen.y;

      // 1) koinotni qorong'ilash — yadro atrofi ochiq qoladi
      g.globalCompositeOperation = "source-over";
      g.fillStyle = `rgba(1,3,10,${0.48 * dim})`;
      g.fillRect(0, 0, W, H);
      if (coreScreen.visible) {
        g.globalCompositeOperation = "destination-out";
        const r = 230 * coreScreen.scale;
        const hole = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        hole.addColorStop(0, "rgba(0,0,0,0.95)");
        hole.addColorStop(0.55, "rgba(0,0,0,0.5)");
        hole.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = hole;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.fill();
      }

      if (panel && coreScreen.visible && panel.top > cy + 30) {
        const bx = panel.left + panel.width / 2;
        const by = panel.top + 2;
        const ay = cy + 14;
        const s = getChat();
        const last = [...s.messages].reverse().find((m) => m.role === "assistant");
        const streaming = !!last?.live;
        const working = last?.status === "running" || last?.status === "queued";
        g.globalCompositeOperation = "lighter";

        // 2) tolalar
        for (let i = 0; i < STRANDS; i++) {
          const main = i === 0;
          const wob = main ? 7 : 8 + (i % 5) * 6;
          g.beginPath();
          for (let k = 0; k <= 1.0001; k += 0.02) {
            const [x, y] = point(cx, ay, bx + (main ? 0 : (i - STRANDS / 2) * 3), by, k, wob, t, i);
            if (k === 0) g.moveTo(x, y);
            else g.lineTo(x, y);
          }
          const a = (main ? 0.95 : 0.2 + (i % 4) * 0.07) * (working ? 1.2 : 1);
          g.strokeStyle = main ? `rgba(190,235,255,${a})` : i % 3 ? `rgba(70,150,255,${a})` : `rgba(140,205,255,${a})`;
          g.lineWidth = main ? 3 : i % 3 ? 1.1 : 1.6;
          g.shadowColor = "#3d9bff";
          g.shadowBlur = main ? 22 : 8;
          g.stroke();
        }
        g.shadowBlur = 0;

        const comet = (k: number, size: number, alpha: number, i = 0) => {
          const [x, y] = point(cx, ay, bx, by, Math.min(1, Math.max(0, k)), 6, t, i);
          const gr = g.createRadialGradient(x, y, 0, x, y, size);
          gr.addColorStop(0, `rgba(235,248,255,${alpha})`);
          gr.addColorStop(0.35, `rgba(120,200,255,${alpha * 0.6})`);
          gr.addColorStop(1, "rgba(40,120,255,0)");
          g.fillStyle = gr;
          g.beginPath();
          g.arc(x, y, size, 0, Math.PI * 2);
          g.fill();
        };

        // 3) yumshoq doimiy oqim (uslub)
        for (let j = 0; j < 6; j++) comet((t * 0.22 + j / 6) % 1, 3, 0.35, j);
        // 4) real hodisalar
        const up = (now - s.fx.up) / 750;
        if (up >= 0 && up <= 1) comet(1 - up, 16, 1);
        const down = (now - s.fx.down) / 900;
        if (down >= 0 && down <= 1) comet(down, 16, 1);
        if (streaming) for (let j = 0; j < 4; j++) comet((t * 0.9 + j / 4) % 1, 7, 0.85, j + 3);

        // 5) chat "rozetka"si — tola ulangan joy
        const sock = g.createRadialGradient(bx, by, 0, bx, by, 70);
        sock.addColorStop(0, `rgba(160,220,255,${working ? 0.75 : 0.5})`);
        sock.addColorStop(1, "rgba(40,120,255,0)");
        g.fillStyle = sock;
        g.beginPath();
        g.ellipse(bx, by, 90, 18, 0, 0, Math.PI * 2);
        g.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={cv} className="nchat-fiber" aria-hidden />;
}
