/**
 * Everything the pages need, working with or without the PC.
 * Online: talk to the PC server and keep a copy on the phone.
 * Offline: read the copy, queue new items in the outbox, and use the on-phone coach.
 */
import type { ChatCompletionMessageParam } from "@mlc-ai/web-llm";
import {
  getConnection, HttpError, isStandalone, OfflineError, request, setAuth, streamFromServer, type Auth,
} from "./http";
import { archiveLocalDb, readDb, type LocalDb } from "./localServer";
import { errorText, getLocalStatus, localModelAvailable, streamLocal } from "./localLLM";
import { formFeedbackPrompt, offlineActivity } from "./prompts";
import {
  addToOutbox, getCache, getOutbox, newId, removeFromOutbox, updateCache, updateOutboxItem, type Cache,
} from "./store";
import type {
  AuthConfig, ChatMessage, FormSession, Health, OfflineKit, Plan, Profile, Targets, Workout,
} from "./types";

type Kind = "workout" | "diet";
const now = () => new Date().toISOString();

// ---------- auth ----------

export const authConfig = () => request<AuthConfig>("GET", "/api/auth/config");

export async function login(username: string, password: string) {
  setAuth(await request<Auth>("POST", "/api/auth/login", { username, password }));
}

export async function signup(username: string, password: string, signup_code: string) {
  setAuth(await request<Auth>("POST", "/api/auth/signup", { username, password, signup_code }));
}

export async function logout() {
  await request("POST", "/api/auth/logout").catch(() => {});
  history.replaceState(null, "", location.pathname + location.search); // land on Home after the next login
  setAuth(null);
}

export const health = () => request<Health>("GET", "/api/health");

// ---------- reads: server first, phone copy as fallback ----------

async function cached<K extends keyof Cache>(key: K, fetcher: () => Promise<Cache[K]>): Promise<Cache[K]> {
  try {
    const value = await fetcher();
    updateCache({ [key]: value } as Partial<Cache>);
    return value;
  } catch (e) {
    if (e instanceof OfflineError) return getCache()[key];
    throw e;
  }
}

export const loadProfile = () => cached("profile", () => request<Profile>("GET", "/api/profile"));
export const loadTargets = () => cached("targets", () => request<Targets>("GET", "/api/profile/targets"));

export async function saveProfile(p: Profile): Promise<Profile> {
  // Profile changes need the PC: they change targets and the coach's context there.
  const saved = await request<Profile>("PUT", "/api/profile", p);
  updateCache({ profile: saved });
  await Promise.all([loadTargets(), refreshKit()]);
  return saved;
}

export async function loadWorkouts(): Promise<Workout[]> {
  const server = (await cached("workouts", () => request<Workout[]>("GET", "/api/workouts"))) ?? [];
  const pending = getOutbox().flatMap((i) => (i.type === "workout" ? [{ ...i.data, client_id: i.client_id, pending: true }] : []));
  return [...pending.reverse(), ...server];
}

export async function loadFormSessions(): Promise<FormSession[]> {
  const server = (await cached("formSessions", () => request<FormSession[]>("GET", "/api/form-sessions"))) ?? [];
  const pending = getOutbox().flatMap((i) =>
    i.type === "form_session" ? [{ ...i.data, client_id: i.client_id, pending: true } as FormSession] : [],
  );
  return [...pending.reverse(), ...server];
}

export async function loadChat(): Promise<ChatMessage[]> {
  const server = (await cached("chat", () => request<ChatMessage[]>("GET", "/api/chat/history"))) ?? [];
  const pending = getOutbox().flatMap((i) => (i.type === "chat" ? [i.data] : []));
  return [...server, ...pending];
}

export async function loadPlan(kind: Kind): Promise<Plan | null> {
  let server: Plan | null | undefined;
  try {
    server = await request<Plan | null>("GET", `/api/plans/${kind}`);
    updateCache({ plans: { ...getCache().plans, [kind]: server } });
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
    server = getCache().plans?.[kind];
  }
  const pending = getOutbox().filter((i) => i.type === "plan" && i.data.kind === kind).pop();
  if (pending?.type === "plan") return { ...pending.data, pending: true };
  return server ?? null;
}

// ---------- writes: server, or the outbox when offline ----------

export async function addWorkout(w: Workout): Promise<void> {
  const data = { ...w, performed_at: w.performed_at ?? now() };
  try {
    await request("POST", "/api/workouts", data);
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
    addToOutbox({ type: "workout", client_id: newId(), data });
  }
}

