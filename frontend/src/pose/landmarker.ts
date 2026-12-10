import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";

export type ModelVariant = "lite" | "full";

const CDN_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const cdnModel = (v: ModelVariant) =>
  `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${v}/float16/1/pose_landmarker_${v}.task`;

async function exists(url: string) {
  try {
    const r = await fetch(url, { method: "HEAD" });
    return r.ok && !(r.headers.get("content-type") ?? "").includes("text/html");
  } catch {
    return false;
  }
}

const local = (path: string) => `${import.meta.env.BASE_URL}mediapipe/${path}`;

const cache = new Map<ModelVariant, Promise<PoseLandmarker>>();

/** Load the pose model, preferring local files (npm run setup:pose) and falling back to the CDN. */
export function loadLandmarker(variant: ModelVariant): Promise<PoseLandmarker> {
  if (!cache.has(variant)) {
    const p = (async () => {
      const hasLocal = await exists(local(`pose_landmarker_${variant}.task`));
      const fileset = await FilesetResolver.forVisionTasks(hasLocal ? local("wasm") : CDN_WASM);
      const modelAssetPath = hasLocal ? local(`pose_landmarker_${variant}.task`) : cdnModel(variant);
      const create = (delegate: "GPU" | "CPU") =>
        PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath, delegate },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      try {
        return await create("GPU");
      } catch {
        return await create("CPU");
      }
    })();
    p.catch(() => cache.delete(variant));
    cache.set(variant, p);
  }
  return cache.get(variant)!;
}

/** Free the pose model's GPU memory (the phone coach needs it to write feedback). It reloads on the next start. */
export async function releaseLandmarkers() {
  const all = [...cache.values()];
  cache.clear();
  for (const p of all) {
    try {
      (await p).close();
    } catch { /* already gone */ }
  }
}
