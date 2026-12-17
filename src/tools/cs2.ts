/**
 * CS2 Highlights AI tool'lari (1-bosqich). Kalitlar faqat Railway Variables'da — bu yerda faqat bor/yo'qligi ko'rinadi.
 * Demo tahlili va video yozish (CS Demo Manager, HLAE, FFmpeg) egasining kompyuterida — 2-bosqich, egasi dasturlarni
 * rasmiy manbadan o'rnatishga ruxsat bergandan keyin.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { Bot } from "grammy";
import { z } from "zod";
import { CS2_ENV, checkMatches, envState, loadState, markMatch, postCs2, scoreMoment, type Moment } from "../cs2/cs2.js";
import { getRooms } from "../rooms.js";

const ok = (o: unknown) => ({ content: [{ type: "text" as const, text: typeof o === "string" ? o : JSON.stringify(o, null, 1) }] });

export function createCs2Server(bot: Bot) {
  return createSdkMcpServer({
    name: "cs2",
    version: "1.0.0",
    tools: [
      tool("cs2_status", "CS2 agenti holati: qaysi sozlamalar bor/yo'q (faqat nomlari), Telegram kanal, matchlar ro'yxati (yangi / bajarilgan).", {}, async () => {
        const [st, rooms] = await Promise.all([loadState(), getRooms()]);
        const env = envState();
        return ok({
          settings: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v ? "bor" : `YO'Q — ${CS2_ENV[k as keyof typeof CS2_ENV]}`])),
          channel: rooms.cs2 ? rooms.cs2.title : "ulanmagan (/cs2kanal yoki /kanal)",
          checked_at: st.checked_at,
          matches_new: st.matches.filter((m) => m.status === "new").map((m) => ({ code: m.code, found_at: m.found_at })),
          matches_done: st.matches.filter((m) => m.status !== "new").length,
          stage: "1-bosqich: yangi matchni aniqlash, lahzalarga ball, hisobot kanali. Demo tahlili va video — egasining kompyuterida (2-bosqich, dasturlar hali o'rnatilmagan).",
        });
      }),
      tool("cs2_check_matches", "Rasmiy Steam Web API orqali yangi CS2 matchlarini tekshirish (match sharing code). Topilganlar ro'yxatga 'new' bo'lib qo'shiladi.", {}, async () => {
        const r = await checkMatches();
        return ok(r);
      }),
      tool(
        "cs2_mark_match",
        "Matchni bajarildi (done) yoki o'tkazib yuborildi (skipped) deb belgilash — bir match ikki marta ishlanmasin.",
        { code: z.string().regex(/^CSGO(-[A-Za-z0-9]{5}){5}$/), status: z.enum(["done", "skipped"]), note: z.string().max(300).optional() },
        async ({ code, status, note }) => ok((await markMatch(code, status, note)) ? `Belgilandi: ${code} → ${status}` : "Bu kod ro'yxatda yo'q")
      ),
      tool(
        "cs2_score_moments",
        "Lahzalarga ball (egasining jadvali: ACE 10, 1v3+ clutch 9, 4K 8, 1v2 clutch 7, 3K 6, noscope/wallbang/tutun orqali +2, raund yutildi +1). Faqat DEMODAN olingan ma'lumotni ber. Eng yuqori 5–8 tasini qaytaradi.",
        {
          moments: z
            .array(
              z.object({
                round: z.number().int().min(1),
                time: z.string().max(20).optional(),
                kills: z.number().int().min(0).max(5),
                clutch_vs: z.number().int().min(0).max(5).optional(),
                clutch_won: z.boolean().optional(),
                noscope: z.number().int().min(0).max(5).optional(),
                wallbang: z.number().int().min(0).max(5).optional(),
                through_smoke: z.number().int().min(0).max(5).optional(),
                round_won: z.boolean().optional(),
                what: z.string().max(200).optional(),
              })
            )
            .max(60),
          top: z.number().int().min(1).max(8).optional(),
        },
        async ({ moments, top }) => {
          const scored = (moments as Moment[]).map((m) => ({ ...m, score: scoreMoment(m) })).filter((m) => m.score > 0).sort((a, b) => b.score - a.score);
          const pick = scored.slice(0, top ?? 8);
          return ok({ picked: pick, total_scored: scored.length, few: pick.length < 5 ? "Yaxshi lahza kam — bir nechta matchni birlashtirishni taklif qil" : null });
        }
      ),
      tool("cs2_post_report", "Match hisobotini egasining maxfiy CS2 kanaliga (bo'lmasa — shaxsiy chatga) yuborish. HTML (<b>, <i>, <code>). Raqamlar faqat demodan.", { html: z.string().min(1).max(3800) }, async ({ html }) => {
        try {
          return ok(`Yuborildi: ${await postCs2(bot, html)}`);
        } catch (e: any) {
          return ok(`Yuborib bo'lmadi: ${String(e?.message ?? e).slice(0, 200)}`);
        }
      }),
    ],
  });
}
