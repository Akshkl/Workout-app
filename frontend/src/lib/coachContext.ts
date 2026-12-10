/**
 * What the coach knows about the user, for phone-only mode.
 * Mirrors backend/app/coach.py (full, non-compact version); keep the two in step.
 */
import { computeTargets } from "./nutrition";
import type { FormSession, Plan, Profile, SetEntry, Workout } from "./types";

export const PERSONA = `You are "Coach", a knowledgeable, encouraging personal trainer and nutrition coach working one-on-one with the user. You know their profile, their training log and the results of camera-based form checks (shown below). Use that data: refer to specific numbers and trends, and adapt to their goal, experience, equipment, schedule and injuries.

Guidelines:
- Be concrete: exercises with sets x reps, rest, tempo or RPE; meals with portions and macros.
- Progress gradually (progressive overload) and include warm-ups and recovery.
- Respect injuries and limitations: choose safe alternatives and suggest seeing a physician or physiotherapist for pain, medical conditions or anything beyond general fitness guidance.
- Use the calorie and macro targets given below; don't recompute them.
- If key information is missing, ask a short follow-up question.
- Keep answers focused and use Markdown (headings, lists, tables) when it helps.`;

const GOAL_LABEL: Record<Profile["goal"], string> = {
  lose_fat: "lose fat",
  build_muscle: "build muscle",
  maintain: "maintain current physique",
  improve_fitness: "improve general fitness",
};

const day = (iso?: string) => (iso ?? "").slice(0, 10);

function fmtSets(sets: SetEntry[]): string {
  const parts = sets.flatMap((s) =>
    s.reps != null ? [`${s.reps}${s.weight_kg ? `@${s.weight_kg}kg` : ""}`] : s.duration_s ? [`${s.duration_s}s`] : [],
  );
  return parts.join(", ") || "-";
}

export interface CoachData {
  profile: Profile;
  workouts: Workout[]; // newest first
  formSessions: FormSession[]; // newest first
  plans: Partial<Record<"workout" | "diet", Plan>>;
}

export function buildContext({ profile: p, workouts, formSessions, plans }: CoachData): string {
  const t = computeTargets(p);
  const lines = [
    "## User profile",
    `- Name: ${p.name || "unknown"}; age ${p.age}; sex ${p.sex}`,
    `- Height ${p.height_cm} cm; weight ${p.weight_kg} kg; BMI ${t.bmi}`,
    `- Goal: ${GOAL_LABEL[p.goal]}; experience: ${p.experience}; activity level: ${p.activity_level.replace("_", " ")}`,
    `- Availability: ${p.days_per_week} days/week, ~${p.session_minutes} min/session`,
    `- Equipment: ${p.equipment || "not specified"}`,
    `- Injuries/limitations: ${p.injuries || "none reported"}`,
    `- Diet preferences/restrictions: ${p.diet_preferences || "none reported"}`,
  ];
  if (p.notes) lines.push(`- Other notes: ${p.notes}`);
  lines.push(
    "",
    "## Daily nutrition targets (calculated)",
    `- BMR ${t.bmr_kcal} kcal; maintenance (TDEE) ${t.tdee_kcal} kcal`,
    `- Target ${t.target_kcal} kcal: protein ${t.protein_g} g, carbs ${t.carbs_g} g, fat ${t.fat_g} g; water ~${t.water_l} L`,
    "",
    "## Recent workouts (newest first)",
  );
  if (!workouts.length) lines.push("- None logged yet.");
  for (const w of workouts.slice(0, 10)) {
    const meta = [w.duration_min ? `${w.duration_min} min` : "", w.rpe ? `RPE ${w.rpe}` : ""].filter(Boolean).join(", ");
    lines.push(`- ${day(w.performed_at)} ${w.title}${meta ? ` (${meta})` : ""}`);
    for (const ex of w.exercises) lines.push(`  - ${ex.name}: ${fmtSets(ex.sets)}`);
    if (w.notes) lines.push(`  - Notes: ${w.notes}`);
  }
  lines.push("", "## Recent camera form checks (newest first)");
  if (!formSessions.length) lines.push("- None yet.");
  for (const f of formSessions.slice(0, 5)) {
    const issues = Object.entries(f.issues).map(([k, v]) => `${k} (${v}x)`).join(", ") || "no issues detected";
    lines.push(`- ${day(f.created_at)} ${f.exercise}: ${f.reps} reps, form score ${Math.round(f.avg_score)}/100; ${issues}`);
  }
  for (const kind of ["workout", "diet"] as const) {
    const plan = plans[kind];
    if (plan) lines.push("", `## Current ${kind} plan (created ${day(plan.created_at)})`, plan.content.slice(0, 2500));
  }
  return lines.join("\n");
}

export const systemPrompt = (data: CoachData) => `${PERSONA}\n\n# What you know about the user\n\n${buildContext(data)}`;

export function planPrompt(kind: "workout" | "diet", p: Profile, extra = ""): string {
  const text =
    kind === "workout"
      ? `Create my personalised weekly training plan. Requirements:
- Exactly ${p.days_per_week} training days per week, each fitting in ~${p.session_minutes} minutes, using only my equipment.
- For each day: a warm-up, then exercises with sets x reps (or time), rest periods and target RPE, then a cool-down.
- Account for my experience level, my goal, any injuries, my recent workouts and form-check issues (include corrective cues or drills for those issues).
- End with how to progress over the next 4 weeks.
Format in Markdown with a heading per day.`
      : `Create my personalised daily nutrition plan. Requirements:
- Hit my calculated calorie and macro targets (state them at the top).
- Respect my diet preferences and restrictions.
- Give a sample day of meals (breakfast, lunch, dinner, snacks) with portions and approximate kcal/protein for each, plus 2 alternatives per meal.
- Include timing around workouts, hydration and a short grocery list.
Format in Markdown.`;
  return extra.trim() ? `${text}\n\nAdditional instructions from me: ${extra.trim()}` : text;
}
