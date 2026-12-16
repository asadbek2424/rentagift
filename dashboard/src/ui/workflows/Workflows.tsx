import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { call, isDemo } from "../../lib/api";
import { setState } from "../../lib/store";
import { Orbit, type OrbitItem } from "./Orbit";
import "./workflows.css";

/* =========================================================================
 * ARES WORKFLOWS — avtomatlashtirish (#workflows)
 * Trigger → Agent → Agent → … → ARES Hisobot (Dashboard + Telegram).
 * Hamma tugma haqiqiy backend'ga ulangan (/api/workflows*). Demo rejimda ishlamaydi.
 * ========================================================================= */

type Trigger = { type: "github_push"; repo: string; branch?: string } | { type: "schedule"; every_min: number } | { type: "manual" };
type WfNode = { id: string; agent: string; title: string; prompt: string };
type Output = { telegram: boolean; dashboard: boolean; quiet?: boolean };
type RunBrief = { id: number; status: "running" | "ok" | "error"; trigger: string; started_at: string; finished_at: string | null };
type Workflow = {
  id: number;
  name: string;
  active: boolean;
  trigger: Trigger;
  nodes: WfNode[];
  output: Output;
  state: { last_sha?: string; last_run_at?: string; last_error?: string | null };
  last_run: RunBrief | null;
  runs: number;
  running: boolean;
};
type Step = { node_id: string; agent: string; title: string; status: "waiting" | "running" | "ok" | "error"; output?: string; ms?: number };
type Run = RunBrief & { steps: Step[] };
type Data = { items: Workflow[]; agents: { id: string; label: string }[]; templates: { id: string; name: string; steps: number }[]; repos: string[] };

