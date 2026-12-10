import { useEffect, useState } from "react";
import { addWorkout, deleteWorkout, loadWorkouts } from "../lib/data";
import { OfflineError } from "../lib/http";
import type { ExerciseEntry, Workout } from "../lib/types";

const emptyExercise = (): ExerciseEntry => ({ name: "", sets: [{ reps: null, weight_kg: null }] });
const numOrNull = (v: string) => (v === "" ? null : Number(v));

export default function Workouts() {
  const [list, setList] = useState<Workout[]>([]);
  const [title, setTitle] = useState("");
  const [duration, setDuration] = useState("");
  const [rpe, setRpe] = useState("");
  const [notes, setNotes] = useState("");
  const [exercises, setExercises] = useState<ExerciseEntry[]>([emptyExercise()]);

  const [error, setError] = useState<string | null>(null);

  const load = () => loadWorkouts().then(setList);
  useEffect(() => { load(); }, []);

  const updateEx = (i: number, ex: ExerciseEntry) => setExercises(exercises.map((e, j) => (j === i ? ex : e)));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = exercises
      .filter((ex) => ex.name.trim())
      .map((ex) => ({ ...ex, sets: ex.sets.filter((s) => s.reps != null || s.weight_kg != null) }));
    await addWorkout({
      title: title.trim() || "Workout",
      duration_min: numOrNull(duration),
      rpe: numOrNull(rpe),
      notes,
      exercises: cleaned,
    });
    setTitle(""); setDuration(""); setRpe(""); setNotes(""); setExercises([emptyExercise()]);
    load();
  };

  const remove = async (w: Workout) => {
    if (!confirm("Delete this workout?")) return;
    setError(null);
    try {
      await deleteWorkout(w);
    } catch (e) {
      setError(e instanceof OfflineError ? "Deleting synced workouts needs your PC to be online." : (e as Error).message);
    }
    load();
  };

  return (
    <div className="stack">
      <h1>Workouts</h1>
      <form className="card stack" onSubmit={save}>
        <h3>Log a workout</h3>
        <div className="row wrap">
          <input className="grow" placeholder="Title (e.g. Push day)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input type="number" inputMode="numeric" placeholder="Minutes" value={duration} onChange={(e) => setDuration(e.target.value)} />
          <input type="number" inputMode="numeric" min={1} max={10} placeholder="Effort 1-10" value={rpe} onChange={(e) => setRpe(e.target.value)} />
        </div>
        {exercises.map((ex, i) => (
          <div key={i} className="exercise">
            <div className="row">
              <input className="grow" placeholder="Exercise (e.g. Squat)" value={ex.name}
                     onChange={(e) => updateEx(i, { ...ex, name: e.target.value })} />
              {exercises.length > 1 && (
                <button type="button" className="secondary" onClick={() => setExercises(exercises.filter((_, j) => j !== i))}>✕</button>
              )}
            </div>
            {ex.sets.map((s, k) => (
              <div key={k} className="row set">
                <span className="muted">Set {k + 1}</span>
                <input type="number" inputMode="numeric" placeholder="Reps" value={s.reps ?? ""}
                       onChange={(e) => updateEx(i, { ...ex, sets: ex.sets.map((x, m) => (m === k ? { ...x, reps: numOrNull(e.target.value) } : x)) })} />
                <input type="number" inputMode="decimal" step="any" placeholder="kg" value={s.weight_kg ?? ""}
                       onChange={(e) => updateEx(i, { ...ex, sets: ex.sets.map((x, m) => (m === k ? { ...x, weight_kg: numOrNull(e.target.value) } : x)) })} />
              </div>
            ))}
            <button type="button" className="link" onClick={() => updateEx(i, { ...ex, sets: [...ex.sets, { ...ex.sets[ex.sets.length - 1] }] })}>
              + Add set
            </button>
          </div>
        ))}
        <button type="button" className="secondary" onClick={() => setExercises([...exercises, emptyExercise()])}>+ Add exercise</button>
        <textarea rows={2} placeholder="How did it feel? Any pain or wins?" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button type="submit">Save workout</button>
      </form>

      <h3>History</h3>
      {error && <div className="error">{error}</div>}
      {list.length === 0 && <p className="muted">Nothing logged yet.</p>}
      {list.map((w) => (
        <div key={w.id ?? w.client_id} className="card">
          <div className="row between">
            <b>{w.title}{w.pending && <span className="tag"> 📱 not synced yet</span>}</b>
            <span className="muted">
              {w.performed_at && new Date(w.performed_at).toLocaleDateString()}
              {w.duration_min ? ` · ${w.duration_min} min` : ""}
              {w.rpe ? ` · RPE ${w.rpe}` : ""}
              <button className="link" onClick={() => remove(w)}>Delete</button>
            </span>
          </div>
          <ul>
            {w.exercises.map((ex, i) => (
              <li key={i}>
                {ex.name}:{" "}
                {ex.sets.map((s) => `${s.reps ?? "?"}${s.weight_kg ? ` × ${s.weight_kg} kg` : ""}`).join(", ") || "-"}
              </li>
            ))}
          </ul>
          {w.notes && <p className="muted">{w.notes}</p>}
        </div>
      ))}
    </div>
  );
}
