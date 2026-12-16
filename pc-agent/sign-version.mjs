// version.json ni ed25519 bilan imzolaydi (CI'da ishlatiladi).
// Private key: GitHub secret ARES_UPDATE_PRIVKEY (PKCS8 DER base64).
// Public key agent.cjs ichida (UPDATE_PUBKEY) — agent shu bilan tekshiradi.
// Ishlatish:  node pc-agent/sign-version.mjs version.json
import fs from "node:fs";
import crypto from "node:crypto";

const file = process.argv[2];
if (!file) throw new Error("version.json yo'li berilmadi");

const b64 = process.env.ARES_UPDATE_PRIVKEY;
if (!b64) {
  throw new Error(
    "ARES_UPDATE_PRIVKEY secret yo'q — version.json imzolanmadi.\n" +
      "GitHub → repo Settings → Secrets and variables → Actions → New repository secret:\n" +
      "  nomi:  ARES_UPDATE_PRIVKEY\n" +
      "  qiymati: ed25519 private key (PKCS8 DER base64).\n" +
      "Imzosiz version.json chiqarilsa, 1.6.9+ agentlar yangilanishni rad etadi (xavfsizlik)."
  );
}

const privateKey = crypto.createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type: "pkcs8" });
const v = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
const f = (x) => (x === undefined || x === null ? "" : String(x));
// MAYDON TARTIBI agent.cjs verifyUpdateSig bilan BIR XIL bo'lishi shart:
const msg = Buffer.from(
  ["ARES-UPDATE-v1", f(v.version), f(v.sha256), f(v.size), f(v.code_sha256), f(v.runtime_version), f(v.url), f(v.code_url)].join("\n"),
  "utf8"
);
v.sig = crypto.sign(null, msg, privateKey).toString("base64");

// o'zini-o'zi tekshirish (public key agent.cjs'dan olinadi)
const pub = (fs.readFileSync(new URL("./agent.cjs", import.meta.url), "utf8").match(/UPDATE_PUBKEY\s*=\s*"([^"]+)"/) || [])[1];
if (pub) {
  const ok = crypto.verify(null, msg, crypto.createPublicKey({ key: Buffer.from(pub, "base64"), format: "der", type: "spki" }), Buffer.from(v.sig, "base64"));
  if (!ok) throw new Error("Imzo agent.cjs'dagi UPDATE_PUBKEY bilan mos kelmadi — private/public key juft emas!");
}

fs.writeFileSync(file, JSON.stringify(v, null, 2));
console.log("version.json imzolandi (ed25519), sig =", v.sig.slice(0, 16) + "…");