export async function deleteWorkout(w: Workout): Promise<void> {
  if (w.pending && w.client_id) return removeFromOutbox(new Set([w.client_id]));
  await request("DELETE", `/api/workouts/${w.id}`); // needs the PC
}

export async function addFormSession(s: Omit<FormSession, "id" | "created_at" | "ai_feedback">): Promise<FormSession> {
  try {
    return await request<FormSession>("POST", "/api/form-sessions", s);
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
    const data = { ...s, created_at: now(), ai_feedback: null };
    const client_id = newId();
    addToOutbox({ type: "form_session", client_id, data });
    return { ...data, client_id, pending: true };
  }
}

export const clearChat = () => request<void>("DELETE", "/api/chat/history"); // needs the PC

// ---------- coach: PC model first, on-phone model as backup ----------

export type CoachSource = "pc" | "phone";
export interface CoachResult { text: string; error?: string; source: CoachSource }

const NO_BACKUP =
  "Your PC is offline. Download the backup coach in Settings to keep using the coach on your phone.";

async function withFallback(
  fromPc: () => Promise<{ text: string; error?: string }>,
  local: { messages: () => ChatCompletionMessageParam[]; maxTokens: number },
  onText: (t: string) => void,
  onSource: (s: CoachSource, pcReachable: boolean) => void,
): Promise<CoachResult & { pcReachable: boolean }> {
  let pcReachable = false;
  if (getConnection() !== "offline") {
    try {
      onSource("pc", true);
      const r = await fromPc();
      pcReachable = true;
      // Success, a partial reply, or a model error with no backup to try: report as is.
      if (!r.error || r.text || !localModelAvailable()) return { ...r, source: "pc", pcReachable };
    } catch (e) {
      if (!(e instanceof OfflineError)) throw e;
    }
  }
  if (!localModelAvailable() && getLocalStatus().state !== "loading") {
    return { text: "", error: NO_BACKUP, source: "phone", pcReachable };
  }
  onSource("phone", pcReachable);
  try {
    const text = await streamLocal(local.messages(), onText, local.maxTokens);
    return { text, source: "phone", pcReachable };
  } catch (e) {
    return { text: "", error: `Backup coach failed: ${errorText(e)}`, source: "phone", pcReachable };
  }
}

function localSystemPrompt(): string {
  const kit = getCache().kit;
  const base = kit?.system_prompt ?? "You are Coach, a helpful personal trainer and nutrition coach. Be concise.";
  return base + offlineActivity(getOutbox());
}

export async function askCoach(
  message: string,
  history: ChatMessage[],
  onText: (t: string) => void,
  onSource: (s: CoachSource) => void = () => {},
): Promise<CoachResult> {
  const r = await withFallback(
    () => streamFromServer("/api/chat", { message }, onText),
    {
      maxTokens: 600,
      messages: () => [
        { role: "system", content: localSystemPrompt() },
        // The small model has a 4k-token window: send only recent, trimmed history.
        ...history.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 600) })),
        { role: "user", content: message },
      ],
    },
    onText,
    onSource,
  );
  if (r.source === "pc" && r.text) {
    // Keep the phone's copy current so the conversation is still there offline.
    const chat = getCache().chat ?? [];
    updateCache({
      chat: [...chat, { role: "user", content: message, created_at: now() }, { role: "assistant", content: r.text, created_at: now() }],
    });
  }
  if (r.source === "phone" && r.text) {
    // The PC stores the user's message itself when it is reachable; otherwise queue both.
    if (!r.pcReachable) addToOutbox({ type: "chat", client_id: newId(), data: { role: "user", content: message, created_at: now() } });
    addToOutbox({ type: "chat", client_id: newId(), data: { role: "assistant", content: r.text, created_at: now() } });
    void syncNow();
  }
  return r;
}

export async function generatePlan(
  kind: Kind,
  extra: string,
  onText: (t: string) => void,
  onSource: (s: CoachSource) => void = () => {},
): Promise<CoachResult> {
  const r = await withFallback(
    () => streamFromServer(`/api/plans/${kind}`, { extra_instructions: extra }, onText),
    {
      maxTokens: 1500,
      messages: () => {
        const prompt = getCache().kit?.plan_prompts[kind] ?? `Create my ${kind} plan.`;
        return [
          { role: "system", content: localSystemPrompt() },
          { role: "user", content: prompt + (extra.trim() ? `\n\nAdditional instructions from me: ${extra.trim()}` : "") },
        ];
      },
    },
    onText,
    onSource,
  );
  if (r.source === "phone" && r.text) {
    addToOutbox({ type: "plan", client_id: newId(), data: { kind, content: r.text, created_at: now() } });
    void syncNow();
  }
  return r;
}

