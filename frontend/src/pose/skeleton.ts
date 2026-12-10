import type { Point } from "./geometry";

// MediaPipe Pose landmark indices.
export const LANDMARKS = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
} as const;

export type Joint = keyof typeof LANDMARKS.left;
export type SideName = keyof typeof LANDMARKS;
export type Side = Record<Joint, Point>;

export interface RawLandmark {
  x: number; // normalized 0-1
  y: number;
  visibility?: number;
}

/** Convert normalized landmarks to pixel space (so angles aren't distorted by aspect ratio). */
export function toPixels(lms: RawLandmark[], width: number, height: number): Point[] {
  return lms.map((l) => ({ x: l.x * width, y: l.y * height, visibility: l.visibility ?? 1 }));
}

/** Pick the body side that faces the camera best, judged on the joints an exercise needs. */
export function bestSide(points: Point[], joints: readonly Joint[]): { name: SideName; side: Side; visibility: number } {
  const score = (name: SideName) =>
    joints.reduce((s, j) => s + (points[LANDMARKS[name][j]]?.visibility ?? 0), 0) / joints.length;
  const name: SideName = score("left") >= score("right") ? "left" : "right";
  const side = Object.fromEntries(
    (Object.keys(LANDMARKS[name]) as Joint[]).map((j) => [j, points[LANDMARKS[name][j]]]),
  ) as Side;
  return { name, side, visibility: score(name) };
}
