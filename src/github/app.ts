/**
 * GITHUB — bir nechta akkaunt, kodga tegmasdan ulash.
 *
 *  1) /github_setup — bir martalik havola: ARES GitHub App'ni MANIFEST orqali o'zi yaratadi (GitHub'da bitta "Create" tugmasi).
 *     App ID, private key va webhook siri GitHub'dan avtomatik olinadi va bazada SHIFRLANGAN holda saqlanadi.
 *  2) /github_add — o'rnatish havolasi (state bilan). Istalgan GitHub akkaunt/organization'ga o'rnatasiz, repolarni tanlaysiz.
 *     GitHub setup sahifasiga qaytaradi → state tekshiriladi → akkaunt ulanadi. Token kiritilmaydi, cheklov yo'q.
 *  3) Webhook (/github/webhook) — X-Hub-Signature-256 HMAC tekshiriladi. State'siz kelgan o'rnatish (begona) faollashmaydi:
 *     egasidan Telegram'da tasdiq so'raladi.
 *  4) Har bir akkaunt uchun 1 soatlik installation token (JWT RS256 → /app/installations/{id}/access_tokens), keshlanadi.
 *  Muqobil: /github_token — fine-grained token (faqat shaxsiy chatda, xabar o'chiriladi, shifrlab saqlanadi).
 */
import crypto from "node:crypto";
import { InlineKeyboard, type Bot } from "grammy";
import { sql, kvGet, kvSet } from "../db.js";
import { open, seal, secretboxReady } from "../security/secretbox.js";
import { audit } from "../security/audit.js";
import { page, publicBase, setGithubWebhook } from "../server.js";
import { emitEvent } from "../events.js";
import { observe } from "../neural/graph.js";

type AppConf = { id: number; slug: string; name: string; owner: string; client_id: string; pem: string; webhook_secret: string; created_at: string };
const UA = "ARES-GitHub";
let bot: Bot | null = null;
let OWNER = 0;

