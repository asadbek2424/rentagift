import test from "node:test";
import assert from "node:assert/strict";
import { uzNumber, uzOrdinal, uzSpeech } from "../src/jarvis/uzspeech.js";

test("sonlar so'z bilan", () => {
  assert.equal(uzNumber(0), "nol");
  assert.equal(uzNumber(7), "yetti");
  assert.equal(uzNumber(25), "yigirma besh");
  assert.equal(uzNumber(100), "yuz");
  assert.equal(uzNumber(125), "yuz yigirma besh");
  assert.equal(uzNumber(1000), "ming");
  assert.equal(uzNumber(2025), "ikki ming yigirma besh");
  assert.equal(uzNumber(12500), "o'n ikki ming besh yuz");
  assert.equal(uzNumber(1_000_000), "bir million");
  assert.equal(uzNumber(12_850_000), "o'n ikki million sakkiz yuz ellik ming");
  assert.equal(uzOrdinal(1), "birinchi");
  assert.equal(uzOrdinal(2), "ikkinchi");
  assert.equal(uzOrdinal(25), "yigirma beshinchi");
  assert.equal(uzOrdinal(10), "o'ninchi");
});

test("matn: vaqt, pul, foiz, sana", () => {
  assert.equal(uzSpeech("Dollar kursi 12 850 so'm."), "Dollar kursi o'n ikki ming sakkiz yuz ellik so'm.");
  assert.equal(uzSpeech("Budilnik 07:30 ga qo'yildi"), "Budilnik yetti o'ttiz ga qo'yildi");
  assert.equal(uzSpeech("Soat 9:05 da"), "Soat to'qqiz nol besh da");
  assert.equal(uzSpeech("Narx $25"), "Narx yigirma besh dollar");
  assert.equal(uzSpeech("Batareya 85%"), "Batareya sakson besh foiz");
  assert.equal(uzSpeech("25-dekabr"), "yigirma beshinchi dekabr");
  assert.equal(uzSpeech("Harorat 12,5 daraja"), "Harorat o'n ikki butun besh daraja");
  assert.equal(uzSpeech("O‘zbekiston"), "O'zbekiston");
});
