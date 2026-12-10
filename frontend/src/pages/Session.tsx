import { useEffect, useMemo, useState } from "react";
import { FormCamera } from "../components/FormCamera";
import { FormResult } from "../components/FormResult";
import { Icon } from "../components/Icon";
import { addFormSession, addWorkout, loadFormSessions, loadWorkouts } from "../lib/data";
import type { TodaySession } from "../lib/todayPlan";
import type { FormSession } from "../lib/types";
import { EXERCISES, exerciseById, type ExerciseDef } from "../pose/exercises";
import type { ModelVariant } from "../pose/landmarker";
import type { Summary } from "../pose/repCounter";
import { TEMPLATE_KEY } from "./Today";

interface DraftSet { reps: number | null; weight_kg: number | null; done: boolean }
interface DraftExercise { name: string; sets: DraftSet[] }
interface Draft { title: string; startedAt: number; exercises: DraftExercise[] }

const DRAFT_KEY = "wa.session.draft";
const num = (v: string) => (v === "" ? null : Number(v.replace(",", ".")));

/** Which camera exercise (if any) matches a logged exercise name. */
function cameraExercise(name: string): ExerciseDef | undefined {
  const n = name.toLowerCase();
  if (/squat/.test(n)) return exerciseById("squat");
  if (/push.?up|press.?up/.test(n)) return exerciseById("pushup");
  if (/curl/.test(n)) return exerciseById("curl");
  return undefined;
}

function newDraft(): Draft {
  const raw = sessionStorage.getItem(TEMPLATE_KEY);
  sessionStorage.removeItem(TEMPLATE_KEY);
  const t: TodaySession | null = raw ? JSON.parse(raw) : null;
  const exercises: DraftExercise[] = t?.exercises.length
    ? t.exercises.map((e) => ({
        name: e.name,
        sets: Array.from({ length: e.sets ?? 3 }, () => ({ reps: e.reps ?? null, weight_kg: null, done: false })),
      }))
    : [{ name: "", sets: [{ reps: null, weight_kg: null, done: false }] }];
  return { title: t?.title ?? "", startedAt: Date.now(), exercises };
}

function loadDraft(): Draft {
  // A pre-filled start from Today replaces any old draft; otherwise carry on where you left off.
  if (sessionStorage.getItem(TEMPLATE_KEY)) return newDraft();
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
    if (d && Date.now() - d.startedAt < 12 * 3600e3) return d;
  } catch { /* ignore */ }
  return newDraft();
}

