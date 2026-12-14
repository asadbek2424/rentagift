import { useEffect, useRef, useState } from "react";
import { AGENT_MAP, type AgentId } from "../lib/agents";
import { call } from "../lib/api";
import { timeAgo } from "./format";
import { Icon } from "./Icon";
import { IC } from "./icons";

/**
 * ARES MEMORY oynasi: umumiy xotira (memory jadvali) — qidirish, toifa bo'yicha ko'rish, tahrirlash, o'chirish, qo'shish.
 * Avtomatik eslab qolingan yozuvlarda "auto" tegi va manba (chat / telegram) ko'rinadi.
 */
type Item = { id: string; category: string; title: string; content: string; tags: string[]; agent_id: string | null; source: string | null; created_at: string; updated_at: string };
const CATS: [string, string][] = [
  ["", "Hammasi"],
  ["decision", "Qarorlar"],
  ["project", "Loyihalar"],
  ["task", "Vazifalar"],
  ["instruction", "Ko'rsatmalar"],
  ["fact", "Faktlar"],
  ["history", "Tarix"],
];
const CAT_UZ = Object.fromEntries(CATS.filter(([v]) => v)) as Record<string, string>;
type Draft = { id?: string; category: string; title: string; content: string; tags: string };

export function MemoryTab() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [items, setItems] = useState<Item[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [edit, setEdit] = useState<Draft | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [tick, setTick] = useState(0);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (cat) p.set("category", cat);
      call<{ items: Item[]; counts: Record<string, number> }>("GET", `/api/memory?${p}`)
        .then((r) => (setItems(r.items), setCounts(r.counts), setErr(null)))
        .catch((e) => setErr(e.message));
    }, 250);
  }, [q, cat, tick]);

  const save = async () => {
    if (!edit) return;
    setSaving(true);
    try {
      await call("POST", "/api/memory", { ...edit, tags: edit.tags.split(",").map((t) => t.trim()).filter(Boolean) });
      setEdit(null);
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };
  const del = async (id: string) => {
    try {
      await call("POST", `/api/memory/${id}/delete`, {});
      setConfirmDel(null);
      if (edit?.id === id) setEdit(null);
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    }
  };
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="memory">
      <div className="mem-top">
        <label className="mem-search">
          <Icon path={IC.search} size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Xotiradan qidirish…" aria-label="Xotiradan qidirish" />
        </label>
        <button className="sw-btn success" onClick={() => setEdit({ category: "decision", title: "", content: "", tags: "" })}>
          <Icon path={IC.plus} size={15} /> Yangi
        </button>
      </div>
      <div className="task-filters">
        {CATS.map(([v, l]) => (
          <button key={v} className={cat === v ? "on" : ""} onClick={() => setCat(v)}>
            {l} {v ? counts[v] ?? 0 : total}
          </button>
        ))}
      </div>
      {err && <p className="empty">⚠️ {err}</p>}

      {edit && (
        <div className="mem-edit">
          <div className="row">
            <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })} aria-label="Toifa">
              {CATS.filter(([v]) => v).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} placeholder="Sarlavha" aria-label="Sarlavha" />
          </div>
          <textarea value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} rows={5} placeholder="Mazmun: aniq qaror, fakt yoki vazifa" aria-label="Mazmun" />
          <input value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} placeholder="Teglar (vergul bilan)" aria-label="Teglar" />
          <div className="task-actions">
            <button className="sw-btn success" disabled={saving} onClick={() => void save()}>
              <Icon path={IC.check} size={15} /> {saving ? "Saqlanmoqda…" : "Saqlash"}
            </button>
            <button className="sw-btn" onClick={() => setEdit(null)}>
              Bekor qilish
            </button>
          </div>
        </div>
      )}

      {!items && !err && <p className="empty">Yuklanmoqda…</p>}
      {items && !items.length && <p className="empty">{q || cat ? "Hech narsa topilmadi." : "Xotira hozircha bo'sh."}</p>}
      <ul className="mem-list">
        {items?.map((m) => {
          const auto = m.tags.includes("auto");
          const agent = m.agent_id ? AGENT_MAP[m.agent_id as AgentId]?.name ?? m.agent_id : null;
          return (
            <li key={m.id} className={`mem ${m.category}`}>
              <div className="mem-head">
                <span className={`mem-cat ${m.category}`}>{CAT_UZ[m.category] ?? m.category}</span>
                <b>{m.title}</b>
              </div>
              <p>{m.content}</p>
              <div className="mem-meta">
                {m.tags.filter((t) => t !== "auto").map((t) => (
                  <span key={t} className="tag">
                    #{t}
                  </span>
                ))}
                {auto && <span className="tag auto">avto</span>}
                <small>
                  {agent ? `${agent} · ` : ""}
                  {m.source ? `${m.source} · ` : ""}
                  {timeAgo(m.updated_at)}
                </small>
              </div>
              <div className="mem-actions">
                <button onClick={() => setEdit({ id: m.id, category: m.category, title: m.title, content: m.content, tags: m.tags.join(", ") })}>Tahrirlash</button>
                {confirmDel === m.id ? (
                  <>
                    <button className="danger" onClick={() => void del(m.id)}>
                      Ha, o'chirish
                    </button>
                    <button onClick={() => setConfirmDel(null)}>Yo'q</button>
                  </>
                ) : (
                  <button className="danger" onClick={() => setConfirmDel(m.id)}>
                    O'chirish
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
