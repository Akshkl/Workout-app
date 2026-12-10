import { useEffect, useState } from "react";
import { api, streamCoach, type Plan } from "../api";
import { Markdown } from "../components/Markdown";

type Kind = "workout" | "diet";

export default function Plans() {
  const [kind, setKind] = useState<Kind>("workout");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(null);
    setError(null);
    api.plan(kind).then(setPlan);
  }, [kind]);

  const generate = async () => {
    setError(null);
    setDraft("");
    const res = await streamCoach(`/api/plans/${kind}`, { extra_instructions: extra }, setDraft);
    if (res.error) setError(res.error);
    else setPlan(await api.plan(kind));
    setDraft(null);
  };

  const content = draft ?? plan?.content;
  return (
    <div className="stack">
      <h1>Plans</h1>
      <div className="tabs">
        <button className={kind === "workout" ? "" : "secondary"} onClick={() => setKind("workout")}>Training plan</button>
        <button className={kind === "diet" ? "" : "secondary"} onClick={() => setKind("diet")}>Nutrition plan</button>
      </div>
      <div className="row">
        <input className="grow" value={extra} onChange={(e) => setExtra(e.target.value)}
               placeholder={kind === "workout" ? "Optional: e.g. focus on upper body, no jumping" : "Optional: e.g. budget-friendly, meal-prep for 3 days"} />
        <button onClick={generate} disabled={draft !== null}>
          {draft !== null ? "Generating…" : plan ? "Regenerate" : "Generate"}
        </button>
      </div>
      {error && <div className="error">⚠️ {error}</div>}
      {plan && draft === null && <p className="muted">Created {new Date(plan.created_at).toLocaleString()}</p>}
      <div className="card">
        {content ? <Markdown>{content}</Markdown> : draft === "" ? <span className="muted">Your coach is writing…</span>
          : <span className="muted">No {kind} plan yet. Fill in your profile, then generate one.</span>}
      </div>
    </div>
  );
}