export async function migrateGithub() {
  await sql(`
    CREATE TABLE IF NOT EXISTS github_accounts (
      login            TEXT PRIMARY KEY,
      installation_id  BIGINT,
      account_type     TEXT,
      kind             TEXT NOT NULL DEFAULT 'app',   -- app | token
      token_enc        TEXT,
      repos            JSONB NOT NULL DEFAULT '[]',
      verified         BOOLEAN NOT NULL DEFAULT false,
      active           BOOLEAN NOT NULL DEFAULT true,
      added_at         TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

// ---------------------------------------------------------------- App sozlamasi (shifrlangan)
async function appConf(): Promise<AppConf | null> {
  const c = await kvGet<{ enc: string } | null>("gh_app", null);
  if (!c) return null;
  try {
    return JSON.parse(open(c.enc));
  } catch {
    return null;
  }
}
export const appReady = async () => Boolean(await appConf());

function appJwt(c: AppConf) {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: String(c.id) })}`;
  return `${data}.${crypto.createSign("RSA-SHA256").update(data).sign(c.pem, "base64url")}`;
}

export async function gh(token: string, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": UA, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const j = text ? JSON.parse(text) : {};
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${j.message ?? text.slice(0, 200)}`);
  return j;
}

const tokenCache = new Map<string, { token: string; exp: number }>();
/** Akkaunt uchun API tokeni: App — 1 soatlik installation token (kesh), yoki shifrlangan fine-grained token */
export async function tokenFor(login: string): Promise<string> {
  const c = tokenCache.get(login);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const [a] = await sql(`SELECT * FROM github_accounts WHERE lower(login)=lower($1) AND active AND verified`, [login]);
  if (!a) throw new Error(`@${login} ulanmagan (yoki tasdiqlanmagan). /github_list`);
  if (a.kind === "token") return open(a.token_enc);
  const app = await appConf();
  if (!app) throw new Error("GitHub App sozlanmagan (/github_setup)");
  const j = await gh(appJwt(app), "POST", `/app/installations/${a.installation_id}/access_tokens`);
  tokenCache.set(login, { token: j.token, exp: Date.parse(j.expires_at) });
  return j.token;
}

async function refreshRepos(login: string): Promise<string[]> {
  const [a] = await sql(`SELECT kind FROM github_accounts WHERE login=$1`, [login]);
  const t = await tokenFor(login);
  const names: string[] = [];
  if (a?.kind === "token") {
    for (let p = 1; p <= 5; p++) {
      const list = await gh(t, "GET", `/user/repos?per_page=100&page=${p}&affiliation=owner,organization_member`);
      names.push(...list.map((r: any) => r.full_name));
      if (list.length < 100) break;
    }
  } else {
    for (let p = 1; p <= 5; p++) {
      const j = await gh(t, "GET", `/installation/repositories?per_page=100&page=${p}`);
      names.push(...j.repositories.map((r: any) => r.full_name));
      if (j.repositories.length < 100) break;
    }
  }
  await sql(`UPDATE github_accounts SET repos=$2 WHERE login=$1`, [login, JSON.stringify(names)]);
  void observe({
    nodes: [{ id: `github:${login}`, type: "project", label: `GitHub @${login}`, parent: "agent:developer" }, ...names.slice(0, 30).map((n) => ({ id: `repo:${n}`, type: "project" as const, label: n, parent: `github:${login}` }))],
    edges: [["agent:developer", `github:${login}`, "github"], ...names.slice(0, 30).map((n) => [`github:${login}`, `repo:${n}`, "repo"] as [string, string, string])],
  }).catch(() => {});
  return names;
}

export async function listAccounts() {
  return sql(`SELECT login, kind, account_type, repos, verified, active, added_at FROM github_accounts WHERE active ORDER BY added_at`);
}

/** "@akk/repo" yoki "akk/repo" → { login, repo } (akkaunt ulangan va repo ruxsat etilgan bo'lishi shart) */
export async function resolveRepo(spec: string): Promise<{ login: string; owner: string; repo: string; full: string }> {
  const m = /^@?([\w.-]+)\/([\w.-]+)$/.exec(spec.trim());
  if (!m) throw new Error(`Repo formati: @akkaunt/repo (${spec})`);
  const [, owner, repo] = m;
  const accs = await sql(`SELECT login, repos FROM github_accounts WHERE active AND verified`);
  for (const a of accs) {
    const hit = (a.repos as string[]).find((r) => r.toLowerCase() === `${owner}/${repo}`.toLowerCase());
    if (hit) return { login: a.login, owner: hit.split("/")[0], repo: hit.split("/")[1], full: hit };
  }
  // ro'yxat eskirgan bo'lishi mumkin — yangilab qayta urinish
  for (const a of accs) {
    const names = await refreshRepos(a.login).catch(() => [] as string[]);
    const hit = names.find((r) => r.toLowerCase() === `${owner}/${repo}`.toLowerCase());
    if (hit) return { login: a.login, owner: hit.split("/")[0], repo: hit.split("/")[1], full: hit };
  }
  throw new Error(`${owner}/${repo} ulangan akkauntlarda topilmadi (yoki App'ga ruxsat berilmagan). /github_list`);
}

// ---------------------------------------------------------------- bir martalik state'lar
async function newState(kind: string, ttlMin: number) {
  const s = crypto.randomBytes(18).toString("base64url");
  await kvSet(`gh_state_${s}`, { kind, exp: Date.now() + ttlMin * 60_000 });
  return s;
}
async function takeState(s: string, kind: string) {
  if (!/^[\w-]{10,60}$/.test(s)) return false;
  const v = await kvGet<{ kind: string; exp: number } | null>(`gh_state_${s}`, null);
  await kvSet(`gh_state_${s}`, null);
  return Boolean(v && v.kind === kind && v.exp > Date.now());
}

const html = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<body style="background:#02030a;color:#e8f1ff;font:16px/1.6 system-ui;display:grid;place-items:center;min-height:100vh;margin:0"><div style="max-width:520px;padding:24px;text-align:center">${body}</div></body>`;
const send = (res: any, code: number, h: string) => (res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }), res.end(h));
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

async function notify(text: string, kb?: InlineKeyboard) {
  await bot?.api.sendMessage(OWNER, text, { parse_mode: "HTML", reply_markup: kb, link_preview_options: { is_disabled: true } }).catch(() => {});
}

async function activate(installationId: number, verified: boolean) {
  const app = await appConf();
  if (!app) throw new Error("App sozlanmagan");
  const inst = await gh(appJwt(app), "GET", `/app/installations/${installationId}`);
  const login = inst.account.login as string;
  await sql(
    `INSERT INTO github_accounts (login, installation_id, account_type, kind, verified, active) VALUES ($1,$2,$3,'app',$4,true)
     ON CONFLICT (login) DO UPDATE SET installation_id=EXCLUDED.installation_id, account_type=EXCLUDED.account_type, kind='app', verified=github_accounts.verified OR EXCLUDED.verified, active=true`,
    [login, installationId, inst.account.type, verified]
  );
  return login;
}

// ---------------------------------------------------------------- HTTP: manifest, setup, webhook
export function registerGithubHttp() {
  // 1) /github/setup?s=... → GitHub'ga App manifesti bilan avtomatik forma
  page("GET", "/github/setup", async ({ res, query }) => {
    const s = String(query.get("s") ?? "");
    const v = await kvGet<{ kind: string; exp: number } | null>(`gh_state_${s}`, null);
    if (!v || v.kind !== "setup" || v.exp < Date.now()) return send(res, 410, html("ARES", "Havola eskirgan. Telegram'da qayta <b>/github_setup</b> yozing."));
    const base = publicBase()!;
    // Bu sahifa forma bilan GitHub'ga yuboradi — umumiy CSP (form-action 'self') faqat shu sahifa uchun GitHub'ga kengaytiriladi
    res.setHeader(
      "content-security-policy",
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self' https://github.com https://*.github.com; base-uri 'none'; frame-ancestors 'none'"
    );
    const manifest = {
      name: `ARES-${crypto.randomBytes(3).toString("hex")}`,
      url: base,
      hook_attributes: { url: `${base}/github/webhook`, active: true },
      redirect_url: `${base}/github/manifest`,
      setup_url: `${base}/github/installed`,
      setup_on_update: true,
      public: true, // boshqa akkauntlaringizga ham o'rnatish uchun (begona o'rnatishlar faollashmaydi)
      default_permissions: { contents: "write", pull_requests: "write", metadata: "read", statuses: "read", checks: "read", deployments: "read" },
      default_events: [],
    };
    send(
      res,
      200,
      html(
        "ARES — GitHub App",
        `<h2>ARES GitHub App</h2><p>GitHub'ga o'tasiz va <b>Create GitHub App</b> tugmasini bosasiz. Kalitlar avtomatik olinadi va shifrlab saqlanadi.</p>
<form id="f" method="post" action="https://github.com/settings/apps/new?state=${esc(s)}"><input type="hidden" name="manifest" value="${esc(JSON.stringify(manifest))}">
<button style="padding:12px 22px;border-radius:12px;border:0;background:#2f81f7;color:#fff;font-size:16px;cursor:pointer">GitHub'da davom etish →</button></form>`
      )
    );
  });

  // 2) GitHub manifest'dan qaytdi: code → App kalitlari
  page("GET", "/github/manifest", async ({ res, query }) => {
    const code = String(query.get("code") ?? "");
    if (!(await takeState(String(query.get("state") ?? ""), "setup")) || !/^[\w-]{10,100}$/.test(code)) return send(res, 400, html("ARES", "Havola yaroqsiz yoki eskirgan. /github_setup ni qayta bosing."));
    try {
      const r = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, { method: "POST", headers: { accept: "application/vnd.github+json", "user-agent": UA } });
      const j: any = await r.json();
      if (!r.ok) throw new Error(j.message ?? `HTTP ${r.status}`);
      const conf: AppConf = { id: j.id, slug: j.slug, name: j.name, owner: j.owner?.login ?? "", client_id: j.client_id, pem: j.pem, webhook_secret: j.webhook_secret, created_at: new Date().toISOString() };
      await kvSet("gh_app", { enc: seal(JSON.stringify(conf)) });
      audit("auth", "GitHub App yaratildi", { target: conf.slug, decision: "egasi" });
      await notify(`✅ <b>GitHub App yaratildi:</b> ${esc(conf.name)}\n\nEndi akkaunt ulang: /github_add`);
      send(res, 200, html("ARES", `<h2>✅ App yaratildi</h2><p>${esc(conf.name)}</p><p>Telegram'ga qayting va <b>/github_add</b> yozing.</p>`));
    } catch (e: any) {
      send(res, 500, html("ARES", `❌ Xato: ${esc(String(e.message))}`));
    }
  });

  // 3) O'rnatish tugadi (setup_url): state — /github_add'dan bo'lsa, akkaunt darhol tasdiqlangan
  page("GET", "/github/installed", async ({ res, query }) => {
    const id = Number(query.get("installation_id"));
    const okState = await takeState(String(query.get("state") ?? ""), "install");
    if (!id) return send(res, 400, html("ARES", "installation_id yo'q"));
    try {
      const login = await activate(id, okState);
      if (okState) {
        const repos = await refreshRepos(login);
        audit("auth", "GitHub akkaunt ulandi", { target: `@${login}`, decision: "egasi (/github_add)", detail: `${repos.length} repo` });
        void emitEvent("result", "developer", "core", `GitHub @${login} ulandi — ${repos.length} repo`);
        await notify(`✅ <b>@${esc(login)}</b> ulandi — ${repos.length} ta repo.\n${repos.slice(0, 12).map((r) => `• ${esc(r)}`).join("\n")}`);
        send(res, 200, html("ARES", `<h2>✅ @${esc(login)} ulandi</h2><p>${repos.length} ta repo. Telegram'ga qayting.</p>`));
      } else {
        await askVerify(login);
        send(res, 200, html("ARES", "O'rnatildi. Faollashtirish uchun Telegram'da tasdiqlang."));
      }
    } catch (e: any) {
      send(res, 500, html("ARES", `❌ ${esc(String(e.message))}`));
    }
  });

  // 4) Webhook — HMAC imzosi majburiy
  setGithubWebhook(async (raw, headers) => {
    const app = await appConf();
    if (!app) return 404;
    const sig = String(headers["x-hub-signature-256"] ?? "");
    const want = "sha256=" + crypto.createHmac("sha256", app.webhook_secret).update(raw).digest("hex");
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) {
      audit("policy", "GitHub webhook imzosi noto'g'ri — rad etildi", { decision: "rad etildi" });
      return 401;
    }
    const ev = String(headers["x-github-event"] ?? "");
    const data = JSON.parse(raw.toString("utf8"));
    if (ev === "installation") {
      const login = data.installation?.account?.login as string;
      if (data.action === "created") {
        const [had] = await sql(`SELECT verified FROM github_accounts WHERE login=$1`, [login]);
        if (!had) {
          await activate(data.installation.id, false);
          await askVerify(login);
        }
      } else if (data.action === "deleted") {
        await sql(`UPDATE github_accounts SET active=false WHERE login=$1 AND kind='app'`, [login]);
        tokenCache.delete(login);
        await notify(`⚠️ <b>@${esc(login)}</b> uzildi (GitHub'da App o'chirildi).`);
      }
    } else if (ev === "installation_repositories") {
      const login = data.installation?.account?.login as string;
      const [a] = await sql(`SELECT verified FROM github_accounts WHERE login=$1 AND active`, [login]);
      if (a?.verified) await refreshRepos(login).catch(() => {});
    }
    return 200;
  });
}

