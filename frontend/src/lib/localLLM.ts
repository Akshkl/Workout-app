/**
 * The backup coach: a small model that runs on the phone's GPU (WebGPU) via WebLLM.
 * Its files are served from this site (GitHub Pages), see scripts/fetch-llm-model.mjs.
 */
import type { AppConfig, ChatCompletionMessageParam, MLCEngineInterface } from "@mlc-ai/web-llm";
import { useSyncExternalStore } from "react";

export interface ModelManifest {
  model_id: string;
  model_lib: string; // file name inside models/
  size_mb: number;
  context_window_size: number;
}

export type LocalStatus =
  | { state: "unsupported"; reason: string }
  | { state: "not-downloaded"; manifest: ModelManifest }
  | { state: "loading"; manifest: ModelManifest; progress: number; text: string }
  | { state: "ready"; manifest: ModelManifest }
  | { state: "downloaded"; manifest: ModelManifest } // in phone storage, not loaded into memory yet
  | { state: "error"; manifest?: ModelManifest; reason: string }
  | { state: "checking" };

const modelsBase = () => new URL("models/", new URL(import.meta.env.BASE_URL, location.origin)).href;

let status: LocalStatus = { state: "checking" };
const listeners = new Set<() => void>();
function setStatus(s: LocalStatus) {
  status = s;
  listeners.forEach((l) => l());
}
export const getLocalStatus = () => status;
export function useLocalStatus(): LocalStatus {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => status);
}

// Set while the model is loading. If it's still set when the app starts again, the page was
// closed mid-load, which on phones almost always means the browser ran out of memory.
const LOADING_KEY = "wa.llm.loading";
const ERROR_KEY = "wa.llm.lastError";

/** Turn whatever was thrown (Error, string, GPU error object, worker message…) into readable text. */
export function errorText(e: unknown): string {
  if (e == null) return "unknown error";
  if (typeof e === "string") return e || "unknown error";
  const o = e as { message?: unknown; reason?: unknown; name?: unknown; type?: unknown };
  for (const v of [o.message, o.reason, o.type]) {
    if (typeof v === "string" && v) return typeof o.name === "string" && o.name && o.name !== "Error" ? `${o.name}: ${v}` : v;
    if (v && typeof v === "object") return errorText(v);
  }
  if (typeof o.name === "string" && o.name) return o.name;
  try {
    const j = JSON.stringify(e);
    if (j && j !== "{}") return j;
  } catch { /* circular */ }
  const str = String(e);
  return str === "[object Object]" ? `${(e as object).constructor?.name ?? "Object"} with no message` : str;
}

const MEMORY_HINT =
  "The phone's GPU probably ran out of memory while writing the answer. Close other apps and browser tabs, then try again.";

function rememberError(reason: string) {
  localStorage.setItem(ERROR_KEY, JSON.stringify({ reason, at: new Date().toISOString() }));
}
export function lastLoadError(): { reason: string; at: string } | null {
  try {
    return JSON.parse(localStorage.getItem(ERROR_KEY) ?? "null");
  } catch {
    return null;
  }
}

const CRASH_HINT =
  "The last attempt to load the backup coach stopped suddenly. Your phone's browser most likely ran out of " +
  "memory. Close other tabs and apps and try again; if it keeps happening, this phone can't run it.";

/** Check the phone's GPU can run the model, before spending time loading it. */
async function gpuProblem(): Promise<string | null> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<any> } }).gpu;
  if (!gpu) return "This browser has no WebGPU. Use Chrome on Android, or Safari on iOS 26 or later.";
  let adapter: any;
  try {
    adapter = await gpu.requestAdapter();
  } catch {
    adapter = null;
  }
  if (!adapter) return "This browser has WebGPU but couldn't get access to the phone's GPU.";
  if (!adapter.features?.has("shader-f16")) {
    return "This phone's browser doesn't support 16-bit GPU maths (WebGPU shader-f16), which this model needs.";
  }
  return null;
}

let manifestPromise: Promise<ModelManifest | null> | null = null;
function loadManifest(): Promise<ModelManifest | null> {
  manifestPromise ??= fetch(modelsBase() + "manifest.json")
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return manifestPromise;
}

type Backend = "cache" | "indexeddb";
const BACKEND_KEY = "wa.llm.cache";

/** Safari loses big files (our largest is 125 MB) in the Cache API, so iPhones/Macs use IndexedDB. */
function isSafari() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua));
}
function backend(): Backend {
  const saved = localStorage.getItem(BACKEND_KEY);
  if (saved === "cache" || saved === "indexeddb") return saved;
  return isSafari() ? "indexeddb" : "cache";
}

/** A file came back empty or short from storage: the saved copy is broken, not the model. */
const brokenCache = (msg: string) => /exceeds shard size|shard size 0|Unexpected end|NotReadableError/i.test(msg);

