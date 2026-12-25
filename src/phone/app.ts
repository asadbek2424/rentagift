/** Telefon ilovasining yangi versiyasi o'z serverimizdan: GitHub sekin ochiladigan internetda ham yangilansin. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ServerResponse } from "node:http";

const BASE = process.env.PHONE_RELEASE_BASE ?? "https://github.com/asadbek2424/rentagift/releases/download/phone-app";
const DIR = path.join(process.env.DATA_DIR ?? "/tmp", "phone-app");
type Meta = { versionCode: number; versionName: string; url: string; sha256: string; size: number };
let meta: { at: number; m: Meta } | null = null;
let loading: Promise<string> | null = null;

export async function appMeta(): Promise<Meta> {
  if (meta && Date.now() - meta.at < 60_000) return meta.m;
  const r = await fetch(`${BASE}/version.json`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`version.json ${r.status}`);
  const m = (await r.json()) as Meta;
  if (!/^[0-9a-f]{64}$/.test(m.sha256)) throw new Error("version.json noto'g'ri");
  meta = { at: Date.now(), m };
  void appFile(m).catch(() => {}); // telefon so'raguncha tayyorlab turamiz
  return m;
}

async function appFile(m: Meta): Promise<string> {
  const file = path.join(DIR, `${m.sha256}.apk`);
  if (fs.existsSync(file)) return file;
  return (loading ??= (async () => {
    const r = await fetch(`${BASE}/ares.apk`, { signal: AbortSignal.timeout(120_000) });
    if (!r.ok) throw new Error(`ares.apk ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    if (crypto.createHash("sha256").update(b).digest("hex") !== m.sha256) throw new Error("ares.apk xeshi mos emas");
    fs.mkdirSync(DIR, { recursive: true });
    for (const f of fs.readdirSync(DIR)) if (/^[0-9a-f]{64}\.apk(\.tmp)?$/.test(f)) fs.unlinkSync(path.join(DIR, f)); // faqat eski nusxalar
    fs.writeFileSync(`${file}.tmp`, b);
    fs.renameSync(`${file}.tmp`, file);
    return file;
  })().finally(() => (loading = null)));
}

/** Range bilan: uzilgan joyidan davom etadi */
export async function sendApp(sha: string, range: string | undefined, res: ServerResponse) {
  const m = await appMeta();
  if (sha !== m.sha256) return void res.writeHead(404).end();
  const file = await appFile(m);
  const size = fs.statSync(file).size;
  const from = Number(/^bytes=(\d+)-$/.exec(range ?? "")?.[1] ?? 0);
  if (from >= size) return void res.writeHead(416, { "content-range": `bytes */${size}` }).end();
  res.writeHead(from ? 206 : 200, {
    "content-type": "application/vnd.android.package-archive",
    "content-length": String(size - from),
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    ...(from ? { "content-range": `bytes ${from}-${size - 1}/${size}` } : {}),
  });
  const s = fs.createReadStream(file, { start: from });
  s.on("error", () => res.destroy());
  res.on("close", () => s.destroy());
  s.pipe(res);
}
