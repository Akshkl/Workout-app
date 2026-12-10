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

function appConfig(m: ModelManifest): AppConfig {
  return {
    model_list: [
      {
        model: modelsBase() + m.model_id + "/",
        model_id: m.model_id,
        model_lib: modelsBase() + m.model_lib,
        low_resource_required: true,
        overrides: { context_window_size: m.context_window_size },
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
  const { hasModelInCache } = await import("@mlc-ai/web-llm");
  const cached = await hasModelInCache(manifest.model_id, appConfig(manifest)).catch(() => false);
  setStatus({ state: cached ? "downloaded" : "not-downloaded", manifest });
  return status;
}

let engine: Promise<MLCEngineInterface> | null = null;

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
    const config = {
      appConfig: appConfig(manifest),
      initProgressCallback: (p: { progress: number; text: string }) =>
        setStatus({ state: "loading", manifest, progress: p.progress, text: p.text }),
    };
    localStorage.setItem(LOADING_KEY, new Date().toISOString());
    let workerError = "";
    // Preferred: a background thread, so the app stays responsive while the model thinks.
    const worker = new Worker(new URL("./llmWorker.ts", import.meta.url), { type: "module" });
    try {
      const e = await webllm.CreateWebWorkerMLCEngine(worker, manifest.model_id, config);
      localStorage.removeItem(LOADING_KEY);
      setStatus({ state: "ready", manifest });
      return e;
    } catch (err) {
      worker.terminate();
      workerError = (err as Error).message || String(err);
    }
    // Some browsers (notably Safari) don't give background threads GPU access: retry on the page.
    try {
      setStatus({ state: "loading", manifest, progress: 0, text: "Retrying without a background thread…" });
      const e = await webllm.CreateMLCEngine(manifest.model_id, config);
      localStorage.removeItem(LOADING_KEY);
      setStatus({ state: "ready", manifest });
      return e;
    } catch (err) {
      return fail(`${(err as Error).message || String(err)} (background thread: ${workerError})`);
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
  lines.push(`Model: ${m ? `${m.model_id} (${m.size_mb} MB)` : "not in this build"}`, `Status: ${status.state}`);
  const err = lastLoadError();
  if (err) lines.push(`Last error (${err.at}): ${err.reason}`);
  return lines.join("\n");
}

export async function deleteLocalModel() {
  const manifest = await loadManifest();
  if (!manifest) return;
  if (engine) {
    (await engine.catch(() => null))?.unload();
    engine = null;
  }
  const { deleteModelAllInfoInCache } = await import("@mlc-ai/web-llm");
  await deleteModelAllInfoInCache(manifest.model_id, appConfig(manifest));
  setStatus({ state: "not-downloaded", manifest });
}

/** True if the backup coach can answer without asking the user to download anything. */
export const localModelAvailable = () => ["ready", "downloaded"].includes(status.state);

export async function streamLocal(
  messages: ChatCompletionMessageParam[],
  onText: (text: string) => void,
  maxTokens = 800,
): Promise<string> {
  const e = await loadLocalModel();
  const chunks = await e.chat.completions.create({ messages, stream: true, max_tokens: maxTokens, temperature: 0.6 });
  let text = "";
  for await (const chunk of chunks) {
    text += chunk.choices[0]?.delta?.content ?? "";
    onText(text);
  }
  return text;
}
