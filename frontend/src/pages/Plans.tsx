import { useEffect, useState } from "react";
import { Markdown } from "../components/Markdown";
import { generatePlan, loadPlan, type CoachSource } from "../lib/data";
import type { Plan } from "../lib/types";

type Kind = "workout" | "diet";

export default function Plans() {
  const [kind, setKind] = useState<Kind>("workout");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [source, setSource] = useState<CoachSource>("pc");
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(null);
    setError(null);
    loadPlan(kind).then(setPlan);
  }, [kind]);

  const generate = async () => {
    setError(null);
    setDraft("");
    const r = await generatePlan(kind, extra, setDraft, (s) => { setSource(s); setDraft(""); });
    if (r.error) setError(r.error);
    setPlan(await loadPlan(kind));
    setDraft(null);
  };

  const content = draft ?? plan?.content;
  return (
    <div className="stack">
      <h1>Plans</h1>
      <div className="tabs">
        <button className={kind === "workout" ? "" : "secondary"} onClick={() => setKind("workout")}>Training</button>
        <button className={kind === "diet" ? "" : "secondary"} onClick={() => setKind("diet")}>Nutrition</button>
      </div>
      <div className="row wrap">
        <input className="grow" value={extra} onChange={(e) => setExtra(e.target.value)}
               placeholder={kind === "workout" ? "Optional: e.g. focus on upper body" : "Optional: e.g. budget-friendly"} />
        <button onClick={generate} disabled={draft !== null}>
          {draft !== null ? "Generating…" : plan ? "Regenerate" : "Generate"}
        </button>
      </div>
      {error && <div className="error">⚠️ {error}</div>}
      {draft !== null && source === "phone" && (
        <p className="muted">📱 Your PC is unavailable, so the backup coach on your phone is writing this. It may take a minute.</p>
      )}
      {plan && draft === null && (
        <p className="muted">
          Created {new Date(plan.created_at).toLocaleString()}
          {plan.pending && " · 📱 made on your phone, syncs when your PC is back"}
        </p>
      )}
      <div className="card">
        {content ? <Markdown>{content}</Markdown> : draft === "" ? <span className="muted">Your coach is writing…</span>
          : <span className="muted">No {kind} plan yet. Fill in your profile, then generate one.</span>}
      </div>
    </div>
  );
}
