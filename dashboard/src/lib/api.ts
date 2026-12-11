import { setState } from "./store";

/** Dashboard API chaqiruvi: cookie sessiya bilan; 401 — kirish ekrani. */
export async function call<T = any>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) {
    setState({ link: "locked" });
    throw new Error("Kirish kerak");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? `Xato ${r.status}`);
  return data as T;
}

export const isDemo = () => new URL(location.href).searchParams.has("demo");
