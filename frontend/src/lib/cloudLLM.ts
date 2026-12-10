/**
 * Coach for phone-only mode: a cloud AI provider with an OpenAI-compatible API, called straight
 * from the phone with the user's own API key. The key is stored only on this phone.
 */

export interface CloudConfig {
  provider: string; // preset id or "custom"
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface Preset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  keyUrl: string;
  note: string;
}

// Model names change over time; the user can edit the model field in Settings.
export const PRESETS: Preset[] = [
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    keyUrl: "https://console.groq.com/keys",
    note: "Free tier with daily limits; very fast.",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Free tier with daily limits.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct:free",
    keyUrl: "https://openrouter.ai/keys",
    note: "Many models; those ending in :free cost nothing but have tight limits.",
  },
];

const KEY = "wa.cloud";

export function getCloudConfig(): CloudConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? "null") as CloudConfig | null;
    return c?.apiKey && c.baseUrl && c.model ? c : null;
  } catch {
    return null;
  }
}

export function setCloudConfig(c: CloudConfig | null) {
  if (c) localStorage.setItem(KEY, JSON.stringify({ ...c, baseUrl: c.baseUrl.trim().replace(/\/+$/, "") }));
  else localStorage.removeItem(KEY);
}

export class CloudError extends Error {}

export interface ChatMsg { role: "system" | "user" | "assistant"; content: string }

function explain(status: number, detail: string): string {
  if (status === 401 || status === 403) return "The AI provider rejected your API key. Check it in Settings.";
  if (status === 404) return `The AI provider doesn't know the model you set. Pick another in Settings. (${detail})`;
  if (status === 429) return "You've hit the AI provider's free limit for now. Try again later, or switch provider in Settings.";
  return `The AI provider returned an error (${status}): ${detail}`;
}

/** Stream a chat reply. Calls onText with the full text so far. */
export async function streamCloud(
  messages: ChatMsg[],
  onText: (text: string) => void,
  config: CloudConfig | null = getCloudConfig(),
  maxTokens = 2000,
): Promise<string> {
  if (!config) throw new CloudError("Add your AI provider key in Settings to use the coach without a PC.");
  let res: Response;
  try {
    res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, messages, stream: true, temperature: 0.6, max_tokens: maxTokens }),
    });
  } catch {
    throw new CloudError("Couldn't reach the AI provider. Check your internet connection.");
  }
  if (!res.ok || !res.body) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body?.error?.message ?? body?.[0]?.error?.message ?? JSON.stringify(body).slice(0, 200);
    } catch { /* not JSON */ }
    throw new CloudError(explain(res.status, detail));
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const data = line.trim();
      if (!data.startsWith("data:")) continue;
      const payload = data.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const json = JSON.parse(payload);
        if (json.error) throw new CloudError(`AI provider error: ${json.error.message ?? JSON.stringify(json.error)}`);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) {
          text += delta;
          onText(text);
        }
      } catch (e) {
        if (e instanceof CloudError) throw e; // ignore partial/keep-alive lines
      }
    }
  }
  return text;
}

/** Quick check that the key and model work. Returns null if fine, or an error message. */
export async function testCloud(config: CloudConfig): Promise<string | null> {
  try {
    await streamCloud([{ role: "user", content: "Reply with the single word: ready" }], () => {}, config, 5);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}
