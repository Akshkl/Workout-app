import { useEffect, useState } from "react";
import { Markdown } from "../components/Markdown";
import { TopBar } from "../components/TopBar";
import { deleteWorkout, loadFormSessions, loadWorkouts } from "../lib/data";
import { OfflineError } from "../lib/http";
import type { FormSession, Workout } from "../lib/types";

type Item = { kind: "workout"; at: number; w: Workout } | { kind: "form"; at: number; f: FormSession };

export default function History() {
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [forms, setForms] = useState<FormSession[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    loadWorkouts().then(setWorkouts).catch(() => {});
    loadFormSessions().then(setForms).catch(() => {});
  };
  useEffect(load, []);

  const remove = async (w: Workout) => {
    if (!confirm(`Delete "${w.title}"?`)) return;
    setError(null);
    try {
      await deleteWorkout(w);
    } catch (e) {
      setError(e instanceof OfflineError ? "Deleting synced workouts needs your PC to be online." : (e as Error).message);
    }
    load();
  };

  const items: Item[] = [
    ...workouts.map((w) => ({ kind: "workout" as const, at: w.performed_at ? Date.parse(w.performed_at) : Date.now(), w })),
    ...forms.map((f) => ({ kind: "form" as const, at: Date.parse(f.created_at), f })),
  ].sort((a, b) => b.at - a.at);

  let lastDay = "";
  return (
    <>
      <TopBar title="History" eyebrow={`${workouts.length} workouts · ${forms.length} form checks`} />
      <main className="page">
        {error && <div className="error">{error}</div>}
        {items.length === 0 && (
          <div className="bubble coach">Nothing here yet. Start a session from Today, or type a quick log like “pushups 3×15”.</div>
        )}
        {items.map((it) => {
          const day = new Date(it.at).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
          const header = day !== lastDay ? <div className="divider">{day}</div> : null;
          lastDay = day;
          if (it.kind === "workout") {
            const w = it.w;
            return (
              <div key={`w${w.id ?? w.client_id}`} className="stack" style={{ gap: 8 }}>
                {header}
                <details className="card">
                  <summary className="row between">
                    <b>{w.title}</b>
                    <span className="muted small">
                      {w.exercises.reduce((n, e) => n + e.sets.length, 0)} sets
                      {w.duration_min ? ` · ${w.duration_min} min` : ""}{w.rpe ? ` · effort ${w.rpe}` : ""}{w.pending ? " · not synced" : ""}
                    </span>
                  </summary>
                  <ul>
                    {w.exercises.map((ex, i) => (
                      <li key={i}>{ex.name}: {ex.sets.map((s) => `${s.duration_s ? `${s.duration_s}s` : s.reps ?? "?"}${s.weight_kg ? ` × ${s.weight_kg} kg` : ""}`).join(", ") || "-"}</li>
                    ))}
                  </ul>
                  {w.notes && <p className="muted">{w.notes}</p>}
                  <button className="link" onClick={() => remove(w)}>Delete</button>
                </details>
              </div>
            );
          }
          const f = it.f;
          return (
            <div key={`f${f.id ?? f.client_id}`} className="stack" style={{ gap: 8 }}>
              {header}
              <details className="card">
                <summary className="row between">
                  <b>{f.exercise} form check</b>
                  <span className="small" style={{ color: f.avg_score >= 80 ? "var(--accent)" : "var(--warn)" }}>
                    {Math.round(f.avg_score)}/100 · {f.reps} reps{f.pending ? " · not synced" : ""}
                  </span>
                </summary>
                {Object.entries(f.issues).map(([k, v]) => <div key={k} className="small">• {k} ({v} of {f.reps} reps)</div>)}
                {f.ai_feedback && <div style={{ marginTop: 8 }}><Markdown>{f.ai_feedback}</Markdown></div>}
              </details>
            </div>
          );
        })}
      </main>
    </>
  );
}
