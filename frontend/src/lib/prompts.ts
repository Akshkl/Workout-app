import type { OutboxItem } from "./store";
import type { FormSession } from "./types";

/** Same wording as the server's form_feedback_prompt, for the on-phone coach. */
export function formFeedbackPrompt(f: Pick<FormSession, "exercise" | "reps" | "duration_s" | "avg_score" | "issues" | "rep_details">) {
  const reps = f.rep_details
    .slice(0, 30)
    .map((r, i) => `- Rep ${i + 1}: score ${r.score}, issues: ${r.issues.join(", ") || "none"}`)
    .join("\n");
  const issues = Object.keys(f.issues).length ? JSON.stringify(f.issues) : "none";
  return `I just finished a camera form check for **${f.exercise}**.
Results from pose analysis: ${f.reps} reps in ${Math.round(f.duration_s)}s, average form score ${Math.round(f.avg_score)}/100.
Issue counts: ${issues}
Per-rep breakdown:
${reps || "- no reps detected"}

Give me short, practical feedback: what I did well, the 1-3 most important fixes with clear cues, a drill or regression for each fix if useful, and what to focus on next session. Keep it under 200 words.`;
}

/** Describe what was logged on the phone since the last sync, so the on-phone coach knows about it. */
export function offlineActivity(outbox: OutboxItem[]): string {
  const lines: string[] = [];
  for (const item of outbox) {
    if (item.type === "workout") {
      const w = item.data;
      const ex = w.exercises
        .map((e) => `${e.name} ${e.sets.map((s) => `${s.reps ?? "?"}${s.weight_kg ? `@${s.weight_kg}kg` : ""}`).join(", ")}`)
        .join("; ");
      lines.push(`- Workout "${w.title}"${w.rpe ? ` (RPE ${w.rpe})` : ""}: ${ex}`);
    } else if (item.type === "form_session") {
      const f = item.data;
      const issues = Object.entries(f.issues).map(([k, v]) => `${k} (${v}x)`).join(", ") || "no issues";
      lines.push(`- Form check ${f.exercise}: ${f.reps} reps, score ${f.avg_score}/100; ${issues}`);
    }
  }
  return lines.length ? `\n\n## Logged on the phone since last sync\n${lines.join("\n")}` : "";
}
