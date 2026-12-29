/** /stop — bot, sayt va hamma qurilmadagi ish darhol to'xtaydi. Bitta joydan: botda, miyada, chatda, telefonda va «hammasini to'xtat» gapida */
import { stopMedia } from "../media/channels.js";
import { audit } from "../security/audit.js";
import { pcCancelAll } from "../pc/hub.js";
import { phoneCancelAll } from "../phone/hub.js";

type Core = { stopAll(keep?: boolean): number };
export function stopEverything(core: Core, via: string): { jobs: number; devices: string[]; text: string } {
  const devices = [...pcCancelAll(), ...phoneCancelAll()]; // avval qurilma: u yerdagi amal bir lahza ham davom etmasin
  const jobs = core.stopAll(true) + stopMedia();
  audit("control", "STOP: hamma ish to'xtatildi", { decision: `${jobs} ta ish`, detail: `${via}${devices.length ? ` · ${devices.join(", ")}` : ""}` });
  const text = jobs || devices.length ? `⏹ Hammasi to'xtadi${jobs ? `: ${jobs} ta ish` : ""}.${devices.length ? ` Qurilmada ham to'xtatildi: ${devices.join(", ")}.` : ""}${jobs ? "\nOxirgisini davom ettirish: /davom" : ""}` : "Hozir ish yo'q edi.";
  return { jobs, devices, text };
}
const STOP = /^(ares[,!]?\s+)?(((hammasini|hamma\s+(ishni|narsani)|barchasini|hammasi|barcha\s+ishni|ishni)\s+)?(to'xta(t|tgin|ting|tib\s+qo'y)?|bekor\s+qil)|stop|стоп)[\s.!]*$/i;
/** «Hammasini to'xtat» — navbatga qo'yilmaydi, darhol bajariladi */
export const isStop = (t: string) => STOP.test(t.replace(/[‘’ʻʼ`´]/g, "'").trim());