export async function formFeedback(
  s: FormSession,
  onText: (t: string) => void,
  onSource: (s: CoachSource) => void = () => {},
): Promise<CoachResult> {
  const fromPc = s.id
    ? () => streamFromServer(`/api/form-sessions/${s.id}/feedback`, {}, onText)
    : () => Promise.reject(new OfflineError("Session not on the PC yet"));
  const r = await withFallback(
    fromPc,
    { maxTokens: 400, messages: () => [{ role: "system", content: localSystemPrompt() }, { role: "user", content: formFeedbackPrompt(s) }] },
    onText,
    onSource,
  );
  if (r.source === "phone" && r.text) {
    if (s.client_id) {
      updateOutboxItem(s.client_id, (i) => (i.type === "form_session" ? { ...i, data: { ...i.data, ai_feedback: r.text } } : i));
    } else if (s.id) {
      await request("PUT", `/api/form-sessions/${s.id}/feedback`, { text: r.text }).catch(() => {});
    }
  }
  return r;
}

// ---------- sync ----------

export async function refreshKit(): Promise<OfflineKit | undefined> {
  return cached("kit", () => request<OfflineKit>("GET", "/api/coach/offline-kit"));
}

let syncing: Promise<boolean> | null = null;

/** Upload the outbox to the PC. Returns true if the PC was reachable. */
export function syncNow(): Promise<boolean> {
  syncing ??= (async () => {
    const outbox = getOutbox();
    try {
      if (outbox.length) {
        const pick = <T extends string>(t: T) => outbox.filter((i) => i.type === t);
        await request("POST", "/api/sync", {
          workouts: pick("workout").map((i) => ({ ...i.data, client_id: i.client_id })),
          form_sessions: pick("form_session").map((i) => ({ ...i.data, client_id: i.client_id })),
          chat_messages: pick("chat").map((i) => ({ ...i.data, client_id: i.client_id })),
          plans: pick("plan").map((i) => ({ ...i.data, client_id: i.client_id })),
        });
        removeFromOutbox(new Set(outbox.map((i) => i.client_id)));
      }
      await refreshKit();
      updateCache({ syncedAt: now() });
      return true;
    } catch (e) {
      if (e instanceof OfflineError || e instanceof HttpError) return false;
      throw e;
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

/** Keep trying to sync in the background while there is something to upload or the PC is offline. */
export function startBackgroundSync(intervalMs = 20000): () => void {
  void syncNow();
  const timer = setInterval(() => {
    if (getOutbox().length || getConnection() !== "online") void syncNow();
  }, intervalMs);
  const onOnline = () => void syncNow();
  window.addEventListener("online", onOnline);
  return () => {
    clearInterval(timer);
    window.removeEventListener("online", onOnline);
  };
}

// ---------- moving from phone-only mode to a PC ----------

/** Phone-only data that hasn't been uploaded to a PC yet, if any. */
export function pendingPhoneData(): LocalDb | null {
  if (isStandalone()) return null;
  const d = readDb();
  return d && (d.workouts.length || d.formSessions.length || d.chat.length || d.plans.length || d.profile.updated_at)
    ? d
    : null;
}

/** Upload everything from phone-only mode to the logged-in PC account. */
export async function uploadPhoneData(): Promise<void> {
  const d = readDb();
  if (!d) return;
  // client_ids make this safe to retry: the PC skips items it already has.
  const cid = (kind: string, i: number | string | undefined) => `phone-${kind}-${i}`;
  await request("POST", "/api/sync", {
    workouts: d.workouts.map((w) => ({ ...w, id: undefined, client_id: cid("w", w.id) })),
    form_sessions: d.formSessions.map((f) => ({ ...f, id: undefined, client_id: cid("f", f.id) })),
    chat_messages: d.chat.map((c, i) => ({ ...c, client_id: cid("c", `${i}-${c.created_at}`) })),
    plans: d.plans.map((p) => ({ ...p, id: undefined, client_id: cid("p", p.id) })),
  });
  if (d.profile.updated_at) {
    const { updated_at: _skip, ...profile } = d.profile;
    await saveProfile(profile as Profile);
  }
  archiveLocalDb();
  await refreshKit();
}