function appConfig(m: ModelManifest, cacheBackend: Backend = backend()): AppConfig {
  return {
    cacheBackend,
    model_list: [
      {
        model: modelsBase() + m.model_id + "/",
        model_id: m.model_id,
        model_lib: modelsBase() + m.model_lib,
        low_resource_required: true,
        // iPhones give a web page much less memory: a smaller context window keeps the model's cache small.
        overrides: { context_window_size: isIOS() ? Math.min(2048, m.context_window_size) : m.context_window_size },
      },
    ],
  };
}

/** Work out whether the backup coach can run here and whether it's already downloaded. */
export async function checkLocalModel(): Promise<LocalStatus> {
  if (status.state === "loading" || status.state === "ready") return status;
  if (localStorage.getItem(LOADING_KEY)) {
    localStorage.removeItem(LOADING_KEY);
    rememberError(CRASH_HINT);
    const manifest = await loadManifest();
    setStatus({ state: "error", manifest: manifest ?? undefined, reason: CRASH_HINT });
    return status;
  }
  if (!("gpu" in navigator)) {
    setStatus({
      state: "unsupported",
      reason: "This browser has no WebGPU. Use Chrome on Android, or Safari on iOS 26+.",
    });
    return status;
  }
  const manifest = await loadManifest();
  if (!manifest) {
    setStatus({ state: "unsupported", reason: "The backup model isn't included in this build of the app." });
    return status;
  }
  const { hasModelInCache, deleteModelAllInfoInCache } = await import("@mlc-ai/web-llm");
  if (backend() === "indexeddb") {
    // Free the space taken by an older copy saved in the Cache API (Safari breaks the biggest file there).
    const old = appConfig(manifest, "cache");
    if (await hasModelInCache(manifest.model_id, old).catch(() => false)) {
      await deleteModelAllInfoInCache(manifest.model_id, old).catch(() => {});
    }
  }
  const cached = await hasModelInCache(manifest.model_id, appConfig(manifest)).catch(() => false);
  setStatus({ state: cached ? "downloaded" : "not-downloaded", manifest });
  return status;
}

let engine: Promise<MLCEngineInterface> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** iPhone/iPad (every browser there uses Safari's engine and its tight memory limit). */
export function isIOS() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Free the model's memory; it reloads from the phone's storage (no download) on the next question. */
export async function unloadLocalModel() {
  clearTimeout(idleTimer);
  if (!engine) return;
  const e = engine;
  engine = null;
  const m = await loadManifest();
  if (m && status.state === "ready") setStatus({ state: "downloaded", manifest: m });
  (await e.catch(() => null))?.unload().catch(() => {});
}

// On an iPhone, a page holding ~1 GB of model is the first thing the system closes ("Can't open this
// page"), especially in the background. So free it when the app is hidden, and after a quiet minute.
const IDLE_MS = 60_000;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && isIOS()) void unloadLocalModel();
  });
}
function scheduleIdleUnload() {
  clearTimeout(idleTimer);
  if (isIOS()) idleTimer = setTimeout(() => void unloadLocalModel(), IDLE_MS);
}

/** Download (first time) and load the model into memory. */
export function loadLocalModel(): Promise<MLCEngineInterface> {
  if (engine) return engine;
  engine = (async () => {
    const manifest = await loadManifest();
    if (!manifest) throw new Error("The backup model isn't included in this build of the app.");
    setStatus({ state: "loading", manifest, progress: 0, text: "Checking your phone's GPU…" });
    const fail = (reason: string): never => {
      localStorage.removeItem(LOADING_KEY);
      rememberError(reason);
      engine = null;
      setStatus({ state: "error", manifest, reason });
      throw new Error(reason);
    };
    const problem = await gpuProblem();
    if (problem) fail(problem);

    const webllm = await import("@mlc-ai/web-llm");
    localStorage.setItem(LOADING_KEY, new Date().toISOString());

    const attempt = async (): Promise<MLCEngineInterface> => {
      const config = {
        appConfig: appConfig(manifest),
        initProgressCallback: (p: { progress: number; text: string }) =>
          setStatus({ state: "loading", manifest, progress: p.progress, text: p.text }),
      };
      let workerError = "";
      // Preferred: a background thread, so the app stays responsive while the model thinks.
      const worker = new Worker(new URL("./llmWorker.ts", import.meta.url), { type: "module" });
      try {
        return await webllm.CreateWebWorkerMLCEngine(worker, manifest.model_id, config);
      } catch (err) {
        worker.terminate();
        workerError = errorText(err);
        if (brokenCache(workerError)) throw err;
      }
      // Some browsers (notably Safari) don't give background threads GPU access: retry on the page.
      setStatus({ state: "loading", manifest, progress: 0, text: "Retrying without a background thread…" });
      try {
        return await webllm.CreateMLCEngine(manifest.model_id, config);
      } catch (err) {
        throw new Error(`${errorText(err)} (background thread: ${workerError})`);
      }
    };

    try {
      let e: MLCEngineInterface;
      try {
        e = await attempt();
      } catch (err) {
        const msg = errorText(err);
        if (!brokenCache(msg)) throw err;
        // The saved copy is damaged: throw it away (in every storage type) and download again into IndexedDB.
        setStatus({ state: "loading", manifest, progress: 0, text: "Saved copy was damaged. Downloading it again…" });
        await clearAllCaches(manifest);
        localStorage.setItem(BACKEND_KEY, "indexeddb");
        e = await attempt();
      }
      localStorage.removeItem(LOADING_KEY);
      setStatus({ state: "ready", manifest });
      scheduleIdleUnload();
      return e;
    } catch (err) {
      return fail(errorText(err));
    }
  })();
  return engine;
}

