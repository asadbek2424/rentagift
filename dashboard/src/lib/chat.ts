import { useSyncExternalStore } from "react";
import { setState as setScene } from "./store";
import type { AgentId } from "./agents";

/**
 * NEURAL CHAT holati. Ma'lumot faqat backend'dan: /api/chat/* va WS { type: "chat" } (Core'ning real oqimi).
 * Animatsiya signallari (fx.up — xabar yadroga ketdi, fx.down — javob yadrodan chatga qaytdi) faqat real
 * hodisalarda qo'yiladi: server xabarni qabul qilganda va javobning birinchi bo'lagi/yakuni kelganda.
 */
export type Step =
  | { t: "agent"; agent: AgentId; title: string; phase: "start" | "ok" | "error"; at: string }
  | { t: "tool"; id: string; agent: AgentId; by: AgentId; tool: string; name?: string; phase: "start" | "ok" | "error"; detail?: string; at: string }
  | { t: "perm"; title: string; state: "waiting" | "allowed" | "denied"; at: string }
  | { t: "memory"; items: { id: string; title: string; category: string; action: string }[]; at: string }
  | { t: "verify"; ok: boolean; issues: string[]; retry: boolean; attempt: number; at: string }
  | { t: "plan"; goal: string; reasoning: string; steps: { agent: AgentId; task: string; group: number }[]; at: string };

export type Attachment = { path: string; name: string; kind: string; size: number };
export type ChatMsg = {
  id: number;
  role: "user" | "assistant";
  content: string;
  status: "queued" | "running" | "done" | "error" | "timeout" | "aborted";
  steps: Step[];
  attachments: Attachment[];
  error: string | null;
  created_at: string;
  finished_at?: string | null;
  /** qayerdan yozilgan: bot, sayt, miya, telefon */
  via?: string | null;
  /** oqim: Core'ning joriy xabari (segment) */
  live?: string;
  segment?: number;
};
export type Conv = { id: number; title: string; updated_at: string; messages: number; last_status: string | null; shared?: boolean };

type ChatState = {
  open: boolean;
  pinned: boolean;
  minimized: boolean;
  historyOpen: boolean;
  convId: number | null;
  convs: Conv[];
  messages: ChatMsg[];
  meta: { voice: boolean; timeoutMin: number } | null;
  loading: boolean;
  sending: boolean;
  error: string | null;
  fx: { up: number; down: number };
};

const LS = "ares_chat_v1";
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(LS) ?? "{}") as Partial<ChatState>;
  } catch {
    return {};
  }
})();

let state: ChatState = {
  open: false,
  pinned: !!saved.pinned,
  minimized: false,
  historyOpen: false,
  convId: typeof saved.convId === "number" ? saved.convId : null,
  convs: [],
  messages: [],
  meta: null,
  loading: false,
  sending: false,
  error: null,
  fx: { up: 0, down: 0 },
};
const subs = new Set<() => void>();
export const getChat = () => state;
export function setChat(p: Partial<ChatState> | ((s: ChatState) => Partial<ChatState>)) {
  state = { ...state, ...(typeof p === "function" ? p(state) : p) };
  try {
    localStorage.setItem(LS, JSON.stringify({ pinned: state.pinned, convId: state.convId }));
  } catch {
    /* brauzer xotirasi yo'q — muhim emas */
  }
  setScene({ chatOpen: state.open && !state.minimized });
  document.body.classList.toggle("chat-open", state.open && !state.minimized);
  subs.forEach((f) => f());
}
export function useChat<T>(sel: (s: ChatState) => T): T {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => sel(state)
  );
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Xato ${r.status}`);
  return j as T;
}
const post = <T,>(url: string, body: unknown) => req<T>(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function openChat() {
  setChat({ open: true, minimized: false });
  if (!state.meta) req<{ voice: boolean; timeoutMin: number }>("/api/chat/meta").then((meta) => setChat({ meta })).catch(() => {});
  await loadConvs();
  // asosiy suhbat — bot bilan bitta: botda boshlangan ish shu yerda davom etadi
  const id = state.convId ?? state.convs.find((c) => c.shared)?.id;
  if (id && !state.messages.length) await loadConv(id);
}
export const closeChat = () => setChat({ open: false, historyOpen: false });

export async function loadConvs() {
  try {
    setChat({ convs: await req<Conv[]>("/api/chat/conversations") });
  } catch (e: any) {
    setChat({ error: e.message });
  }
}
export async function loadConv(id: number) {
  setChat({ loading: true, convId: id, historyOpen: false, error: null });
  try {
    const r = await req<{ messages: ChatMsg[] }>(`/api/chat/conversations/${id}`);
    setChat({ messages: r.messages, loading: false });
  } catch (e: any) {
    setChat({ loading: false, convId: null, messages: [], error: e.message });
  }
}
export const newConv = () => setChat({ convId: null, messages: [], historyOpen: false, error: null });

export async function deleteConv(id: number) {
  try {
    await post(`/api/chat/conversations/${id}/delete`, {});
    if (state.convId === id) newConv();
    await loadConvs();
  } catch (e: any) {
    setChat({ error: e.message });
  }
}

export async function send(text: string, attachments: Attachment[]) {
  if (state.sending) return false;
  setChat({ sending: true, error: null });
  try {
    const r = await post<{ conversation_id: number; user: ChatMsg; assistant: ChatMsg }>("/api/chat/send", { conversation_id: state.convId, text, attachments });
    const isNew = state.convId !== r.conversation_id;
    setChat((s) => ({
      convId: r.conversation_id,
      messages: [...(isNew ? [] : s.messages), r.user, r.assistant],
      sending: false,
      fx: { ...s.fx, up: performance.now() }, // server qabul qildi → xabar yadroga uchadi
    }));
    replayEarly(); // javob kelguncha WS orqali kelgan hodisalar
    // zarracha yadroga yetganda — yadro impulsi
    setTimeout(() => setScene({ chatPulse: performance.now() }), 750);
    if (isNew) void loadConvs();
    return true;
  } catch (e: any) {
    setChat({ sending: false, error: e.message });
    return false;
  }
}

export async function stop(messageId: number) {
  try {
    await post("/api/chat/stop", { message_id: messageId });
  } catch (e: any) {
    setChat({ error: e.message });
  }
}

export async function upload(file: File, kind: string): Promise<Attachment> {
  const r = await fetch(`/api/chat/upload?name=${encodeURIComponent(file.name)}&kind=${kind}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Yuklash xatosi ${r.status}`);
  return j as Attachment;
}

export async function transcribeVoice(blob: Blob): Promise<string> {
  const r = await fetch("/api/chat/voice", { method: "POST", credentials: "same-origin", headers: { "content-type": blob.type || "audio/webm" }, body: blob });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Ovoz xatosi ${r.status}`);
  return String(j.text ?? "");
}

