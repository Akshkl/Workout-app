import { useEffect, useMemo, useState } from "react";
import { Markdown } from "../components/Markdown";
import { generatePlan, loadPlan, loadTargets, loadWorkouts, type CoachSource } from "../lib/data";
import { todaysSession } from "../lib/todayPlan";
import type { Plan, Targets, Workout } from "../lib/types";
import { startSession } from "./Today";

type Kind = "workout" | "diet";

export default function Week() {
  const [kind, setKind] = useState<Kind>(location.hash.includes("food") ? "diet" : "workout");
  const [plans, setPlans] = useState<Record<Kind, Plan | null>>({ workout: null, diet: null });
  const [targets, setTargets] = useState<Targets | null>(null);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const [source, setSource] = useState<CoachSource>("pc");
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);

  const week = useMemo(() => {
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 864e5));
  }, []);
  const todayIdx = (new Date().getDay() + 6) % 7;
  const [day, setDay] = useState(todayIdx);

  useEffect(() => {
    loadPlan("workout").then((p) => setPlans((x) => ({ ...x, workout: p }))).catch(() => {});
    loadPlan("diet").then((p) => setPlans((x) => ({ ...x, diet: p }))).catch(() => {});
    loadTargets().then((t) => setTargets(t ?? null)).catch(() => {});
    loadWorkouts().then(setWorkouts).catch(() => {});
  }, []);

  const generate = async () => {
    setError(null);
    setDraft("");
    const r = await generatePlan(kind, extra, setDraft, (s) => { setSource(s); setDraft(""); });
    if (r.error) setError(r.error);
    const p = await loadPlan(kind);
    setPlans((x) => ({ ...x, [kind]: p }));
    setDraft(null);
  };

  const plan = plans[kind];
  const trainedOn = (d: Date) => workouts.some((w) => w.performed_at && new Date(w.performed_at).toDateString() === d.toDateString());
  const sessions = week.map((d, i) => todaysSession(plans.workout?.content, d, i + 1));
  const selected = sessions[day];
  const content = draft ?? plan?.content;

  return (
    <>
      <div className="sheet-backdrop" />
      <a className="sheet-close" href="#today">‹ Today</a>
      <main className="sheet">
        <div className="grab" />
        <div className="page" style={{ paddingTop: 8 }}>
          <div className="segmented" role="tablist">
            <button role="tab" aria-selected={kind === "workout"} className={kind === "workout" ? "on" : ""} onClick={() => { setKind("workout"); setDraft(null); }}>Week plan</button>
            <button role="tab" aria-selected={kind === "diet"} className={kind === "diet" ? "on" : ""} onClick={() => { setKind("diet"); setDraft(null); }}>Food</button>
          </div>

          {kind === "workout" ? (
            <>
              <div className="days">
                {week.map((d, i) => {
                  const s = sessions[i];
                  const dot = trainedOn(d) ? "var(--accent)" : s && s.title !== "Rest day" ? "var(--line-2)" : "transparent";
                  return (
                    <button key={i} onClick={() => setDay(i)} aria-pressed={i === day}
                            className={`${i === day ? "sel" : ""} ${i === todayIdx ? "today" : ""}`}
                            aria-label={`${d.toLocaleDateString(undefined, { weekday: "long" })}: ${s?.title ?? "nothing planned"}`}>
                      <small>{d.toLocaleDateString(undefined, { weekday: "short" })}</small>
                      <b>{d.getDate()}</b>
                      <span style={{ width: 6, height: 6, borderRadius: 3, background: i === day && dot !== "transparent" ? "var(--accent-ink)" : dot }} />
                    </button>
                  );
                })}
              </div>
              <div className="row between" style={{ alignItems: "baseline" }}>
                <h2>{selected?.title ?? (plan ? "Nothing planned" : "No plan yet")}</h2>
                <span className="muted small">{trainedOn(week[day]) ? "Done" : day === todayIdx ? "Today" : day < todayIdx ? "" : "Planned"}</span>
              </div>
              {selected?.exercises.map((e) => (
                <div key={e.name} className="list-row">
                  <div className="main"><b>{e.name}</b></div>
                  {e.sets && e.reps && <span className="val">{e.sets} × {e.reps}</span>}
                </div>
              ))}
              {selected && selected.exercises.length > 0 && (
                <button className="btn block" onClick={() => startSession(selected)}>Start this session</button>
              )}
            </>
          ) : (
            targets && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="list-row"><div className="main"><b>Calories</b><span className="muted small">Maintenance {targets.tdee_kcal.toLocaleString()} kcal</span></div><span className="val">{targets.target_kcal.toLocaleString()}</span></div>
                <div className="list-row"><div className="main"><b>Protein</b><span className="muted small">Spread over 3–5 meals</span></div><span className="val">{targets.protein_g} g</span></div>
                <div className="list-row"><div className="main"><b>Carbs · Fat</b><span className="muted small">Carbs around training</span></div><span className="val" style={{ color: "var(--blue)" }}>{targets.carbs_g} g · {targets.fat_g} g</span></div>
                <div className="list-row"><div className="main"><b>Water</b><span className="muted small">More on hot or training days</span></div><span className="val" style={{ color: "var(--blue)" }}>{targets.water_l} L</span></div>
              </div>
            )
          )}

          <div className="divider">{kind === "workout" ? "Full plan" : "Meal plan"}</div>
          {error && <div className="error">{error}</div>}
          {draft !== null && source === "phone" && <p className="muted small">Your PC is unavailable, so the on-phone coach is writing this. It can take a minute.</p>}
          {content ? (
            <details className="card" open={draft !== null || !plan}>
              <summary className="muted small">
                {draft !== null ? "Writing…" : `Made ${new Date(plan!.created_at).toLocaleDateString()}${plan!.pending ? " on this phone" : ""} · tap to see it`}
              </summary>
              <div style={{ marginTop: 10 }}><Markdown>{content}</Markdown></div>
            </details>
          ) : draft === "" ? (
            <div className="bubble coach"><span className="muted typing">Your coach is writing</span></div>
          ) : (
            <div className="bubble coach">
              {kind === "workout"
                ? "I'll build a week around your goal, schedule, equipment and any injuries in your profile."
                : "I'll write a day of meals that hits your targets and fits your food preferences."}
            </div>
          )}
          <div className="row">
            <input className="grow" value={extra} onChange={(e) => setExtra(e.target.value)}
                   placeholder={kind === "workout" ? "Anything to change? e.g. more upper body" : "e.g. vegetarian, cheap, quick"} />
            <button onClick={generate} disabled={draft !== null}>{draft !== null ? "Writing…" : plan ? "Redo" : "Make plan"}</button>
          </div>
        </div>
      </main>
    </>
  );
}
