import { describe, expect, it } from "vitest";
import { describeEntry, parseQuickLog } from "./quickLog";
import { todaysSession } from "./todayPlan";

describe("parseQuickLog", () => {
  it("reads sets, reps and weight", () => {
    const e = parseQuickLog("squat 3x8 60kg")!;
    expect(e.name).toBe("Squat");
    expect(e.sets).toHaveLength(3);
    expect(e.sets[0]).toEqual({ reps: 8, weight_kg: 60 });
    expect(describeEntry(e)).toBe("Squat 3×8 @ 60 kg");
  });
  it("handles @, spaces, lbs, seconds and no weight", () => {
    expect(parseQuickLog("Bench press 4 x 6 @ 70.5 kg")!.sets[0]).toEqual({ reps: 6, weight_kg: 70.5 });
    expect(parseQuickLog("curl 3x10 20lb")!.sets[0].weight_kg).toBe(9.1);
    expect(parseQuickLog("plank 3x45s")!.sets[0]).toEqual({ duration_s: 45, weight_kg: null });
    expect(parseQuickLog("pushups 3×15")!.sets[0]).toEqual({ reps: 15, weight_kg: null });
  });
  it("leaves questions for the coach", () => {
    expect(parseQuickLog("What should I train today?")).toBeNull();
    expect(parseQuickLog("is 3x8 enough for squats")).toBeNull();
    expect(parseQuickLog("hello")).toBeNull();
  });
});

const PLAN = `# 4-day plan

## Monday: Upper push
- Bench press: 4x6
- Overhead press 3x8
- Dips

## Tuesday – Rest

**Thursday: Lower body strength**
1. Back squat 4x6 (RPE 8)
2. Romanian deadlift: 3x8
3. Walking lunges – 3x10 each leg

### Friday
Rest
`;

describe("todaysSession", () => {
  it("finds the weekday section and its exercises", () => {
    const thu = new Date(2026, 11, 10); // a Thursday
    const s = todaysSession(PLAN, thu)!;
    expect(s.title).toBe("Lower body strength");
    expect(s.exercises.map((e) => e.name)).toEqual(["Back squat", "Romanian deadlift", "Walking lunges"]);
    expect(s.exercises[0]).toMatchObject({ sets: 4, reps: 6 });
  });
  it("works for other heading styles and rest days", () => {
    expect(todaysSession(PLAN, new Date(2026, 11, 7))!.exercises).toHaveLength(3); // Monday
    expect(todaysSession(PLAN, new Date(2026, 11, 8))!.title).toBe("Rest day"); // Tuesday
    expect(todaysSession(PLAN, new Date(2026, 11, 9))).toBeNull(); // Wednesday not in plan
    expect(todaysSession("## Day 2: Pull\n- Row 3x10", new Date(2026, 11, 9), 2)!.title).toBe("Pull");
    expect(todaysSession(null)).toBeNull();
  });
});
