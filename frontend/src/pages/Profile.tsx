import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { TopBar } from "../components/TopBar";
import { loadProfile, loadTargets, saveProfile } from "../lib/data";
import { OfflineError } from "../lib/http";
import type { Profile, Targets } from "../lib/types";

type Field<K extends keyof Profile = keyof Profile> = {
  key: K;
  label: string;
  type: "text" | "number" | "select" | "textarea";
  options?: [string, string][];
  placeholder?: string;
};

const FIELDS: Field[] = [
  { key: "name", label: "Name", type: "text" },
  { key: "age", label: "Age", type: "number" },
  { key: "sex", label: "Sex", type: "select", options: [["male", "Male"], ["female", "Female"], ["other", "Other / prefer not to say"]] },
  { key: "height_cm", label: "Height (cm)", type: "number" },
  { key: "weight_kg", label: "Weight (kg)", type: "number" },
  {
    key: "activity_level", label: "Daily activity (outside workouts)", type: "select",
    options: [["sedentary", "Sedentary (desk job)"], ["light", "Light"], ["moderate", "Moderate"], ["active", "Active"], ["very_active", "Very active (physical job)"]],
  },
  {
    key: "goal", label: "Main goal", type: "select",
    options: [["lose_fat", "Lose fat"], ["build_muscle", "Build muscle"], ["maintain", "Maintain"], ["improve_fitness", "Improve fitness"]],
  },
  { key: "experience", label: "Training experience", type: "select", options: [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["advanced", "Advanced"]] },
  { key: "days_per_week", label: "Training days per week", type: "number" },
  { key: "session_minutes", label: "Minutes per session", type: "number" },
  { key: "equipment", label: "Equipment available", type: "textarea", placeholder: "e.g. full gym / dumbbells up to 20 kg, pull-up bar / bodyweight only" },
  { key: "injuries", label: "Injuries or limitations", type: "textarea", placeholder: "e.g. old left knee injury, lower back gets tight" },
  { key: "diet_preferences", label: "Diet preferences and restrictions", type: "textarea", placeholder: "e.g. vegetarian, lactose intolerant, 3 meals a day, likes Indian food" },
  { key: "notes", label: "Anything else your coach should know", type: "textarea", placeholder: "sleep, stress, schedule, sports you play..." },
];

export default function ProfilePage() {
  const [p, setP] = useState<Profile | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadProfile().then((x) => setP(x ?? null));
    loadTargets().then((x) => setTargets(x ?? null));
  }, []);
  if (!p) return <p>Loading...</p>;

  const set = (key: keyof Profile, value: string, type: Field["type"]) => {
    setSaved(false);
    setP({ ...p, [key]: type === "number" ? Number(value) : value });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      setP(await saveProfile(p));
      setTargets((await loadTargets()) ?? null);
      setSaved(true);
    } catch (err) {
      setError(err instanceof OfflineError ? "Your PC is offline. Profile changes need it; try again later." : (err as Error).message);
    }
  };

  return (
    <>
    <TopBar title="Your profile" right={<a className="icon-btn" href="#settings" aria-label="Settings"><Icon name="settings" /></a>} />
    <form className="page" onSubmit={save}>
      <p className="muted">The more your coach knows, the better its advice.</p>
      <div className="form-grid">
        {FIELDS.map((f) => (
          <label key={f.key} className={f.type === "textarea" ? "wide" : ""}>
            {f.label}
            {f.type === "select" ? (
              <select value={String(p[f.key])} onChange={(e) => set(f.key, e.target.value, f.type)}>
                {f.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            ) : f.type === "textarea" ? (
              <textarea rows={2} value={String(p[f.key] ?? "")} placeholder={f.placeholder}
                        onChange={(e) => set(f.key, e.target.value, f.type)} />
            ) : (
              <input type={f.type} value={String(p[f.key] ?? "")} step="any" inputMode={f.type === "number" ? "decimal" : undefined}
                     onChange={(e) => set(f.key, e.target.value, f.type)} />
            )}
          </label>
        ))}
      </div>
      <div className="row">
        <button type="submit">Save profile</button>
        {saved && <span className="ok-text">Saved ✓</span>}
      </div>
      {error && <div className="error">{error}</div>}
      {targets && (
        <div className="card">
          <h3>Your calculated targets</h3>
          <p>
            <b>{targets.target_kcal} kcal/day</b> · protein {targets.protein_g} g · carbs {targets.carbs_g} g · fat{" "}
            {targets.fat_g} g
          </p>
          <p className="muted">
            BMR {targets.bmr_kcal} kcal (Mifflin-St Jeor) · maintenance {targets.tdee_kcal} kcal · BMI {targets.bmi}.
            These are estimates: adjust by ~100-200 kcal based on how your weight trends over 2-3 weeks.
          </p>
        </div>
      )}
    </form>
    </>
  );
}
