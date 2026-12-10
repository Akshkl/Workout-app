import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
});
vi.stubGlobal("location", { hostname: "phone", pathname: "/", search: "", hash: "" });

/** Fake cloud provider: streams `reply` as OpenAI-style server-sent events. */
const cloud = { reply: "Do squats.", status: 200, requests: [] as any[] };
vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
  cloud.requests.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as any).Authorization });
  if (cloud.status !== 200) return new Response(JSON.stringify({ error: { message: "nope" } }), { status: cloud.status });
  const events = cloud.reply.split(" ").map((w, i) => `data: ${JSON.stringify({ choices: [{ delta: { content: (i ? " " : "") + w } }] })}\n\n`);
  // Split one event across chunks to exercise buffering.
  const raw = events.join("") + "data: [DONE]\n\n";
  const chunks = [raw.slice(0, 17), raw.slice(17)];
  return new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))); c.close(); } }));
}));

const { computeTargets } = await import("./nutrition");
const { DEFAULT_PROFILE } = await import("./localServer");
const http = await import("./http");
const data = await import("./data");
const { setCloudConfig } = await import("./cloudLLM");

beforeEach(() => {
  mem.clear();
  Object.assign(cloud, { reply: "Do squats.", status: 200, requests: [] });
});

describe("nutrition (same numbers as backend/app/nutrition.py)", () => {
  it("matches the backend test case", () => {
    const t = computeTargets({ ...DEFAULT_PROFILE, age: 30, sex: "male", height_cm: 180, weight_kg: 80, goal: "maintain" });
    expect(t.bmr_kcal).toBe(1780);
    expect(t.tdee_kcal).toBe(Math.round(1780 * 1.55));
    expect(t.protein_g).toBe(128);
  });
  it("applies the calorie floor", () => {
    const t = computeTargets({ ...DEFAULT_PROFILE, age: 60, sex: "female", height_cm: 150, weight_kg: 45, activity_level: "sedentary", goal: "lose_fat" });
    expect(t.target_kcal).toBe(1200);
  });
});

describe("phone-only mode", () => {
  beforeEach(() => http.startStandalone("Alex"));

  it("stores data on the phone", async () => {
    expect((await data.loadProfile())?.name).toBe("Alex");
    await data.saveProfile({ ...(await data.loadProfile())!, weight_kg: 82, injuries: "left knee" });
    await data.addWorkout({ title: "Legs", exercises: [{ name: "Squat", sets: [{ reps: 5, weight_kg: 60 }] }] });
    const workouts = await data.loadWorkouts();
    expect(workouts).toHaveLength(1);
    expect(workouts[0].pending).toBeUndefined(); // saved, not queued
    await data.deleteWorkout(workouts[0]);
    expect(await data.loadWorkouts()).toEqual([]);
    expect((await data.loadTargets())?.protein_g).toBe(Math.round(82 * 1.6));
  });

  it("explains that a key is needed before the coach works", async () => {
    const r = await data.askCoach("hi", [], () => {});
    expect(r.error).toMatch(/Add your AI provider key in Settings/);
  });

  it("chats through the cloud provider with the user's context, and keeps the history", async () => {
    setCloudConfig({ provider: "groq", baseUrl: "https://api.example.com/v1/", model: "m1", apiKey: "k123" });
    const p = (await data.loadProfile())!;
    await data.saveProfile({ ...p, injuries: "left knee" });
    await data.addWorkout({ title: "Push day", exercises: [] });
    const seen: string[] = [];
    const r = await data.askCoach("What now?", [], (t) => seen.push(t));
    expect(r).toMatchObject({ source: "pc", text: "Do squats." });
    expect(seen.at(-1)).toBe("Do squats.");
    const req = cloud.requests[0];
    expect(req.url).toBe("https://api.example.com/v1/chat/completions");
    expect(req.auth).toBe("Bearer k123");
    expect(req.body.model).toBe("m1");
    expect(req.body.messages[0].content).toContain("left knee");
    expect(req.body.messages[0].content).toContain("Push day");
    expect((await data.loadChat()).map((m) => m.content)).toEqual(["What now?", "Do squats."]);

    await data.askCoach("And tomorrow?", [], () => {});
    expect(cloud.requests[1].body.messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });

  it("generates and saves plans and form feedback", async () => {
    setCloudConfig({ provider: "groq", baseUrl: "https://api.example.com/v1", model: "m1", apiKey: "k" });
    cloud.reply = "## Monday squats";
    await data.generatePlan("workout", "no running", () => {});
    expect((await data.loadPlan("workout"))?.content).toBe("## Monday squats");
    expect(cloud.requests[0].body.messages[1].content).toContain("no running");

    const s = await data.addFormSession({ exercise: "Squat", reps: 3, duration_s: 20, avg_score: 70, issues: { "Go deeper": 2 }, rep_details: [] });
    cloud.reply = "Sit lower.";
    await data.formFeedback(s, () => {});
    expect((await data.loadFormSessions())[0].ai_feedback).toBe("Sit lower.");
  });

  it("turns provider errors into clear messages", async () => {
    setCloudConfig({ provider: "groq", baseUrl: "https://api.example.com/v1", model: "m1", apiKey: "bad" });
    cloud.status = 401;
    expect((await data.askCoach("hi", [], () => {})).error).toMatch(/rejected your API key/);
    cloud.status = 429;
    expect((await data.askCoach("hi", [], () => {})).error).toMatch(/free limit/);
  });
});

describe("moving to a PC", () => {
  it("offers phone data for upload after switching", async () => {
    http.startStandalone("Alex");
    await data.addWorkout({ title: "Legs", exercises: [] });
    http.leaveStandalone();
    expect(data.pendingPhoneData()?.workouts).toHaveLength(1);
  });
});
