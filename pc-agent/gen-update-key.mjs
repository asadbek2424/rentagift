// Yangilanish imzosi uchun ed25519 kalit juftini yasaydi.
// Ishlatish:  node pc-agent/gen-update-key.mjs
//
// 1) Chiqqan PUBLIC key'ni  pc-agent/agent.cjs  ichidagi  UPDATE_PUBKEY = "..."  ga qo'ying.
// 2) Chiqqan PRIVATE key'ni GitHub → repo Settings → Secrets and variables → Actions →
//    New repository secret:  nomi  ARES_UPDATE_PRIVKEY,  qiymati — shu private key.
//
// MUHIM: private key'ni hech qayerga commit qilmang, hech kimga bermang. U faqat sizda qolsin.
// Agar kalitni almashtirmoqchi bo'lsangiz, oldin yangi public key'ni tarqating (agentlar yangilansin),
// keyin eski secret'ni o'chiring — aks holda eski agentlar yangilanishni qabul qila olmay qoladi.
import crypto from "node:crypto";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const pub = publicKey.export({ type: "spki", format: "der" }).toString("base64");
const priv = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");

// o'zini tekshirish
const msg = Buffer.from("ARES-UPDATE-v1 selftest");
const sig = crypto.sign(null, msg, privateKey);
const ok = crypto.verify(null, msg, publicKey, sig);

console.log("");
console.log("PUBLIC  (agent.cjs → UPDATE_PUBKEY):");
console.log("  " + pub);
console.log("");
console.log("PRIVATE (GitHub secret ARES_UPDATE_PRIVKEY) — maxfiy saqlang:");
console.log("  " + priv);
console.log("");
console.log("selftest:", ok ? "OK" : "XATO");