/** Technical details to send when the backup coach doesn't work. */
export async function diagnostics(): Promise<string> {
  const lines = [`Browser: ${navigator.userAgent}`];
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<any> } }).gpu;
  if (!gpu) lines.push("WebGPU: not available");
  else {
    try {
      const a = await gpu.requestAdapter();
      if (!a) lines.push("WebGPU: available, but no GPU adapter");
      else {
        const info = a.info ?? {};
        lines.push(
          `WebGPU adapter: ${[info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(" ") || "unknown"}`,
          `shader-f16: ${a.features.has("shader-f16") ? "yes" : "NO"}`,
          `maxBufferSize: ${Math.round(a.limits.maxBufferSize / 2 ** 20)} MB`,
          `maxStorageBufferBindingSize: ${Math.round(a.limits.maxStorageBufferBindingSize / 2 ** 20)} MB`,
        );
      }
    } catch (e) {
      lines.push(`WebGPU adapter error: ${(e as Error).message}`);
    }
  }
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) lines.push(`Storage: ${Math.round((est.usage ?? 0) / 1e6)} MB used of ${Math.round((est.quota ?? 0) / 1e6)} MB`);
  } catch { /* not supported */ }
  const m = await loadManifest();
  lines.push(`Model: ${m ? `${m.model_id} (${m.size_mb} MB)` : "not in this build"}`, `Status: ${status.state}`, `Storage type: ${backend()}`);
  if (m) {
    // Does the site serve the biggest file in full? (Expect 131334144 bytes.)
    try {
      const r = await fetch(modelsBase() + m.model_id + "/resolve/main/params_shard_0.bin", { headers: { Range: "bytes=0-0" }, cache: "no-store" });
      lines.push(`Largest file on site: HTTP ${r.status}, ${r.headers.get("content-range") ?? r.headers.get("content-length") ?? "size unknown"}`);
      await r.body?.cancel();
    } catch (e) {
      lines.push(`Largest file on site: fetch failed (${(e as Error).message})`);
    }
  }
  const err = lastLoadError();
  if (err) lines.push(`Last error (${err.at}): ${err.reason}`);
  return lines.join("\n");
}

async function clearAllCaches(manifest: ModelManifest) {
  const { deleteModelAllInfoInCache } = await import("@mlc-ai/web-llm");
  for (const b of ["cache", "indexeddb"] as const) {
    await deleteModelAllInfoInCache(manifest.model_id, appConfig(manifest, b)).catch(() => {});
  }
}

export async function deleteLocalModel() {
  const manifest = await loadManifest();
  if (!manifest) return;
  if (engine) {
    (await engine.catch(() => null))?.unload();
    engine = null;
  }
  await clearAllCaches(manifest);
  setStatus({ state: "not-downloaded", manifest });
}

/** True if the backup coach can answer without asking the user to download anything. */
export const localModelAvailable = () => ["ready", "downloaded"].includes(status.state);

export async function streamLocal(
  messages: ChatCompletionMessageParam[],
  onText: (text: string) => void,
  maxTokens = 800,
): Promise<string> {
  clearTimeout(idleTimer);
  const e = await loadLocalModel();
  let text = "";
  try {
    const chunks = await e.chat.completions.create({ messages, stream: true, max_tokens: maxTokens, temperature: 0.6 });
    for await (const chunk of chunks) {
      text += chunk.choices[0]?.delta?.content ?? "";
      onText(text);
    }
    scheduleIdleUnload();
    return text;
  } catch (err) {
    let reason = errorText(err);
    if (/unknown error|no message|device.*lost|out of memory|OperationError/i.test(reason)) reason += `. ${MEMORY_HINT}`;
    rememberError(`While answering: ${reason}`);
    // The engine may be unusable now (e.g. GPU device lost): start fresh next time.
    engine = null;
    const manifest = await loadManifest();
    if (manifest) setStatus({ state: "downloaded", manifest });
    void e.unload().catch(() => {});
    throw new Error(reason);
  }
}
