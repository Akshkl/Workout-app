/**
 * Phone-only mode: answers the same /api/... requests as the PC server, using data stored on
 * this phone and a cloud AI provider for the coach. The rest of the app doesn't need to know.
 */
import { CloudError, getCloudConfig, PRESETS, streamCloud, type ChatMsg } from "./cloudLLM";
import { planPrompt, systemPrompt, type CoachData } from "./coachContext";
import { computeTargets } from "./nutrition";
import { formFeedbackPrompt } from "./prompts";
import type { ChatMessage, FormSession, Plan, Profile, Workout } from "./types";

const DB_KEY = "wa.local.db";
const HISTORY_TURNS = 20;

export const DEFAULT_PROFILE: Profile = {
  name: "", age: 30, sex: "other", height_cm: 170, weight_kg: 70, activity_level: "moderate",
  goal: "improve_fitness", experience: "beginner", days_per_week: 3, session_minutes: 45,
  equipment: "", injuries: "", diet_preferences: "", notes: "",
};

export interface LocalDb {
  profile: Profile;
  workouts: Workout[];
  formSessions: FormSession[];
  chat: ChatMessage[];
  plans: Plan[];
  nextId: number;
}

export function readDb(key = DB_KEY): LocalDb | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function db(): LocalDb {
  return (
    readDb() ?? { profile: { ...DEFAULT_PROFILE }, workouts: [], formSessions: [], chat: [], plans: [], nextId: 1 }
  );
}

function save(d: LocalDb) {
  localStorage.setItem(DB_KEY, JSON.stringify(d));
}

export function createLocalDb(name: string) {
  if (!readDb()) save({ ...db(), profile: { ...DEFAULT_PROFILE, name } });
}

/** After the data has been uploaded to a PC, keep a copy under another key instead of deleting it. */
export function archiveLocalDb() {
  const d = localStorage.getItem(DB_KEY);
  if (d) localStorage.setItem(`${DB_KEY}.uploaded`, d);
  localStorage.removeItem(DB_KEY);
}

const now = () => new Date().toISOString();
const byNewest = <T,>(items: T[], date: (t: T) => string | undefined) =>
  [...items].sort((a, b) => (date(b) ?? "").localeCompare(date(a) ?? ""));

export class NotFound extends Error {}

function coachData(d: LocalDb): CoachData {
  const latest = (kind: "workout" | "diet") => byNewest(d.plans.filter((p) => p.kind === kind), (p) => p.created_at)[0];
  return {
    profile: d.profile,
    workouts: byNewest(d.workouts, (w) => w.performed_at),
    formSessions: byNewest(d.formSessions, (f) => f.created_at),
    plans: { workout: latest("workout"), diet: latest("diet") },
  };
}

