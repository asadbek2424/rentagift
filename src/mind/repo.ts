/**
 * ARES ONG — o'zini rivojlantirish: Developer AI ARES'ning o'z kodini ISHLAB TURGAN serverda emas,
 * workspace/ares-src dagi nusxada o'zgartiradi va GitHub'da PR ochadi. Egasi ko'rib merge qiladi → Railway deploy.
 *  - GITHUB_TOKEN faqat shu server kodida ishlatiladi: agent jarayoniga berilmaydi, .git/config'ga yozilmaydi
 *    (har git chaqiruvida bir martalik http.extraHeader), tool natijasida ko'rinmaydi.
 *  - /app (ishlab turgan kod) hech qachon o'zgartirilmaydi.
 *  - PR'da .env, kalit fayllari yoki token ko'rinishidagi qatorlar bo'lsa — ochilmaydi.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { audit } from "../security/audit.js";

const run = promisify(execFile);
export const REPO = process.env.GITHUB_REPO ?? "asadbek2424/rentagift";
const BASE = process.env.GITHUB_BASE ?? "main";
const token = () => process.env.GITHUB_TOKEN?.trim() || "";
export const repoReady = () => Boolean(token());

const srcDir = (workspace: string) => path.join(workspace, "ares-src");
const authArgs = () => ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token()}`).toString("base64")}`];
const scrub = (s: string) => (token() ? s.split(token()).join("[token]") : s).replace(/Authorization: Basic [A-Za-z0-9+/=]+/g, "Authorization: [yashirildi]");

async function git(cwd: string, args: string[], auth = false) {
  try {
    const r = await run("git", [...(auth ? authArgs() : []), "-c", "user.name=ARES", "-c", "user.email=ares@users.noreply.github.com", ...args], {
      cwd,
      timeout: 180_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: "0" },
    });
    return scrub(`${r.stdout}${r.stderr}`).trim();
  } catch (e: any) {
    throw new Error(scrub(String(e?.stderr || e?.message || e)).slice(0, 600));
  }
}

const SECRET_FILE = /(^|\/)(\.env(\..*)?|id_rsa.*|.*\.(pem|key)|\.npmrc)$/i;
const SECRET_LINE = /(sk-ant-[\w-]{10,}|\b\d{8,}:[\w-]{30,}\b|ghp_[A-Za-z0-9]{20,}|github_pat_[\w]{20,}|postgres(ql)?:\/\/[^\s"']+:[^\s"']+@)/;
let prsToday = { day: "", n: 0 };
const MAX_PR_PER_DAY = Number(process.env.MIND_MAX_PR_PER_DAY ?? 2);

export function createRepoServer(workspace: string) {
  const dir = srcDir(workspace);
  return createSdkMcpServer({
    name: "repo",
    version: "1.0.0",
    tools: [
      tool(
        "repo_sync",
        "ARES'ning o'z kodining toza nusxasini workspace/ares-src ga oladi (GitHub, asosiy branch). O'zini yaxshilashdan OLDIN chaqir. " +
          "Keyin faqat shu papkadagi fayllarni o'zgartir — ishlab turgan /app ga tegma.",
        {},
        async () => {
          if (!repoReady()) return { content: [{ type: "text", text: "❌ GITHUB_TOKEN o'rnatilmagan — egasi Railway Variables'ga qo'yishi kerak." }], isError: true };
          try {
            if (!fs.existsSync(path.join(dir, ".git"))) {
              fs.mkdirSync(workspace, { recursive: true });
              await git(workspace, ["clone", "--depth", "50", process.env.GITHUB_CLONE_URL ?? `https://github.com/${REPO}.git`, "ares-src"], true);
            } else {
              await git(dir, ["fetch", "--depth", "50", "origin", BASE], true);
              await git(dir, ["checkout", "-B", BASE, `origin/${BASE}`]);
              await git(dir, ["reset", "--hard", `origin/${BASE}`]);
              await git(dir, ["clean", "-fd", "-e", "node_modules"]);
            }
            const head = await git(dir, ["log", "--oneline", "-1"]);
            return { content: [{ type: "text", text: `✅ Kod nusxasi tayyor: workspace/ares-src (${BASE}: ${head})` }] };
          } catch (e: any) {
            return { content: [{ type: "text", text: `❌ ${e.message}` }], isError: true };
          }
        }
      ),
      tool(
        "repo_open_pr",
        "workspace/ares-src dagi o'zgarishlarni yangi branch'ga commit qilib, GitHub'da PR ochadi (egasi ko'rib merge qiladi). " +
          "title — qisqa sarlavha, body — nima o'zgardi va nega (o'zbekcha), branch — qisqa nom (masalan fix-studio-retry).",
        { title: z.string().min(5).max(120), body: z.string().min(10).max(6000), branch: z.string().regex(/^[a-z0-9][a-z0-9-]{2,40}$/) },
        async ({ title, body, branch }) => {
          if (!repoReady()) return { content: [{ type: "text", text: "❌ GITHUB_TOKEN o'rnatilmagan." }], isError: true };
          if (!fs.existsSync(path.join(dir, ".git"))) return { content: [{ type: "text", text: "❌ Avval repo_sync chaqir." }], isError: true };
          const day = new Date().toISOString().slice(0, 10);
          if (prsToday.day !== day) prsToday = { day, n: 0 };
          if (prsToday.n >= MAX_PR_PER_DAY) return { content: [{ type: "text", text: `❌ Bugungi PR chegarasi (${MAX_PR_PER_DAY}) tugadi.` }], isError: true };
          try {
            const files = (await git(dir, ["status", "--porcelain"])).split("\n").filter(Boolean).map((l) => l.slice(3).trim());
            if (!files.length) return { content: [{ type: "text", text: "❌ O'zgarish yo'q." }], isError: true };
            const bad = files.find((f) => SECRET_FILE.test(f) || f.startsWith("node_modules"));
            if (bad) return { content: [{ type: "text", text: `❌ Bu fayl PR'ga kirmaydi: ${bad}` }], isError: true };
            await git(dir, ["add", "-A"]);
            const diff = await git(dir, ["diff", "--cached"]);
            if (SECRET_LINE.test(diff)) return { content: [{ type: "text", text: "❌ O'zgarishlarda kalit/token ko'rinishidagi qator bor — PR ochilmadi." }], isError: true };
            const br = `ares/${branch}-${Date.now().toString(36)}`;
            await git(dir, ["checkout", "-b", br]);
            await git(dir, ["commit", "-m", `${title}\n\nARES ONG tomonidan taklif qilingan.`]);
            await git(dir, ["push", "origin", br], true);
            const r = await fetch(`https://api.github.com/repos/${REPO}/pulls`, {
              method: "POST",
              headers: { authorization: `Bearer ${token()}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "ARES" },
              body: JSON.stringify({ title: `[ARES] ${title}`, head: br, base: BASE, body: `${body}\n\n---\n🤖 ARES ONG taklifi. Merge qilishdan oldin ko'rib chiqing.` }),
            });
            const j: any = await r.json().catch(() => ({}));
            await git(dir, ["checkout", BASE]).catch(() => "");
            if (!r.ok) return { content: [{ type: "text", text: `❌ GitHub: ${scrub(String(j?.message ?? r.status))}` }], isError: true };
            prsToday.n++;
            audit("task", "ARES o'zini rivojlantirish: PR ochildi", { target: j.html_url, detail: `${title} · ${files.length} fayl` });
            return { content: [{ type: "text", text: `✅ PR ochildi: ${j.html_url} (${files.length} fayl). Egasi ko'rib merge qiladi.` }] };
          } catch (e: any) {
            await git(dir, ["checkout", BASE]).catch(() => "");
            return { content: [{ type: "text", text: `❌ ${e.message}` }], isError: true };
          }
        }
      ),
    ],
  });
}
