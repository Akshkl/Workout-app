import { useEffect, useState } from "react";
import { loadFormSessions, loadProfile, loadTargets, loadWorkouts } from "../lib/data";
import type { FormSession, Profile, Targets, Workout } from "../lib/types";

export default function Dashboard() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [forms, setForms] = useState<FormSession[]>([]);

  useEffect(() => {
    loadProfile().then((p) => setProfile(p ?? null));
    loadTargets().then((t) => setTargets(t ?? null));
    loadWorkouts().then(setWorkouts);
    loadFormSessions().then(setForms);
  }, []);

  const weekAgo = Date.now() - 7 * 864e5;
  const thisWeek = workouts.filter((w) => w.performed_at && Date.parse(w.performed_at) > weekAgo).length;
  // Every new account starts with these defaults; nudge the user to fill in their real details.
  const needsProfile = profile && profile.age === 30 && profile.height_cm === 170 && profile.weight_kg === 70;

  return (
    <div className="stack">
      <h1>{profile?.name ? `Hi ${profile.name}` : "Welcome"} 👋</h1>
      {needsProfile && (
        <div className="card highlight">
          Start by filling in your <a href="#profile">profile</a> (age, height, weight, goal). The coach uses it, with your workout log
          and form checks, to personalise everything.
        </div>
      )}
      <div className="grid">
        <div className="card">
          <h3>Daily targets</h3>
          {targets && (
            <>
              <div className="big">{targets.target_kcal} kcal</div>
              <div className="macros">
                <span>Protein <b>{targets.protein_g} g</b></span>
                <span>Carbs <b>{targets.carbs_g} g</b></span>
                <span>Fat <b>{targets.fat_g} g</b></span>
              </div>
              <div className="muted">
                Maintenance {targets.tdee_kcal} kcal · BMI {targets.bmi} · Water ~{targets.water_l} L
              </div>
            </>
          )}
        </div>
        <div className="card">
          <h3>This week</h3>
          <div className="big">
            {thisWeek} / {profile?.days_per_week ?? "?"} workouts
          </div>
          <div className="muted">{workouts[0] ? `Last: ${workouts[0].title}` : "No workouts logged yet."}</div>
          <a href="#workouts">Log a workout →</a>
        </div>
        <div className="card">
          <h3>Latest form check</h3>
          {forms[0] ? (
            <>
              <div className="big">{forms[0].avg_score}/100</div>
              <div className="muted">
                {forms[0].exercise}, {forms[0].reps} reps
              </div>
            </>
          ) : (
            <div className="muted">No form checks yet.</div>
          )}
          <a href="#form">Check your form →</a>
        </div>
      </div>
      <div className="card">
        <h3>Ask your coach</h3>
        <p className="muted">
          "What should I train today?" · "I slept badly, adjust today's session" · "High-protein vegetarian
          dinner ideas?"
        </p>
        <a href="#coach">Open the coach →</a>
      </div>
    </div>
  );
}
