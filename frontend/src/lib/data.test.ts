import { beforeEach, describe, expect, it, vi } from "vitest";

// Minimal browser globals for the modules under test.
const mem = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
vi.stubGlobal("location", { hostname: "phone", pathname: "/", search: "", hash: "" });

const server = vi.hoisted(() => ({ online: true, llmError: "", calls: [] as string[], bodies: [] as any[] }));
const phone = vi.hoisted(() => ({ available: true, prompts: [] as unknown[] }));

vi.mock("./http", async (orig) => {
  const real = await orig<typeof import("./http")>();
  return {
    ...real,
    getConnection: () => (server.online ? "online" : "offline"),
    request: vi.fn(async (method: string, path: string, body?: unknown) => {
      server.calls.push(`${method} ${path}`);
      server.bodies.push(body);
      if (!server.online) throw new real.OfflineError("down");
      if (path === "/api/chat/history") return [];
      if (path === "/api/coach/offline-kit") return { system_prompt: "KIT PROMPT", plan_prompts: { workout: "W", diet: "D" } };
      return {};
    }),
    streamFromServer: vi.fn(async (_path: string, _body: unknown, onText: (t: string) => void) => {
      if (!server.online) throw new real.OfflineError("down");
      if (server.llmError) return { text: "", error: server.llmError };
      onText("PC reply");
      return { text: "PC reply" };
    }),
  };
});

vi.mock("./localLLM", () => ({
  errorText: (e: unknown) => (e as Error)?.message ?? String(e),
  localModelAvailable: () => phone.available,
  getLocalStatus: () => ({ state: phone.available ? "ready" : "not-downloaded" }),
  streamLocal: vi.fn(async (messages: unknown[], onText: (t: string) => void) => {
    phone.prompts.push(messages);
    onText("Phone reply");
    return "Phone reply";
  }),
}));

const data = await import("./data");
const { getOutbox } = await import("./store");

beforeEach(() => {
  mem.clear();
  Object.assign(server, { online: true, llmError: "", calls: [], bodies: [] });
  Object.assign(phone, { available: true, prompts: [] });
});

describe("coach fallback", () => {
  it("uses the PC when it is reachable", async () => {
    const r = await data.askCoach("hi", [], () => {});
    expect(r).toMatchObject({ source: "pc", text: "PC reply" });
    expect(getOutbox()).toEqual([]);
  });

  it("uses the phone model when the PC is offline and queues the conversation", async () => {
    await data.refreshKit(); // cached while online
    server.online = false;
    await data.addWorkout({ title: "Offline legs", exercises: [{ name: "Squat", sets: [{ reps: 5 }] }] });
    const r = await data.askCoach("what now?", [], () => {});
    expect(r).toMatchObject({ source: "phone", text: "Phone reply" });
    const system = (phone.prompts[0] as { content: string }[])[0].content;
    expect(system).toContain("KIT PROMPT");
    expect(system).toContain('Workout "Offline legs"'); // knows what was logged offline
    expect(getOutbox().map((i) => i.type)).toEqual(["workout", "chat", "chat"]);
  });

  it("falls back to the phone when the PC is up but its model is not", async () => {
    server.llmError = "Is Ollama running?";
    const r = await data.askCoach("hi", [], () => {});
    expect(r.source).toBe("phone");
    // The PC already stored the user's message, so only the reply is uploaded (right away).
    await vi.waitFor(() => expect(server.calls).toContain("POST /api/sync"));
    const upload = server.bodies[server.calls.indexOf("POST /api/sync")];
    expect(upload.chat_messages.map((m: { role: string }) => m.role)).toEqual(["assistant"]);
    await vi.waitFor(() => expect(getOutbox()).toEqual([]));
  });

  it("explains what to do when there is no backup model", async () => {
    server.online = false;
    phone.available = false;
    const r = await data.askCoach("hi", [], () => {});
    expect(r.error).toMatch(/Download the backup coach/);
  });
});

describe("sync", () => {
  it("uploads the outbox when the PC is back, then clears it", async () => {
    server.online = false;
    await data.addWorkout({ title: "A", exercises: [] });
    expect(await data.syncNow()).toBe(false);
    expect(getOutbox()).toHaveLength(1);
    server.online = true;
    expect(await data.syncNow()).toBe(true);
    expect(server.calls).toContain("POST /api/sync");
    expect(getOutbox()).toEqual([]);
  });
});