/** Handle a JSON request. */
export async function handle(method: string, path: string, body?: any): Promise<unknown> {
  const d = db();
  const route = `${method} ${path.split("?")[0]}`;
  let m: RegExpMatchArray | null;

  if (route === "GET /api/health") {
    const c = getCloudConfig();
    const name = PRESETS.find((p) => p.id === c?.provider)?.name ?? "Cloud AI";
    return { ok: true, llm: { provider: name, model: c?.model, reachable: !!c, model_available: !!c } };
  }
  if (route === "POST /api/auth/logout") return undefined;
  if (route === "GET /api/profile") return d.profile;
  if (route === "PUT /api/profile") {
    d.profile = { ...d.profile, ...body, updated_at: now() };
    save(d);
    return d.profile;
  }
  if (route === "GET /api/profile/targets") return computeTargets(d.profile);

  if (route === "GET /api/workouts") return byNewest(d.workouts, (w) => w.performed_at);
  if (route === "POST /api/workouts") {
    const w: Workout = { ...body, id: d.nextId++, performed_at: body.performed_at ?? now() };
    d.workouts.push(w);
    save(d);
    return w;
  }
  if ((m = route.match(/^DELETE \/api\/workouts\/(\d+)$/))) {
    const id = Number(m[1]);
    if (!d.workouts.some((w) => w.id === id)) throw new NotFound("Workout not found");
    d.workouts = d.workouts.filter((w) => w.id !== id);
    save(d);
    return undefined;
  }

  if (route === "GET /api/form-sessions") return byNewest(d.formSessions, (f) => f.created_at);
  if (route === "POST /api/form-sessions") {
    const f: FormSession = { ai_feedback: null, ...body, id: d.nextId++, created_at: body.created_at ?? now() };
    d.formSessions.push(f);
    save(d);
    return f;
  }
  if ((m = route.match(/^PUT \/api\/form-sessions\/(\d+)\/feedback$/))) {
    const f = d.formSessions.find((x) => x.id === Number(m![1]));
    if (!f) throw new NotFound("Form session not found");
    f.ai_feedback = body.text;
    save(d);
    return f;
  }

  if (route === "GET /api/chat/history") return d.chat;
  if (route === "DELETE /api/chat/history") {
    d.chat = [];
    save(d);
    return undefined;
  }
  if ((m = route.match(/^GET \/api\/plans\/(workout|diet)$/))) {
    return byNewest(d.plans.filter((p) => p.kind === m![1]), (p) => p.created_at)[0] ?? null;
  }

  if (route === "GET /api/coach/offline-kit") {
    return {
      system_prompt: systemPrompt(coachData(d)),
      plan_prompts: { workout: planPrompt("workout", d.profile), diet: planPrompt("diet", d.profile) },
    };
  }
  // Items the on-phone backup model created end up here via the normal sync path.
  if (route === "POST /api/sync") {
    for (const w of body.workouts ?? []) d.workouts.push({ ...w, id: d.nextId++ });
    for (const f of body.form_sessions ?? []) d.formSessions.push({ ...f, id: d.nextId++ });
    for (const c of body.chat_messages ?? []) d.chat.push({ role: c.role, content: c.content, created_at: c.created_at });
    for (const p of body.plans ?? []) d.plans.push({ ...p, id: d.nextId++, created_at: p.created_at ?? now() });
    save(d);
    return { added: {} };
  }
  throw new NotFound(`No phone-only handler for ${route}`);
}

/** Handle a streamed coach request. Mirrors the PC server: an AI failure becomes an error result. */
export async function stream(
  path: string,
  body: any,
  onText: (t: string) => void,
): Promise<{ text: string; error?: string }> {
  const d = db();
  const system: ChatMsg = { role: "system", content: systemPrompt(coachData(d)) };
  let messages: ChatMsg[];
  let onDone: (text: string) => void;
  let m: RegExpMatchArray | null;

  if (path === "/api/chat") {
    const message = String(body.message ?? "").trim();
    messages = [system, ...d.chat.slice(-HISTORY_TURNS).map((c) => ({ role: c.role, content: c.content })), { role: "user", content: message }];
    d.chat.push({ role: "user", content: message, created_at: now() });
    save(d);
    onDone = (text) => {
      const fresh = db();
      fresh.chat.push({ role: "assistant", content: text, created_at: now() });
      save(fresh);
    };
  } else if ((m = path.match(/^\/api\/plans\/(workout|diet)$/))) {
    const kind = m[1] as "workout" | "diet";
    messages = [system, { role: "user", content: planPrompt(kind, d.profile, body.extra_instructions ?? "") }];
    onDone = (text) => {
      const fresh = db();
      fresh.plans.push({ id: fresh.nextId++, kind, content: text, created_at: now() });
      save(fresh);
    };
  } else if ((m = path.match(/^\/api\/form-sessions\/(\d+)\/feedback$/))) {
    const id = Number(m[1]);
    const f = d.formSessions.find((x) => x.id === id);
    if (!f) throw new NotFound("Form session not found");
    messages = [system, { role: "user", content: formFeedbackPrompt(f) }];
    onDone = (text) => {
      const fresh = db();
      const row = fresh.formSessions.find((x) => x.id === id);
      if (row) row.ai_feedback = text;
      save(fresh);
    };
  } else {
    throw new NotFound(`No phone-only handler for POST ${path}`);
  }

  try {
    const text = await streamCloud(messages, onText);
    if (text.trim()) onDone(text.trim());
    return { text };
  } catch (e) {
    if (e instanceof CloudError) return { text: "", error: e.message };
    throw e;
  }
}
