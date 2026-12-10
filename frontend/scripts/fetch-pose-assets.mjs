// Copies MediaPipe's WASM runtime and downloads the pose model into public/mediapipe,
// so form checks run fully offline. Without this step the app falls back to the CDN.
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "mediapipe");
const wasmSrc = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
mkdirSync(join(out, "wasm"), { recursive: true });
for (const f of readdirSync(wasmSrc)) copyFileSync(join(wasmSrc, f), join(out, "wasm", f));
console.log("Copied WASM runtime");

const models = ["lite", "full"];
for (const variant of models) {
  const dest = join(out, `pose_landmarker_${variant}.task`);
  if (existsSync(dest)) continue;
  const url = `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${variant}/float16/1/pose_landmarker_${variant}.task`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`Downloaded pose_landmarker_${variant}.task`);
}
