import type { EventKind } from "../lib/store";

export const KIND_LABEL: Record<EventKind, string> = {
  message_in: "Xabar keldi",
  reply: "Javob",
  notify: "Sizga yetkazildi",
  spam: "Spam",
  task: "Topshiriq",
  delegate: "Taqsimlandi",
  agent_done: "Natija",
  result: "Yakun",
  memory: "Xotira",
  reminder: "Eslatma",
  error: "Xatolik",
  task_done: "Bajarildi",
  node: "Yangi yulduz",
  process: "Qayta ishlash",
  plan: "Reja",
};

export function timeAgo(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return "hozir";
  if (s < 60) return `${s} s oldin`;
  if (s < 3600) return `${Math.floor(s / 60)} daq oldin`;
  if (s < 86400) return `${Math.floor(s / 3600)} soat oldin`;
  return `${Math.floor(s / 86400)} kun oldin`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("uz-UZ", {
    timeZone: "Asia/Tashkent",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
