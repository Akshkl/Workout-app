/**
 * Find today's session in the coach's workout plan (free-form markdown) so the
 * Today screen can show it and the session can start pre-filled.
 */
export interface TodaySession {
  title: string;
  exercises: { name: string; sets?: number; reps?: number }[];
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const isHeading = (line: string) => /^\s*(#{1,6}\s|\*\*[^*]+\*\*\s*:?\s*$|[A-Z][^a-z]*:$)/.test(line) || /^\s*\|/.test(line) === false && /^\s*(day\s*\d+|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b[^.]{0,60}$/i.test(line.replace(/[#*_]/g, "").trim());
const clean = (s: string) => s.replace(/[#*_`>]/g, "").replace(/\s+/g, " ").trim();

export function todaysSession(plan: string | undefined | null, date = new Date(), dayIndex?: number): TodaySession | null {
  if (!plan) return null;
  const lines = plan.split(/\r?\n/);
  const weekday = DAYS[date.getDay()];
  const matchers = [new RegExp(`\\b${weekday}\\b`, "i")];
  if (dayIndex != null) matchers.push(new RegExp(`\\bday\\s*${dayIndex}\\b`, "i"));
  let start = -1;
  for (const re of matchers) {
    start = lines.findIndex((l) => isHeading(l) && re.test(l));
    if (start >= 0) break;
  }
  if (start < 0) return null;
  const heading = clean(lines[start]);
  const exercises: TodaySession["exercises"] = [];
  for (let i = start + 1; i < lines.length && exercises.length < 10; i++) {
    const l = lines[i];
    if (isHeading(l)) break;
    const item = l.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/);
    if (!item) continue;
    const text = clean(item[1]);
    const sr = text.match(/(\d{1,2})\s*[x×]\s*(\d{1,3})/);
    const name = clean(text.split(/[:(–—]|\s-\s|\d{1,2}\s*[x×]/)[0]);
    if (name.length < 2 || name.length > 50) continue;
    exercises.push({ name, ...(sr ? { sets: Number(sr[1]), reps: Number(sr[2]) } : {}) });
  }
  // "Monday: Upper body" → "Upper body"
  const title = heading.replace(new RegExp(`^.*?\\b(${weekday}|day\\s*\\d+)\\b\\s*[:\\-–—]?\\s*`, "i"), "").trim() || heading;
  if (/\brest\b/i.test(title) && exercises.length === 0) return { title: "Rest day", exercises: [] };
  return { title, exercises };
}
