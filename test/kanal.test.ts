import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const { mediaLinks } = await import("../src/media/download.js");
const { songOf, prepare } = await import("../src/media/music.js");

test("havolalar matndan ajratiladi, begona sayt olinmaydi", () => {
  assert.deepEqual(mediaLinks("mana https://vm.tiktok.com/ZM1abc/ va https://youtu.be/abc?si=1. zo'r"), ["https://vm.tiktok.com/ZM1abc/", "https://youtu.be/abc?si=1"]);
  assert.deepEqual(mediaLinks("instagram.com/reel/XYZ/"), ["https://instagram.com/reel/XYZ/"]);
  for (const t of ["https://evil.com/a", "https://tiktok.com.evil.com/a", "http://127.0.0.1/x", "salom", "https://evil.com/tiktok.com/x", "a@tiktok.com/x"]) assert.deepEqual(mediaLinks(t), [], t);
});

test("musiqa nomi: o'zgarmaydi, faqat reklama olinadi", () => {
  const f = (title?: string, performer?: string, file_name?: string) => songOf({ title, performer, file_name });
  assert.deepEqual(f("Yomg'ir", "Yulduz Usmonova"), { title: "Yomg'ir", artist: "Yulduz Usmonova" });
  assert.deepEqual(f("Yomg'ir (@uzmusic)", "t.me/uzmusic"), { title: "Yomg'ir", artist: "" });
  assert.deepEqual(f("Sevgi [muzofon.com] 320 kbps", "@kanal"), { title: "Sevgi", artist: "" });
  assert.deepEqual(f(undefined, undefined, "Ozoda_-_Oshiqman.mp3"), { title: "Oshiqman", artist: "Ozoda" });
  assert.deepEqual(f("Track 01", "Unknown", "audio_2024-12-01.mp3"), { title: "", artist: "" });
  assert.deepEqual(f("Shahzoda - Hayot", "Shahzoda"), { title: "Shahzoda - Hayot", artist: "" });
  assert.deepEqual(f("Ночь", "Би-2"), { title: "Ночь", artist: "Би-2" });
  assert.equal(f("Part 2 (Remix)").title, "Part 2 (Remix)");
});

test("tayyor fayl: nom, kanal nomi, muqova; mp3 qayta siqilmaydi", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "mz-"));
  const src = path.join(d, "a.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=440:d=2", "-b:a", "192k", "-metadata", "artist=Boshqa", "-metadata", "comment=@reklama", src]);
  const md5 = (f: string) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a", "-c", "copy", "-f", "md5", "-"]).toString();
  const p = await prepare(src, d, { title: "Yomg'ir <&>", artist: "" }, "Ares musiqa");
  const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", p.file]).toString());
  assert.equal(j.format.tags.title, "Yomg'ir <&>");
  assert.equal(j.format.tags.artist, "Ares musiqa");
  assert.equal(JSON.stringify(j.format.tags).includes("reklama"), false);
  assert.ok(j.streams.some((s: any) => s.disposition?.attached_pic));
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", p.file, "-map", "0:v", "-c", "copy", "-update", "1", "/tmp/muq.jpg"]);
  assert.equal(md5(src), md5(p.file));
  assert.ok(fs.statSync(p.thumb).size < 200_000);
  fs.rmSync(d, { recursive: true });
});

const { rank, named, windows } = await import("../src/media/find.js");
test("qidiruvdan aynan shu qo'shiq olinadi, boshqasi yuborilmaydi", () => {
  const x = (title: string, by: string, duration = 200) => ({ url: `https://youtu.be/${encodeURIComponent(title)}`, title, by, duration });
  const s = { title: "Yomg'ir", artist: "Yulduz Usmonova" };
  assert.equal(rank([x("Yulduz Usmonova - Yomgʻir (Remix)", "DJ"), x("Yulduz Usmonova - Yomg‘ir", "Yulduz Usmonova"), x("Yomg'ir", "Boshqa odam")], s)[0]?.title, "Yulduz Usmonova - Yomg‘ir");
  assert.equal(rank([x("Yulduz Usmonova - Dunyo", "Yulduz Usmonova"), x("Yomg'ir", "Boshqa odam"), x("Yulduz Usmonova - Yomg'ir", "a", 30)], s).length, 0);
  assert.equal(rank([x("Imagine Dragons - Believer (Official Video)", "ImagineDragons")], { title: "Believer (feat. Lil Wayne)", artist: "Imagine Dragons" })[0]?.duration, 200);
  assert.equal(rank([x("Би-2 — Ночь", "Би-2")], { title: "Ночь", artist: "Би-2" })[0]?.by, "Би-2");
});
test("«original sound» qo'shiq nomi emas", () => {
  assert.equal(named({ track: "original sound - ali", artist: "ali" }), null);
  assert.equal(named({ track: "оригинальный звук", artist: "x" }), null);
  assert.equal(named({ track: "", artist: "" }), null);
  assert.deepEqual(named({ track: "Lehanga", artist: "Jass Manak" }), { title: "Lehanga", artist: "Jass Manak" });
});

test("kirill va lotin nomlari bir xil, begona qo'shiq kirmaydi", () => {
  const x = (title: string, by: string) => ({ url: "https://youtu.be/a", title, by, duration: 200 });
  assert.equal(rank([x("Юлдуз Усмонова - Ёмғир", "Юлдуз Усмонова")], { title: "Yomg'ir", artist: "Yulduz Usmanova" }).length, 1);
  assert.equal(rank([x("Шахзода - Ҳаёт", "x")], { title: "Hayot", artist: "Shahzoda" }).length, 1);
  assert.equal(rank([x("Ali - Bahor", "Ali")], { title: "Hayot", artist: "Shahzoda" }).length, 0);
  assert.equal(rank([x("Ozoda - Oshiqman", "Ozoda")], { title: "Ozoda Oshiqman", artist: "" }).length, 1);
});
test("bo'laklar video ichida qoladi, kamida ikkita", () => {
  for (const d of [3, 7, 9, 12, 15, 16, 30, 61, 300]) {
    const w = windows(d);
    assert.ok(w.length >= 2, String(d));
    for (const c of w) assert.ok(c.at >= 0 && c.len <= 12 && c.at + c.len <= d + 0.02, `${d}: ${JSON.stringify(c)}`);
  }
});