export default function Session() {
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [active, setActive] = useState(0);
  const [camera, setCamera] = useState<{ ex: ExerciseDef } | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [variant, setVariant] = useState<ModelVariant>("lite");
  const [voice, setVoice] = useState(true);
  const [result, setResult] = useState<{ s: FormSession; prev?: FormSession } | null>(null);
  const [formHistory, setFormHistory] = useState<FormSession[]>([]);
  const [finishing, setFinishing] = useState(false);
  const [rpe, setRpe] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState<{ sets: number; minutes: number; volume: number } | null>(null);
  const [lastWeights, setLastWeights] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadFormSessions().then(setFormHistory).catch(() => {});
    // Suggest the weight you used last time for each exercise.
    loadWorkouts().then((ws) => {
      const m: Record<string, number> = {};
      for (const w of [...ws].reverse()) for (const e of w.exercises) {
        const kg = e.sets.map((s) => s.weight_kg).filter((x): x is number => !!x).pop();
        if (kg) m[e.name.toLowerCase()] = kg;
      }
      setLastWeights(m);
    }).catch(() => {});
    if (location.hash.includes("camera")) {
      const ex = cameraExercise(draft.exercises[0]?.name ?? "") ?? EXERCISES[0];
      setCamera({ ex });
      history.replaceState(null, "", "#session");
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!saved) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, saved]);

  const ex = draft.exercises[active] ?? draft.exercises[0];
  const update = (fn: (d: Draft) => void) => setDraft((d) => {
    const copy: Draft = JSON.parse(JSON.stringify(d));
    fn(copy);
    return copy;
  });
  const setField = (si: number, key: "reps" | "weight_kg", v: string) => update((d) => { d.exercises[active].sets[si][key] = num(v); });
  const toggle = (si: number) => update((d) => {
    const s = d.exercises[active].sets[si];
    s.done = !s.done;
    // Carry the weight forward so the next set is one tap.
    const next = d.exercises[active].sets[si + 1];
    if (s.done && next && next.weight_kg == null) next.weight_kg = s.weight_kg;
  });
  const addSet = () => update((d) => {
    const sets = d.exercises[active].sets;
    const last = sets[sets.length - 1];
    sets.push({ reps: last?.reps ?? null, weight_kg: last?.weight_kg ?? null, done: false });
  });
  const addExercise = () => {
    update((d) => { d.exercises.push({ name: "", sets: [{ reps: null, weight_kg: null, done: false }] }); });
    setActive(draft.exercises.length);
  };
  const removeExercise = () => {
    if (draft.exercises.length <= 1) return;
    update((d) => { d.exercises.splice(active, 1); });
    setActive(Math.max(0, active - 1));
  };

  const camEx = cameraExercise(ex.name);
  const nextSet = ex.sets.findIndex((s) => !s.done);
  const suggested = lastWeights[ex.name.toLowerCase()];

  const onCameraDone = async (summary: Summary, durationS: number) => {
    const exDef = camera!.ex;
    setCamera(null);
    if (summary.reps === 0) {
      setError("No reps were detected, so nothing was saved. Stand side-on, with your whole body in view.");
      return;
    }
    setError(null);
    const prev = formHistory.find((f) => f.exercise === exDef.name);
    const s = await addFormSession({ exercise: exDef.name, duration_s: durationS, ...summary });
    setFormHistory((h) => [s, ...h]);
    setResult({ s, prev });
    // Fill the set you just did.
    const i = draft.exercises.findIndex((e) => cameraExercise(e.name)?.id === exDef.id);
    if (i >= 0) {
      setActive(i);
      update((d) => {
        const target = d.exercises[i].sets.find((x) => !x.done);
        if (target) { target.reps = summary.reps; target.done = true; }
        else d.exercises[i].sets.push({ reps: summary.reps, weight_kg: d.exercises[i].sets.at(-1)?.weight_kg ?? null, done: true });
      });
    } else {
      update((d) => {
        const blank = d.exercises.length === 1 && !d.exercises[0].name;
        const entry = { name: exDef.name, sets: [{ reps: summary.reps, weight_kg: null, done: true }] };
        if (blank) d.exercises[0] = entry; else d.exercises.push(entry);
      });
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const totals = useMemo(() => {
    const done = draft.exercises.flatMap((e) => e.sets.filter((s) => s.done));
    return { sets: done.length, volume: Math.round(done.reduce((v, s) => v + (s.reps ?? 0) * (s.weight_kg ?? 0), 0)) };
  }, [draft]);

  const save = async () => {
    const minutes = Math.max(1, Math.round((Date.now() - draft.startedAt) / 60000));
    const exercises = draft.exercises
      .filter((e) => e.name.trim())
      .map((e) => ({ name: e.name.trim(), sets: e.sets.filter((s) => s.done).map(({ reps, weight_kg }) => ({ reps, weight_kg })) }))
      .filter((e) => e.sets.length);
    if (!exercises.length) {
      setError("Tick off at least one set before finishing.");
      setFinishing(false);
      return;
    }
    await addWorkout({
      title: draft.title.trim() || exercises.map((e) => e.name).slice(0, 2).join(" + "),
      duration_min: minutes, rpe, notes, exercises,
    });
    localStorage.removeItem(DRAFT_KEY);
    setSaved({ sets: totals.sets, minutes, volume: totals.volume });
  };

  if (saved) {
    return (
      <main className="page" style={{ paddingTop: 48, justifyContent: "center" }}>
        <div className="hero" style={{ alignItems: "flex-start" }}>
          <div className="eyebrow">Workout saved</div>
          <h2>Nice work.</h2>
          <div className="tiles" style={{ width: "100%" }}>
            {[["Sets", saved.sets], ["Minutes", saved.minutes], ["kg moved", saved.volume.toLocaleString()]].map(([l, v]) => (
              <div key={l} className="tile" style={{ background: "rgba(14,15,18,0.1)", color: "inherit" }}>
                <span className="value">{v}</span><span className="small">{l}</span>
              </div>
            ))}
          </div>
        </div>
        <a className="btn block" href="#today">Back to Today</a>
        <a className="btn ghost block" href="#history">See history</a>
      </main>
    );
  }

  return (
    <>
      {camera ? (
        <FormCamera exercise={camera.ex} facing={facing} variant={variant} voice={voice}
                    targetReps={ex.sets[nextSet]?.reps ?? undefined}
                    onFlip={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
                    onClose={() => setCamera(null)} onDone={onCameraDone} />
      ) : (
        <header className="topbar">
          <a className="icon-btn" href="#today" aria-label="Back to Today"><Icon name="back" /></a>
          <div className="titles">
            <span className="eyebrow">Started {new Date(draft.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · {totals.sets} {totals.sets === 1 ? "set" : "sets"} done</span>
            <input aria-label="Workout name" value={draft.title} placeholder="Workout"
                   onChange={(e) => update((d) => { d.title = e.target.value; })}
                   style={{ fontFamily: "var(--display)", fontSize: 22, fontWeight: 700, background: "transparent", border: 0, padding: 0 }} />
          </div>
        </header>
      )}

      <main className="page" style={{ paddingTop: 14 }}>
        {error && <div className="error">{error}</div>}
        {result && <FormResult key={result.s.client_id ?? result.s.id} session={result.s} previous={result.prev} />}

        {!camera && (
          <section className="card stage-off">
            <div className="cam-icon"><Icon name="scan" size={22} /></div>
            <div className="grow">
              <b>Camera form check</b>
              <div className="muted small">
                {camEx ? `Counts your ${camEx.name.toLowerCase()} reps and corrects form live.` : "Works for squats, push-ups and bicep curls."}
              </div>
            </div>
            <button onClick={() => { setResult(null); setCamera({ ex: camEx ?? EXERCISES[0] }); }}>Start</button>
          </section>
        )}
        {!camera && (
          <details className="small muted">
            <summary>Camera options</summary>
            <div className="row wrap" style={{ marginTop: 8 }}>
              <select aria-label="Camera exercise" value={(camEx ?? EXERCISES[0]).id}
                      onChange={(e) => { setResult(null); setCamera({ ex: exerciseById(e.target.value) }); }}>
                {EXERCISES.map((e) => <option key={e.id} value={e.id}>Check {e.name.toLowerCase()}</option>)}
              </select>
              <select aria-label="Pose model" value={variant} onChange={(e) => setVariant(e.target.value as ModelVariant)}>
                <option value="lite">Fast tracking</option>
                <option value="full">Accurate tracking</option>
              </select>
              <select aria-label="Camera" value={facing} onChange={(e) => setFacing(e.target.value as "user" | "environment")}>
                <option value="user">Front camera</option>
                <option value="environment">Back camera</option>
              </select>
              <label className="inline"><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} /> Spoken cues</label>
            </div>
            <p>{(camEx ?? EXERCISES[0]).setup} Video stays on this phone.</p>
          </details>
        )}

        <div className="chips" role="tablist" aria-label="Exercises">
          {draft.exercises.map((e, i) => {
            const done = e.sets.length > 0 && e.sets.every((s) => s.done);
            return (
              <button key={i} role="tab" aria-selected={i === active} className="chip"
                      style={i === active ? { background: "var(--text)", color: "var(--bg)", borderColor: "var(--text)", fontWeight: 600 } : undefined}
                      onClick={() => setActive(i)}>
                {done && "✓ "}{e.name || "New exercise"}
              </button>
            );
          })}
          <button className="chip" onClick={addExercise} aria-label="Add exercise"><Icon name="plus" size={16} /></button>
        </div>

        <section className="stack" style={{ gap: 8 }}>
          <div className="ex-head">
            <input aria-label="Exercise name" value={ex.name} placeholder="Exercise name, e.g. Back squat"
                   onChange={(e) => update((d) => { d.exercises[active].name = e.target.value; })} />
            {draft.exercises.length > 1 && (
              <button className="icon-btn" onClick={removeExercise} aria-label="Remove exercise"><Icon name="trash" size={18} /></button>
            )}
          </div>
          {suggested && <div className="muted small">Last time: {suggested} kg</div>}
          {ex.sets.map((s, si) => (
            <div key={si} className={`set-row ${s.done ? "done" : ""}`}>
              <span className="n">Set {si + 1}</span>
              <input type="number" inputMode="numeric" aria-label={`Set ${si + 1} reps`} placeholder="reps"
                     value={s.reps ?? ""} onChange={(e) => setField(si, "reps", e.target.value)} />
              <span className="x">×</span>
              <input type="number" inputMode="decimal" step="any" aria-label={`Set ${si + 1} kg`} placeholder={suggested ? String(suggested) : "kg"}
                     value={s.weight_kg ?? ""} onChange={(e) => setField(si, "weight_kg", e.target.value)} />
              <span className="x">kg</span>
              <button className={`check ${s.done ? "on" : ""}`} onClick={() => toggle(si)}
                      aria-label={s.done ? `Set ${si + 1} done, tap to undo` : `Mark set ${si + 1} done`} aria-pressed={s.done}>
                <span>{s.done && <Icon name="check" size={16} />}</span>
              </button>
            </div>
          ))}
          <button className="secondary" onClick={addSet}><Icon name="plus" size={16} /> Add set</button>
        </section>

        {camera ? null : finishing ? (
          <section className="card stack">
            <b>How hard was it?</b>
            <div className="chips">
              {[5, 6, 7, 8, 9, 10].map((n) => (
                <button key={n} className="chip" aria-pressed={rpe === n} onClick={() => setRpe(n)}
                        style={rpe === n ? { background: "var(--accent)", color: "var(--accent-ink)", borderColor: "var(--accent)" } : undefined}>
                  {n}
                </button>
              ))}
            </div>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any pain, wins or notes for your coach?" />
            <div className="row">
              <button className="secondary" onClick={() => setFinishing(false)}>Keep going</button>
              <button className="grow" onClick={save}>Save workout</button>
            </div>
          </section>
        ) : (
          <div className="sticky-actions">
            {nextSet >= 0 && camEx ? (
              <button className="btn ghost grow" onClick={() => { setResult(null); setCamera({ ex: camEx }); }}>
                <Icon name="camera" size={18} /> Use camera
              </button>
            ) : nextSet < 0 && active < draft.exercises.length - 1 ? (
              <button className="btn ghost grow" onClick={() => setActive(active + 1)}>Next exercise</button>
            ) : null}
            <button className="btn grow" onClick={() => setFinishing(true)}>Finish workout</button>
          </div>
        )}
      </main>
    </>
  );
}