async function askVerify(login: string) {
  const [a] = await sql(`SELECT verified FROM github_accounts WHERE login=$1`, [login]);
  if (a?.verified) return;
  await notify(
    `❓ GitHub'da ARES App <b>@${esc(login)}</b> akkauntiga o'rnatildi, lekin /github_add havolasi orqali emas.\nBu sizmisiz? Tasdiqlamaguningizcha bu akkaunt ishlatilmaydi.`,
    new InlineKeyboard().text("✅ Ha, ulash", `gh:ok:${login}`).text("❌ Yo'q", `gh:no:${login}`)
  );
}

// ---------------------------------------------------------------- Telegram buyruqlari (faqat egasi, shaxsiy chat)
export function registerGithubBot(b: Bot, ownerId: number, opts: { setDefault: (spec: string) => Promise<void>; getDefault: () => Promise<string | null> }) {
  bot = b;
  OWNER = ownerId;
  const own = (ctx: any) => ctx.from?.id === ownerId && ctx.chat?.type === "private";

  b.command("github_setup", async (ctx) => {
    if (!own(ctx)) return;
    if (!secretboxReady()) return ctx.reply("❌ Avval Railway'ga STUDIO_SECRET (kamida 32 belgi) qo'ying — App kaliti shu bilan shifrlanadi.");
    const base = publicBase();
    if (!base) return ctx.reply("❌ PUBLIC_URL yo'q (masalan https://repoly.pro).");
    if (await appReady()) return ctx.reply("✅ GitHub App allaqachon sozlangan. Akkaunt ulash: /github_add");
    const s = await newState("setup", 30);
    await ctx.reply("🔧 GitHub App yaratish (30 daqiqa amal qiladi, bir marta):", { reply_markup: new InlineKeyboard().url("GitHub App yaratish →", `${base}/github/setup?s=${s}`) });
  });

  b.command("github_add", async (ctx) => {
    if (!own(ctx)) return;
    const app = await appConf();
    if (!app) return ctx.reply("Avval /github_setup — ARES GitHub App'ni yaratamiz (bir marta).");
    const s = await newState("install", 30);
    await ctx.reply(
      "🔗 Yangi GitHub akkaunt ulash:\n1) Havolani oching\n2) Akkaunt yoki organization'ni tanlang\n3) Repolarni belgilang (All yoki tanlanganlar) → Install\n\nHavola 30 daqiqa, bir marta ishlaydi. Boshqa akkauntga o'tish uchun GitHub'da o'sha akkauntga kiring.",
      { reply_markup: new InlineKeyboard().url("GitHub'ga o'rnatish →", `https://github.com/apps/${app.slug}/installations/new?state=${s}`) }
    );
  });

  b.command("github_list", async (ctx) => {
    if (!own(ctx)) return;
    const list = await listAccounts();
    const def = await opts.getDefault();
    if (!list.length) return ctx.reply("Hali akkaunt ulanmagan. /github_setup → /github_add");
    await ctx.reply(
      list.map((a: any) => `${a.verified ? "✅" : "⏳"} @${a.login} (${a.kind === "token" ? "token" : "App"}) — ${(a.repos as string[]).length} repo`).join("\n") + `\n\nAsosiy repo: ${def ?? "yo'q (/default akk/repo)"}`
    );
  });

  b.command("repos", async (ctx) => {
    if (!own(ctx)) return;
    const login = ctx.match.trim().replace(/^@/, "");
    if (!login) return ctx.reply("Format: /repos akkaunt");
    try {
      const names = await refreshRepos(login);
      await ctx.reply(names.length ? names.map((n) => `• ${n}`).join("\n").slice(0, 3900) : "Repo yo'q (App'ga ruxsat bermagansiz).");
    } catch (e: any) {
      await ctx.reply(`❌ ${e.message}`);
    }
  });

  b.command("github_remove", async (ctx) => {
    if (!own(ctx)) return;
    const login = ctx.match.trim().replace(/^@/, "");
    const r = await sql(`UPDATE github_accounts SET active=false, token_enc=NULL WHERE lower(login)=lower($1) RETURNING login, kind`, [login]);
    tokenCache.delete(login);
    if (!r.length) return ctx.reply("Topilmadi. /github_list");
    audit("auth", "GitHub akkaunt uzildi", { target: `@${login}`, decision: "egasi" });
    await ctx.reply(`✅ @${r[0].login} uzildi.${r[0].kind === "app" ? "\nGitHub'dan ham olib tashlash: Settings → Applications → Installed GitHub Apps → Uninstall." : " Token o'chirildi — GitHub'da ham bekor qiling."}`);
  });

  b.command("default", async (ctx) => {
    if (!own(ctx)) return;
    const spec = ctx.match.trim();
    if (!spec) return ctx.reply(`Asosiy repo: ${(await opts.getDefault()) ?? "yo'q"}\nO'rnatish: /default akkaunt/repo`);
    try {
      const r = await resolveRepo(spec);
      await opts.setDefault(r.full);
      await ctx.reply(`✅ Asosiy repo: ${r.full}`);
    } catch (e: any) {
      await ctx.reply(`❌ ${e.message}`);
    }
  });

  // Muqobil: fine-grained token (faqat shaxsiy chatda; xabar darhol o'chiriladi)
  b.command("github_token", async (ctx) => {
    if (!own(ctx)) return;
    const tok = ctx.match.trim();
    await ctx.deleteMessage().catch(() => {});
    if (!tok) return ctx.reply("Format: /github_token github_pat_… (faqat kerakli repolarga ruxsatli fine-grained token). Xabaringiz darhol o'chiriladi.");
    if (!secretboxReady()) return ctx.reply("❌ STUDIO_SECRET (32+ belgi) yo'q — tokenni shifrlab bo'lmaydi.");
    if (!/^(github_pat_|ghp_)[\w]{20,}$/.test(tok)) return ctx.reply("❌ Token formati noto'g'ri.");
    try {
      const me = await gh(tok, "GET", "/user");
      await sql(
        `INSERT INTO github_accounts (login, kind, token_enc, account_type, verified, active) VALUES ($1,'token',$2,$3,true,true)
         ON CONFLICT (login) DO UPDATE SET kind='token', token_enc=EXCLUDED.token_enc, verified=true, active=true`,
        [me.login, seal(tok), me.type]
      );
      tokenCache.delete(me.login);
      const repos = await refreshRepos(me.login);
      audit("auth", "GitHub token ulandi", { target: `@${me.login}`, decision: "egasi", detail: `${repos.length} repo` });
      await ctx.reply(`✅ @${me.login} token orqali ulandi — ${repos.length} repo. Xabaringiz o'chirildi.`);
    } catch (e: any) {
      await ctx.reply(`❌ Token ishlamadi: ${e.message}`);
    }
  });

  b.callbackQuery(/^gh:(ok|no):([\w.-]+)$/, async (ctx) => {
    if (ctx.from.id !== ownerId) return ctx.answerCallbackQuery();
    const [, a, login] = ctx.match!;
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (a === "ok") {
      await sql(`UPDATE github_accounts SET verified=true WHERE login=$1`, [login]);
      const repos = await refreshRepos(login).catch(() => []);
      audit("auth", "GitHub akkaunt tasdiqlandi", { target: `@${login}`, decision: "egasi" });
      await ctx.reply(`✅ @${login} ulandi — ${repos.length} repo.`);
    } else {
      await sql(`UPDATE github_accounts SET active=false WHERE login=$1`, [login]);
      audit("policy", "Begona GitHub o'rnatish rad etildi", { target: `@${login}`, decision: "egasi" });
      await ctx.reply(`❌ @${login} rad etildi va ishlatilmaydi. GitHub'da App'ni o'chirib qo'yish tavsiya etiladi.`);
    }
  });
}
