/**
 * Per-user copy of the server data kept on the phone, plus an outbox of things created while
 * the PC was unreachable. Stored in localStorage (the data is small text).
 */
import { useSyncExternalStore } from "react";
import { getAuth } from "./http";
import type { ChatMessage, FormSession, OfflineKit, Plan, Profile, Targets, Workout } from "./types";

export interface Cache {
  profile?: Profile;
  targets?: Targets;
  workouts?: Workout[];
  formSessions?: FormSession[];
  chat?: ChatMessage[];
  plans?: Partial<Record<"workout" | "diet", Plan | null>>;
  kit?: OfflineKit;
  syncedAt?: string;
}

export type OutboxItem =
  | { type: "workout"; client_id: string; data: Workout }
  | { type: "form_session"; client_id: string; data: Omit<FormSession, "id"> }
  | { type: "chat"; client_id: string; data: ChatMessage }
  | { type: "plan"; client_id: string; data: { kind: "workout" | "diet"; content: string; created_at: string } };

const key = (name: string) => `wa.${getAuth()?.user.id ?? "anon"}.${name}`;

function read<T>(name: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key(name)) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function write(name: string, value: unknown) {
  localStorage.setItem(key(name), JSON.stringify(value));
  listeners.forEach((l) => l());
}

export const getCache = () => read<Cache>("cache", {});
export const updateCache = (patch: Partial<Cache>) => write("cache", { ...getCache(), ...patch });

export const getOutbox = () => read<OutboxItem[]>("outbox", []);
export function addToOutbox(item: OutboxItem) {
  write("outbox", [...getOutbox(), item]);
}
export function removeFromOutbox(ids: Set<string>) {
  write("outbox", getOutbox().filter((i) => !ids.has(i.client_id)));
}
export function updateOutboxItem(clientId: string, fn: (i: OutboxItem) => OutboxItem) {
  write("outbox", getOutbox().map((i) => (i.client_id === clientId ? fn(i) : i)));
}

const listeners = new Set<() => void>();
/** Number of items waiting to be uploaded to the PC. */
export function usePendingCount(): number {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => getOutbox().length,
  );
}

export const newId = () =>
  crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
