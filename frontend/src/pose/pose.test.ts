import { describe, expect, it } from "vitest";
import { exerciseById } from "./exercises";
import { angleAt, angleFromVertical, offsetFromLine } from "./geometry";
import { RepCounter } from "./repCounter";
import { bestSide } from "./skeleton";

describe("geometry", () => {
  it("measures joint angles", () => {
    expect(angleAt({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBeCloseTo(90);
    expect(angleAt({ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 0, y: 2 })).toBeCloseTo(180);
  });
  it("measures lean from vertical", () => {
    expect(angleFromVertical({ x: 0, y: 1 }, { x: 0, y: 0 })).toBeCloseTo(0);
    expect(angleFromVertical({ x: 0, y: 1 }, { x: 1, y: 0 })).toBeCloseTo(45);
  });
  it("knows when a point sits below a line", () => {
    expect(offsetFromLine({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 2 })).toBeGreaterThan(0);
  });
});

describe("bestSide", () => {
  it("picks the more visible side", () => {
    const pts = Array.from({ length: 33 }, (_, i) => ({ x: i, y: i, visibility: i % 2 === 0 ? 0.9 : 0.2 }));
    expect(bestSide(pts, ["shoulder", "hip"]).name).toBe("right"); // right-side indices are even
  });
});

/** Drive the counter through a sequence of angles (several frames each). */
function run(counter: RepCounter, angles: number[], issues: string[] = []) {
  for (const a of angles) for (let i = 0; i < 4; i++) counter.update(a, a < 150 ? issues : []);
}

describe("RepCounter", () => {
  const squat = exerciseById("squat");

  it("counts full reps with a perfect score", () => {
    const c = new RepCounter(squat);
    run(c, [175, 140, 90, 140, 175, 140, 85, 175]);
    const s = c.summary();
    expect(s.reps).toBe(2);
    expect(s.avg_score).toBe(100);
    expect(s.issues).toEqual({});
  });

  it("flags shallow reps and ignores tiny movements", () => {
    const c = new RepCounter(squat);
    run(c, [175, 150, 175]); // too small: not a rep
    run(c, [175, 120, 175]); // partial rep
    const s = c.summary();
    expect(s.reps).toBe(1);
    expect(s.issues[squat.depthCue]).toBe(1);
    expect(s.avg_score).toBe(70);
  });

  it("requires a start position before counting", () => {
    const c = new RepCounter(squat);
    run(c, [90, 175]);
    expect(c.summary().reps).toBe(0);
  });

  it("records form issues that persist across frames", () => {
    const c = new RepCounter(squat);
    run(c, [175, 90, 175], ["Keep your chest up"]);
    expect(c.summary().rep_details[0].issues).toEqual(["Keep your chest up"]);
  });
});
