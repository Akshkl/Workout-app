// Downloads the backup coach model (a small WebLLM model) into public/models so the app can
// serve it itself, e.g. from GitHub Pages. Run by the deploy workflow; optional for local dev.
//
//   node scripts/fetch-llm-model.mjs [outDir]
//   WEB_LLM_MODEL=Qwen2.5-0.5B-Instruct-q4f16_1-MLC node scripts/fetch-llm-model.mjs
import { createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { prebuiltAppConfig } from "@mlc-ai/web-llm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.argv[2] ?? join(root, "public", "models");
const modelId = process.env.WEB_LLM_MODEL ?? "Llama-3.2-1B-Instruct-q4f16_1-MLC";
// GitHub Pages refuses sites over 1 GB; leave room for the rest of the app.
const MAX_MB = Number(process.env.WEB_LLM_MAX_MB ?? 950);

const record = prebuiltAppConfig.model_list.find((m) => m.model_id === modelId);
if (!record) throw new Error(`Unknown WebLLM model: ${modelId}`);
// MODEL_BASE_URL / MODEL_LIB_URL let tests point at a mirror.
const modelBase = (process.env.MODEL_BASE_URL ?? record.model).replace(/\/$/, "") + "/resolve/main/";
const libUrl = process.env.MODEL_LIB_URL ?? record.model_lib;
const libName = libUrl.split("/").pop();
const dest = join(outDir, modelId, "resolve", "main");
mkdirSync(dest, { recursive: true });

async function get(url, { optional = false } = {}) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url).catch((e) => ({ ok: false, status: e.message }));
    if (res.ok) return res;
    if (optional && res.status === 404) return null;
    if (attempt >= 4) throw new Error(`GET ${url} failed: ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

async function download(url, file, expectedBytes) {
  if (existsSync(file) && (expectedBytes === undefined || statSync(file).size === expectedBytes)) return;
  mkdirSync(dirname(file), { recursive: true });
  const res = await get(url);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
  if (expectedBytes !== undefined && statSync(file).size !== expectedBytes) {
    throw new Error(`Size mismatch for ${file}`);
  }
}

const config = await (await get(modelBase + "mlc-chat-config.json")).json();
writeFileSync(join(dest, "mlc-chat-config.json"), JSON.stringify(config));

// Newer WebLLM reads tensor-cache.json; older model repos only have ndarray-cache.json.
const cacheRes = (await get(modelBase + "tensor-cache.json", { optional: true })) ?? (await get(modelBase + "ndarray-cache.json"));
const tensorCache = await cacheRes.json();
writeFileSync(join(dest, "tensor-cache.json"), JSON.stringify(tensorCache));

const shards = [...new Map(tensorCache.records.map((r) => [r.dataPath, r.nbytes])).entries()];
const totalMb = shards.reduce((s, [, n]) => s + n, 0) / 1e6;
console.log(`${modelId}: ${shards.length} weight files, ${totalMb.toFixed(0)} MB`);
if (totalMb > MAX_MB) throw new Error(`Model is ${totalMb.toFixed(0)} MB, over the ${MAX_MB} MB limit for GitHub Pages`);

for (const name of config.tokenizer_files ?? []) await download(modelBase + name, join(dest, name));
let done = 0;
for (const [path, bytes] of shards) {
  await download(modelBase + path, join(dest, path), bytes);
  done++;
  if (done % 5 === 0 || done === shards.length) console.log(`  ${done}/${shards.length} weight files`);
}
await download(libUrl, join(outDir, libName));

const manifest = {
  model_id: modelId,
  model_lib: libName,
  size_mb: Math.round(totalMb),
  context_window_size: record.overrides?.context_window_size ?? 4096,
};
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log("Wrote", join(outDir, "manifest.json"));
