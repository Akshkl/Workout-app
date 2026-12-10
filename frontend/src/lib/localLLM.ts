/**
 * The backup coach: a small model that runs on the phone's GPU (WebGPU) via WebLLM.
 * Its files are served from this site (GitHub Pages), see scripts/fetch-llm-model.mjs.
 */
import type { AppConfig, ChatCompletionMessageParam, WebWorkerMLCEngine } from "@mlc-ai/web-llm";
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

let engine: Promise<WebWorkerMLCEngine> | null = null;

/** Download (first time) and load the model into memory. */
export function loadLocalModel(): Promise<WebWorkerMLCEngine> {
  if (engine) return engine;
  engine = (async () => {
    const manifest = await loadManifest();
    if (!manifest) throw new Error("The backup model isn't included in this build of the app.");
    setStatus({ state: "loading", manifest, progress: 0, text: "Starting…" });
    const { CreateWebWorkerMLCEngine } = await import("@mlc-ai/web-llm");
    const worker = new Worker(new URL("./llmWorker.ts", import.meta.url), { type: "module" });
    try {
      const e = await CreateWebWorkerMLCEngine(worker, manifest.model_id, {
        appConfig: appConfig(manifest),
        initProgressCallback: (p) => setStatus({ state: "loading", manifest, progress: p.progress, text: p.text }),
      });
      setStatus({ state: "ready", manifest });
      return e;
    } catch (err) {
      worker.terminate();
      engine = null;
      setStatus({ state: "error", manifest, reason: (err as Error).message });
      throw err;
    }
  })();
  return engine;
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
