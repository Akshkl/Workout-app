/** Talking to the PC server: where it is, who is logged in, and whether it is reachable. */
import { useSyncExternalStore } from "react";
import * as phone from "./localServer";

const SERVER_KEY = "wa.server";
const AUTH_KEY = "wa.auth";
const MODE_KEY = "wa.mode";

// ---------- phone-only mode ----------

/** True when the app runs without a PC: data on the phone, coach via a cloud AI provider. */
export const isStandalone = () => localStorage.getItem(MODE_KEY) === "standalone";

export function startStandalone(name: string) {
  phone.createLocalDb(name);
  localStorage.setItem(MODE_KEY, "standalone");
  setAuth({ token: "phone", user: { id: 0, username: name || "me" } });
}

/** Leave phone-only mode (e.g. to connect a PC). Phone data is kept so it can be uploaded. */
export function leaveStandalone() {
  localStorage.removeItem(MODE_KEY);
  setAuth(null);
}

// ---------- server URL ----------

/** In `npm run dev` on the PC, the Vite proxy forwards /api, so no server URL is needed. */
const isLocalDev = import.meta.env.DEV && ["localhost", "127.0.0.1"].includes(location.hostname);

export function getServerUrl(): string | null {
  return localStorage.getItem(SERVER_KEY) ?? (isLocalDev ? "" : null);
}

export function setServerUrl(url: string) {
  localStorage.setItem(SERVER_KEY, url.trim().replace(/\/+$/, ""));
}

/** Pick up `?server=...` from the link printed by serve.py, then tidy the address bar. */
export function readServerFromLink() {
  const params = new URLSearchParams(location.search);
  const server = params.get("server");
  if (!server) return;
  if (isStandalone()) leaveStandalone(); // opening a PC link switches to that PC
  setServerUrl(server);
  params.delete("server");
  const qs = params.toString();
  history.replaceState(null, "", location.pathname + (qs ? `?${qs}` : "") + location.hash);
}

// ---------- auth ----------

export interface Auth { token: string; user: { id: number; username: string } }

export function getAuth(): Auth | null {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null");
  } catch {
    return null;
  }
}

export function setAuth(auth: Auth | null) {
  if (auth) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
  else localStorage.removeItem(AUTH_KEY);
  authListeners.forEach((l) => l());
}

const authListeners = new Set<() => void>();
export function useAuth(): Auth | null {
  return useSyncExternalStore(
    (l) => (authListeners.add(l), () => authListeners.delete(l)),
    () => localStorage.getItem(AUTH_KEY),
  ) ? getAuth() : null;
}

// ---------- connection status ----------

export type Connection = "online" | "offline" | "unknown";
let connection: Connection = "unknown";
const connListeners = new Set<() => void>();

export function setConnection(c: Connection) {
  if (c === connection) return;
  connection = c;
  connListeners.forEach((l) => l());
}
export const getConnection = () => connection;
export function useConnection(): Connection {
  return useSyncExternalStore((l) => (connListeners.add(l), () => connListeners.delete(l)), () => connection);
}

// ---------- requests ----------

/** The PC server could not be reached (PC off, tunnel down, no internet). */
export class OfflineError extends Error {}
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Cloudflare answers 502/530 when the tunnel is up but the PC behind it isn't.
const UNREACHABLE = new Set([502, 503, 504, 521, 522, 523, 530]);

export async function rawFetch(path: string, init: RequestInit = {}, timeoutMs = 10000): Promise<Response> {
  const base = getServerUrl();
  if (base === null) throw new OfflineError("No server configured");
  const auth = getAuth();
  const headers = new Headers(init.headers);
  if (auth) headers.set("Authorization", `Bearer ${auth.token}`);
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(base + path, { ...init, headers, signal: ctrl.signal });
  } catch {
    setConnection("offline");
    throw new OfflineError("Can't reach your PC server");
  } finally {
    clearTimeout(timer);
  }
  if (UNREACHABLE.has(res.status)) {
    setConnection("offline");
    throw new OfflineError("Your PC server isn't responding");
  }
  setConnection("online");
  if (res.status === 401 && auth && !path.startsWith("/api/auth/")) {
    setAuth(null); // token expired or revoked
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch { /* not JSON */ }
    throw new HttpError(res.status, typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return res;
}

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (isStandalone()) {
    setConnection("online");
    try {
      return (await phone.handle(method, path, body)) as T;
    } catch (e) {
      if (e instanceof phone.NotFound) throw new HttpError(404, e.message);
      throw e;
    }
  }
  const res = await rawFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.status === 204 ? (undefined as T) : res.json();
}

const ERROR_MARKER = "[[coach-error]]";

/**
 * POST and stream the coach's reply. Calls onText with the full text so far.
 * Throws OfflineError if the server can't be reached at all (so the caller can fall back).
 */
export async function streamFromServer(
  path: string,
  body: unknown,
  onText: (text: string) => void,
): Promise<{ text: string; error?: string }> {
  if (isStandalone()) {
    setConnection("online");
    return phone.stream(path, body, onText);
  }
  // Generous timeout for the first byte: a big model may take a while to load.
  const res = await rawFetch(path, { method: "POST", body: JSON.stringify(body ?? {}) }, 120000);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      const at = text.indexOf(ERROR_MARKER);
      onText(at >= 0 ? text.slice(0, at).trimEnd() : text);
    }
  } catch {
    return { text, error: "Connection to your PC was lost mid-reply" };
  }
  const at = text.indexOf(ERROR_MARKER);
  if (at >= 0) return { text: text.slice(0, at).trimEnd(), error: text.slice(at + ERROR_MARKER.length).trim() };
  return { text };
}
