export type Sex = "male" | "female" | "other";
export type Goal = "lose_fat" | "build_muscle" | "maintain" | "improve_fitness";

export interface Profile {
  name: string;
  age: number;
  sex: Sex;
  height_cm: number;
  weight_kg: number;
  activity_level: "sedentary" | "light" | "moderate" | "active" | "very_active";
  goal: Goal;
  experience: "beginner" | "intermediate" | "advanced";
  days_per_week: number;
  session_minutes: number;
  equipment: string;
  injuries: string;
  diet_preferences: string;
  notes: string;
  updated_at?: string;
}

export interface Targets {
  bmi: number;
  bmr_kcal: number;
  tdee_kcal: number;
  target_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  water_l: number;
}

export interface SetEntry { reps?: number | null; weight_kg?: number | null; duration_s?: number | null }
export interface ExerciseEntry { name: string; sets: SetEntry[]; notes?: string }
export interface Workout {
  id?: number;
  performed_at?: string;
  title: string;
  duration_min?: number | null;
  rpe?: number | null;
  notes?: string;
  exercises: ExerciseEntry[];
}

export interface FormSession {
  id: number;
  created_at: string;
  exercise: string;
  reps: number;
  duration_s: number;
  avg_score: number;
  issues: Record<string, number>;
  rep_details: { score: number; issues: string[]; min_angle: number }[];
  ai_feedback: string | null;
}

export interface ChatMessage { id?: number; role: "user" | "assistant"; content: string }
export interface Plan { id: number; created_at: string; kind: "workout" | "diet"; content: string }

export interface Health {
  ok: boolean;
  llm: { provider?: string; model?: string; base_url?: string; reachable: boolean; model_available: boolean; error?: string };
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${url} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  health: () => request<Health>("GET", "/api/health"),
  profile: () => request<Profile>("GET", "/api/profile"),
  saveProfile: (p: Profile) => request<Profile>("PUT", "/api/profile", p),
  targets: () => request<Targets>("GET", "/api/profile/targets"),
  workouts: () => request<Workout[]>("GET", "/api/workouts"),
  addWorkout: (w: Workout) => request<Workout>("POST", "/api/workouts", w),
  deleteWorkout: (id: number) => request<void>("DELETE", `/api/workouts/${id}`),
  formSessions: () => request<FormSession[]>("GET", "/api/form-sessions"),
  addFormSession: (s: Omit<FormSession, "id" | "created_at" | "ai_feedback">) =>
    request<FormSession>("POST", "/api/form-sessions", s),
  chatHistory: () => request<ChatMessage[]>("GET", "/api/chat/history"),
  clearChat: () => request<void>("DELETE", "/api/chat/history"),
  plan: (kind: "workout" | "diet") => request<Plan | null>("GET", `/api/plans/${kind}`),
};

const ERROR_MARKER = "[[coach-error]]";

/** POST and stream a plain-text reply from the coach. Calls onText with the full text so far. */
export async function streamCoach(
  url: string,
  body: unknown,
  onText: (text: string) => void,
): Promise<{ text: string; error?: string }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok || !res.body) return { text: "", error: `Request failed (${res.status})` };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    const at = text.indexOf(ERROR_MARKER);
    if (at >= 0) {
      onText(text.slice(0, at).trimEnd());
      // Keep reading so the full error message arrives.
      continue;
    }
    onText(text);
  }
  const at = text.indexOf(ERROR_MARKER);
  if (at >= 0) return { text: text.slice(0, at).trimEnd(), error: text.slice(at + ERROR_MARKER.length).trim() };
  return { text };
}
