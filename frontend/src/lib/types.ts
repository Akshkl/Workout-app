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
  client_id?: string;
  pending?: boolean; // saved on the phone, not yet synced to the PC
  performed_at?: string;
  title: string;
  duration_min?: number | null;
  rpe?: number | null;
  notes?: string;
  exercises: ExerciseEntry[];
}

export interface FormSession {
  id?: number;
  client_id?: string;
  pending?: boolean;
  created_at: string;
  exercise: string;
  reps: number;
  duration_s: number;
  avg_score: number;
  issues: Record<string, number>;
  rep_details: { score: number; issues: string[]; min_angle: number }[];
  ai_feedback: string | null;
}

export interface ChatMessage { id?: number; role: "user" | "assistant"; content: string; created_at?: string }
export interface Plan { id?: number; created_at: string; kind: "workout" | "diet"; content: string; pending?: boolean }

export interface Health {
  ok: boolean;
  llm: { provider?: string; model?: string; reachable: boolean; model_available: boolean };
}

export interface User { id: number; username: string }
export interface AuthConfig { signup_open: boolean; signup_code_required: boolean }
export interface OfflineKit { system_prompt: string; plan_prompts: Record<"workout" | "diet", string> }

