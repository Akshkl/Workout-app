import type { ExerciseEntry } from "./types";

/**
 * Understand a quick log typed into the coach bar, e.g.
 * "squat 3x8 60kg", "bench press 4 x 6 @ 70 kg", "pushups 3x15", "plank 3x45s".
 * Returns null when the text is a question for the coach instead.
 */
export function parseQuickLog(text: string): ExerciseEntry | null {
  const m = text
    .trim()
    .match(/^([a-z][a-z' -]{1,40}?)\s*:?\s+(\d{1,2})\s*[x×*]\s*(\d{1,3})\s*(s|sec|secs|seconds)?(?:\s*(?:@|at)?\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*(kg|kgs|lb|lbs))?$/i);
  if (!m) return null;
  const [, rawName, sets, amount, secs, weight, unit] = m;
  const n = Number(sets);
  if (n < 1 || n > 20) return null;
  let kg = weight ? Number(weight.replace(",", ".")) : null;
  if (kg != null && unit && /lb/i.test(unit)) kg = Math.round(kg * 0.4536 * 10) / 10;
  const name = rawName.trim().replace(/\s+/g, " ");
  const set = secs ? { duration_s: Number(amount), weight_kg: kg } : { reps: Number(amount), weight_kg: kg };
  return { name: name[0].toUpperCase() + name.slice(1), sets: Array.from({ length: n }, () => ({ ...set })) };
}

export function describeEntry(e: ExerciseEntry): string {
  const s = e.sets[0] ?? {};
  const amount = s.duration_s ? `${s.duration_s}s` : `${s.reps ?? "?"}`;
  return `${e.name} ${e.sets.length}×${amount}${s.weight_kg ? ` @ ${s.weight_kg} kg` : ""}`;
}