export function useWorkflowsRoute() {
  useEffect(() => {
    const on = () => {
      const open = location.hash.startsWith("#workflows");
      setState(open ? { workflows: true, selected: null, selectedNode: null, drawer: null } : { workflows: false });
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
}

const STATUS: Record<string, [string, string]> = {
  running: ["Ishlayapti", "run"],
  ok: ["Muvaffaqiyatli", "ok"],
  error: ["Xato", "bad"],
  waiting: ["Kutmoqda", "wait"],
};
const when = (s?: string | null) => (s ? new Date(s).toLocaleString("uz-UZ", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const dur = (a: string, b: string | null) => (b ? `${Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 1000))} s` : "…");
const trigLabel = (t: Trigger) =>
  t.type === "github_push" ? `GitHub commit · ${t.repo || "repo tanlanmagan"}${t.branch ? `@${t.branch}` : ""}` : t.type === "schedule" ? `Jadval · har ${t.every_min} daqiqada` : "Qo'lda (Test tugmasi)";
const uid = () => `n${Date.now().toString(36)}${Math.floor(Math.random() * 99)}`;

export function Workflows() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [draft, setDraft] = useState<Workflow | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [openRun, setOpenRun] = useState<number | null>(null);
  const [focus, setFocus] = useState<string>("trigger");

  const load = useCallback(async () => {
    if (isDemo()) return;
    try {
      const d = await call<Data>("GET", "/api/workflows");
      setData(d);
      setError(null);
      return d;
    } catch (e: any) {
      setError(e.message);
    }
  }, []);
  const loadRuns = useCallback(async (id: number) => {
    try {
      setRuns(await call<Run[]>("GET", `/api/workflows/${id}/runs`));
    } catch {
      /* tarix ixtiyoriy */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // tanlangan workflow'ni draft'ga olamiz (tahrir qilinmagan bo'lsa — serverdagi holat bilan yangilanadi)
  const current = useMemo(() => data?.items.find((w) => w.id === sel) ?? null, [data, sel]);
  useEffect(() => {
    if (!data) return;
    if (sel === null && data.items.length) setSel(data.items[0].id);
  }, [data, sel]);
  useEffect(() => {
    if (current && !dirty) setDraft(structuredClone(current));
  }, [current, dirty]);
  useEffect(() => {
    if (sel !== null) void loadRuns(sel);
  }, [sel, loadRuns]);

  // jonli yangilanish: ishlayotgan bo'lsa tez-tez
  const live = Boolean(current?.running || runs.some((r) => r.status === "running"));
  useEffect(() => {
    const t = setInterval(() => {
      void load();
      if (sel !== null) void loadRuns(sel);
    }, live ? 3000 : 15000);
    return () => clearInterval(t);
  }, [load, loadRuns, sel, live]);

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg(ok);
      await load();
      if (sel !== null) await loadRuns(sel);
    } catch (e: any) {
      setMsg(`⚠️ ${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const edit = (patch: Partial<Workflow>) => {
    if (!draft) return;
    setDraft({ ...draft, ...patch });
    setDirty(true);
  };
  const setNode = (i: number, patch: Partial<WfNode>) => draft && edit({ nodes: draft.nodes.map((n, j) => (j === i ? { ...n, ...patch } : n)) });
  const moveNode = (i: number, d: -1 | 1) => {
    if (!draft) return;
    const a = [...draft.nodes];
    const j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    edit({ nodes: a });
  };
  const addNode = () => {
    if (!draft || draft.nodes.length >= 8) return null;
    const id = uid();
    edit({ nodes: [...draft.nodes, { id, agent: "developer", title: "Developer AI", prompt: "" }] });
    return id;
  };
  const delNode = (i: number) => draft && draft.nodes.length > 1 && edit({ nodes: draft.nodes.filter((_, j) => j !== i) });

  const save = () =>
    draft &&
    act(
      "save",
      async () => {
        await call("POST", `/api/workflows/${draft.id}`, { name: draft.name, trigger: draft.trigger, nodes: draft.nodes, output: draft.output });
        setDirty(false);
      },
      "💾 Saqlandi"
    );
  const create = (template?: string) =>
    act(
      `new-${template ?? "blank"}`,
      async () => {
        const w = await call<Workflow>("POST", "/api/workflows", template ? { template } : { name: "Yangi workflow" });
        setDirty(false);
        setSel(w.id);
      },
      template ? "Shablondan yaratildi — tekshirib, «Faollashtirish»ni bosing" : "Yangi workflow yaratildi"
    );
  const toggle = () =>
    draft &&
    act(
      "activate",
      async () => {
        if (dirty) {
          await call("POST", `/api/workflows/${draft.id}`, { name: draft.name, trigger: draft.trigger, nodes: draft.nodes, output: draft.output });
          setDirty(false);
        }
        await call("POST", `/api/workflows/${draft.id}/activate`, { active: !draft.active });
      },
      draft.active ? "⏸ O'chirildi" : draft.trigger.type === "github_push" ? "▶ Faol — yangi commit kelganda o'zi ishga tushadi" : "▶ Faol"
    );
  const test = () =>
    draft &&
    act(
      "test",
      async () => {
        if (dirty) {
          await call("POST", `/api/workflows/${draft.id}`, { name: draft.name, trigger: draft.trigger, nodes: draft.nodes, output: draft.output });
          setDirty(false);
        }
        const r = await call<{ run_id: number }>("POST", `/api/workflows/${draft.id}/run`);
        setOpenRun(r.run_id);
      },
      "🧪 Test boshlandi — natija pastdagi «Bajarilish tarixi»da va Telegram'da"
    );
  const remove = () =>
    draft &&
    confirm(`«${draft.name}» o'chirilsinmi? Tarixi ham o'chadi.`) &&
    act("delete", async () => {
      await call("POST", `/api/workflows/${draft.id}/delete`);
      setSel(null);
      setDraft(null);
      setDirty(false);
    });

  const pick = (id: number) => {
    if (dirty && !confirm("Saqlanmagan o'zgarishlar bor. Baribir boshqasiga o'tasizmi?")) return;
    setDirty(false);
    setSel(id);
    setOpenRun(null);
    setFocus("trigger");
  };

  return (
    <motion.div className="sw wf" initial={{ opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25 }}>
      <aside className="sw-nav">
        <div className="sw-brand">
          <span className="sw-logo wf-logo" />
          <div>
            <b>WORKFLOWS</b>
            <small>AVTOMATLASHTIRISH</small>
          </div>
        </div>
        <button className="sw-btn wf-new" onClick={() => void create()} disabled={!!busy || isDemo()}>
          ＋ Yangi workflow
        </button>
        {data?.templates.map((t) => (
          <button key={t.id} className="sw-btn wf-tpl" onClick={() => void create(t.id)} disabled={!!busy || isDemo()} title="Tayyor shablondan yaratish">
            ⚡ {t.name}
          </button>
        ))}
        <div className="wf-list">
          {data?.items.map((w) => (
            <button key={w.id} className={`wf-item ${w.id === sel ? "on" : ""}`} onClick={() => pick(w.id)}>
              <i className={`wf-dot ${w.running ? "run" : w.active ? "ok" : "off"}`} />
              <span>
                <b>{w.name}</b>
                <small>{trigLabel(w.trigger)}</small>
              </span>
            </button>
          ))}
          {data && !data.items.length && <p className="muted wf-note">Hali workflow yo'q. Yuqoridagi shablondan boshlang.</p>}
        </div>
        <button className="sw-back" onClick={() => (location.hash = "")}>
          ← ARES Universe
        </button>
      </aside>

      <main className="sw-main">
        {isDemo() ? (
          <div className="sw-card">
            <h2>Demo rejim</h2>
            <p className="muted">Workflows faqat haqiqiy backend bilan ishlaydi — demo rejimda soxta ma'lumot ko'rsatilmaydi.</p>
          </div>
        ) : error && !data ? (
          <p className="err">{error}</p>
        ) : !data ? (
          <p className="empty">Yuklanmoqda…</p>
        ) : !draft ? (
          <div className="sw-card">
            <h3>Workflow tanlanmagan</h3>
            <p className="muted">Chapdan «⚡ GitHub Auto Monitor» shablonini bosing: GitHub'da yangi commit → Developer AI kodni tekshiradi → Security AI zaifliklarni qidiradi → hisobot Dashboard va Telegram'ga.</p>
          </div>
        ) : (
          <div className="sw-page">
            <div className="sw-head">
              <div className="wf-title">
                <input className="wf-name" value={draft.name} maxLength={80} onChange={(e) => edit({ name: e.target.value })} aria-label="Workflow nomi" />
                <p className="muted">
                  <span className={`wf-badge ${draft.running ? "run" : draft.active ? "ok" : "off"}`}>{draft.running ? "Ishlayapti" : draft.active ? "Faol" : "O'chiq"}</span>
                  {" · "}
                  {draft.runs} marta ishga tushgan · oxirgi: {when(draft.last_run?.started_at)}
                  {draft.state.last_error ? <span className="wf-err"> · ⚠️ {draft.state.last_error}</span> : null}
                </p>
              </div>
              <div className="sw-head-actions">
                <button className="sw-btn" onClick={() => void save()} disabled={!dirty || !!busy}>
                  💾 {busy === "save" ? "…" : "Saqlash"}
                </button>
                <button className="sw-btn" onClick={() => void test()} disabled={!!busy || draft.running}>
                  🧪 {busy === "test" ? "…" : "Test"}
                </button>
                <button className={`sw-btn wf-act ${draft.active ? "on" : ""}`} onClick={() => void toggle()} disabled={!!busy}>
                  {draft.active ? "⏸ O'chirish" : "▶ Faollashtirish"}
                </button>
                <button className="sw-btn wf-del" onClick={() => void remove()} disabled={!!busy || draft.running} title="Workflow'ni o'chirish">
                  🗑
                </button>
              </div>
            </div>
            {msg && <div className="sw-banner">{msg}</div>}
            {dirty && <div className="sw-banner wf-dirty">✏️ Saqlanmagan o'zgarishlar bor</div>}

            {/* ------------------------------------------------ sayyora ko'rinishi + tahrir paneli */}
            {(() => {
              const shown = runs.find((r) => r.id === (openRun ?? draft.last_run?.id));
              const stOf = (id: string) => shown?.steps?.find((s) => s.node_id === id)?.status;
              const items: OrbitItem[] = [
                { key: "trigger", kind: "trigger", label: "Trigger", sub: trigLabel(draft.trigger) },
                ...draft.nodes.map((n, i) => ({
                  key: n.id,
                  kind: "agent" as const,
                  label: n.title || (data.agents.find((a) => a.id === n.agent)?.label ?? n.agent),
                  sub: `${i + 1}-qadam · ${data.agents.find((a) => a.id === n.agent)?.label ?? n.agent}`,
                  status: stOf(n.id),
                })),
                ...(draft.nodes.length < 8 ? [{ key: "add", kind: "add" as const, label: "Agent qo'shish", sub: `${draft.nodes.length}/8` }] : []),
              ];
              const fIdx = draft.nodes.findIndex((n) => n.id === focus);
              const fKey = focus === "report" || focus === "trigger" || fIdx >= 0 ? focus : "trigger";
              return (
                <div className="wf-space">
                  <div className="wf-orbit-box">
                    <Orbit
                      items={items}
                      focus={fKey}
                      live={live}
                      coreStatus={shown?.status === "running" && shown.steps.every((s) => s.status === "ok") ? "running" : shown?.status}
                      onPick={(k) => {
                        if (k === "add") {
                          const id = addNode();
                          if (id) setFocus(id);
                        } else setFocus(k);
                        // telefonda tahrir paneli pastda — unga o'tkazamiz
                        if (window.innerWidth <= 1100) setTimeout(() => document.querySelector(".wf-edit")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                      }}
                    />
                  </div>
                  <div className="wf-edit">
                    {fKey === "trigger" ? (
                      <TriggerCard t={draft.trigger} repos={data.repos} onChange={(t) => edit({ trigger: t })} />
                    ) : fKey === "report" ? (
                      <div className="wf-node wf-report">
                        <header>
                          <span className="wf-ico">☀️</span>
                          <b>ARES Hisobot</b>
                        </header>
                        <p className="muted">Oxirgi agent natijasi markazdagi ARES yadrosiga keladi va shu yerlarga yuboriladi:</p>
                        <label className="wf-check">
                          <input type="checkbox" checked={draft.output.dashboard} onChange={(e) => edit({ output: { ...draft.output, dashboard: e.target.checked } })} /> Dashboard
                        </label>
                        <label className="wf-check">
                          <input type="checkbox" checked={draft.output.telegram} onChange={(e) => edit({ output: { ...draft.output, telegram: e.target.checked } })} /> Telegram
                        </label>
                        <label className="wf-check" title="Hammasi joyida bo'lsa Telegram'ga yozilmaydi — natija baribir tarixda qoladi">
                          <input type="checkbox" checked={Boolean(draft.output.quiet)} onChange={(e) => edit({ output: { ...draft.output, quiet: e.target.checked } })} /> Telegram'ga faqat muammo bo'lsa
                        </label>
                      </div>
                    ) : (
                      <NodeCard
                        n={draft.nodes[fIdx]}
                        i={fIdx}
                        total={draft.nodes.length}
                        agents={data.agents}
                        status={stOf(draft.nodes[fIdx].id)}
                        onChange={(p) => setNode(fIdx, p)}
                        onMove={(d) => moveNode(fIdx, d)}
                        onDelete={() => {
                          delNode(fIdx);
                          setFocus("trigger");
                        }}
                      />
                    )}
                    <p className="muted wf-hint">
                      Sharni bosing — shu yerda tahrir qilinadi. Oqim: Trigger → agentlar (soat yo'nalishida) → markazdagi ARES yadrosi. Har qadam oldingisining natijasini oladi. Agentlar faqat
                      tahlil qiladi — kodni o'zgartirmaydi, push qilmaydi.
                    </p>
                  </div>
                </div>
              );
            })()}

            {/* ------------------------------------------------ bajarilish tarixi */}
            <div className="sw-card wf-history">
              <h3>Bajarilish tarixi</h3>
              {!runs.length && <p className="muted">Hali ishga tushmagan. «🧪 Test»ni bosing.</p>}
              {runs.map((r) => (
                <div key={r.id} className={`wf-run ${openRun === r.id ? "open" : ""}`}>
                  <button className="wf-run-head" onClick={() => setOpenRun(openRun === r.id ? null : r.id)}>
                    <span className={`wf-badge ${STATUS[r.status]?.[1]}`}>{STATUS[r.status]?.[0] ?? r.status}</span>
                    <span className="wf-run-trig">{r.trigger}</span>
                    <span className="muted">{when(r.started_at)}</span>
                    <span className="muted">{dur(r.started_at, r.finished_at)}</span>
                  </button>
                  {openRun === r.id && (
                    <div className="wf-steps">
                      {r.steps.map((s, i) => (
                        <div key={s.node_id + i} className={`wf-step ${s.status}`}>
                          <div className="wf-step-head">
                            <span className={`wf-badge ${STATUS[s.status]?.[1]}`}>{STATUS[s.status]?.[0]}</span>
                            <b>
                              {i + 1}. {data.agents.find((a) => a.id === s.agent)?.label ?? s.agent} — {s.title}
                            </b>
                            {s.ms ? <span className="muted">{Math.round(s.ms / 1000)} s</span> : null}
                          </div>
                          {s.output ? <pre className="wf-out">{s.output}</pre> : s.status === "running" ? <p className="muted">Bajarilmoqda…</p> : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </motion.div>
  );
}

function TriggerCard({ t, repos, onChange }: { t: Trigger; repos: string[]; onChange: (t: Trigger) => void }) {
  return (
    <div className="wf-node wf-trigger">
      <header>
        <span className="wf-ico">⚡</span>
        <b>Trigger</b>
      </header>
      <select
        value={t.type}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "github_push" ? { type: "github_push", repo: repos[0] ?? "" } : v === "schedule" ? { type: "schedule", every_min: 60 } : { type: "manual" });
        }}
      >
        <option value="github_push">GitHub'da yangi commit</option>
        <option value="schedule">Jadval bo'yicha</option>
        <option value="manual">Qo'lda (faqat Test)</option>
      </select>
      {t.type === "github_push" && (
        <>
          {repos.length ? (
            <select value={t.repo} onChange={(e) => onChange({ ...t, repo: e.target.value })}>
              {!repos.includes(t.repo) && t.repo && <option value={t.repo}>{t.repo}</option>}
              {repos.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          ) : (
            <p className="muted">GitHub ulanmagan — Telegram'da /github_add</p>
          )}
          <input placeholder="branch (bo'sh — asosiy)" value={t.branch ?? ""} maxLength={120} onChange={(e) => onChange({ ...t, branch: e.target.value || undefined })} />
          <small className="muted">Har 3 daqiqada yangi commit tekshiriladi</small>
        </>
      )}
      {t.type === "schedule" && (
        <label className="wf-inline">
          har
          <input type="number" min={15} max={10080} value={t.every_min} onChange={(e) => onChange({ type: "schedule", every_min: Number(e.target.value) || 15 })} />
          daqiqada
        </label>
      )}
    </div>
  );
}

function NodeCard(p: {
  n: WfNode;
  i: number;
  total: number;
  agents: { id: string; label: string }[];
  status?: Step["status"];
  onChange: (patch: Partial<WfNode>) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { n, i, total, agents } = p;
  return (
    <>
      <div className={`wf-node wf-agent ${p.status ?? ""}`}>
        <header>
          <span className="wf-ico">🤖</span>
          <b>{i + 1}-qadam</b>
          <span className="wf-tools">
            <button onClick={() => p.onMove(-1)} disabled={i === 0} title="Oldinroq qadam">
              ◀
            </button>
            <button onClick={() => p.onMove(1)} disabled={i === total - 1} title="Keyinroq qadam">
              ▶
            </button>
            <button onClick={p.onDelete} disabled={total <= 1} title="Olib tashlash">
              ✕
            </button>
          </span>
        </header>
        <select
          value={n.agent}
          onChange={(e) => {
            const label = agents.find((a) => a.id === e.target.value)?.label ?? e.target.value;
            const auto = agents.some((a) => a.label === n.title);
            p.onChange(auto || !n.title ? { agent: e.target.value, title: label } : { agent: e.target.value });
          }}
        >
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
        <input value={n.title} maxLength={80} placeholder="Qisqa nom" onChange={(e) => p.onChange({ title: e.target.value })} />
        <textarea value={n.prompt} maxLength={2000} rows={5} placeholder="Bu agent nima qilsin?" onChange={(e) => p.onChange({ prompt: e.target.value })} />
      </div>
    </>
  );
}