/**
 * Server birinchi hodisalarni (start, delta, step) /api/chat/send javobi brauzerga yetguncha yuborishi mumkin
 * (ayniqsa yangi suhbatda — suhbat raqami hali noma'lum). Ular yo'qolmasin: qisqa muddat saqlanib, keyin qo'llanadi.
 */
let early: { at: number; ev: any }[] = [];
function replayEarly() {
  const now = performance.now();
  const keep: typeof early = [];
  const apply: any[] = [];
  for (const e of early) {
    if (now - e.at > 30_000) continue;
    if (e.ev.conv === state.convId && state.messages.some((m) => m.id === e.ev.msg)) apply.push(e.ev);
    else keep.push(e);
  }
  early = keep;
  apply.forEach(applyChatEvent);
}

/** WS: { type: "chat", chat: {...} } */
export function applyChatEvent(ev: any) {
  if (!ev || typeof ev.msg !== "number") return;
  if (ev.op === "new") {
    if (ev.conv === state.convId && !state.messages.some((m) => m.id === ev.msg)) {
      setChat((s) => ({ messages: [...s.messages, ev.user, ev.assistant] }));
      replayEarly();
    }
    return;
  }
  const known = ev.conv === state.convId && state.messages.some((m) => m.id === ev.msg);
  if (!known) {
    if (state.sending || ev.conv === state.convId) early = [...early.slice(-300), { at: performance.now(), ev }];
    else if (ev.op === "final" || ev.op === "error") void loadConvs();
    return;
  }
  setChat((s) => {
    const i = s.messages.findIndex((m) => m.id === ev.msg);
    if (i < 0) return {};
    const m = { ...s.messages[i] };
    const fx = { ...s.fx };
    switch (ev.op) {
      case "status":
        if (m.status === "queued") m.status = ev.status;
        break;
      case "start":
        m.status = "running";
        break;
      case "delta":
        if (m.status === "queued") m.status = "running";
        if (m.segment !== ev.segment) {
          m.segment = ev.segment;
          m.live = "";
        }
        if (!m.live && !m.content) fx.down = performance.now(); // javobning birinchi bo'lagi — yadrodan chatga
        m.live = (m.live ?? "") + ev.text;
        break;
      case "step": {
        if (m.status === "queued") m.status = "running";
        const st = ev.step as Step;
        const steps = [...m.steps];
        const j =
          typeof ev.index === "number"
            ? ev.index
            : st.t === "tool"
              ? steps.findIndex((x) => x.t === "tool" && x.id === st.id)
              : st.t === "perm"
                ? steps.findIndex((x) => x.t === "perm" && x.title === st.title && x.state === "waiting")
                : st.t === "plan" || st.t === "verify" || st.t === "memory"
                  ? steps.findIndex((x) => x.t === st.t)
                  : -1;
        if (j >= 0) steps[j] = st;
        else steps.push(st);
        m.steps = steps;
        break;
      }
      case "file":
        // agent yaratgan fayl — javobga biriktirildi
        if (!m.attachments.some((a) => a.path === ev.attachment.path)) m.attachments = [...m.attachments, ev.attachment as Attachment];
        break;
      case "final":
        if (!m.live) fx.down = performance.now();
        m.content = ev.content;
        m.status = ev.ok ? "done" : "error";
        if (!ev.ok) m.error = ev.content;
        m.live = undefined;
        break;
      case "error":
        m.status = ev.kind;
        m.error = ev.message;
        m.content = m.live ?? m.content;
        m.live = undefined;
        break;
    }
    const messages = [...s.messages];
    messages[i] = m;
    return { messages, fx };
  });
  if (ev.op === "final" || ev.op === "error") void loadConvs();
}
