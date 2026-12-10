import { angleAt, angleFromVertical, offsetFromLine } from "./geometry";
import type { Joint, Side } from "./skeleton";

/**
 * Every supported exercise is a movement where one joint angle closes and reopens
 * (knee for squats, elbow for push-ups and curls). A rep starts and ends with the
 * angle above `startAbove` and should reach below `targetBelow` at its deepest point.
 */
export interface ExerciseDef {
  id: string;
  name: string;
  setup: string; // how to stand relative to the camera
  joints: readonly Joint[];
  primaryAngle: (s: Side) => number;
  startAbove: number;
  targetBelow: number;
  /** Movement that never gets below this angle is ignored (not counted as a rep). */
  attemptBelow: number;
  depthCue: string;
  /** Form checks for a single frame while a rep is in progress; return the cues that apply. */
  checks: (s: Side, angle: number) => string[];
}

const kneeAngle = (s: Side) => angleAt(s.hip, s.knee, s.ankle);
const elbowAngle = (s: Side) => angleAt(s.shoulder, s.elbow, s.wrist);
const torsoLean = (s: Side) => angleFromVertical(s.hip, s.shoulder);

export const EXERCISES: ExerciseDef[] = [
  {
    id: "squat",
    name: "Squat",
    setup: "Stand side-on to the camera, 2-3 m away, with your whole body in frame.",
    joints: ["shoulder", "hip", "knee", "ankle"],
    primaryAngle: kneeAngle,
    startAbove: 160,
    targetBelow: 100,
    attemptBelow: 140,
    depthCue: "Go deeper: aim for thighs parallel to the floor",
    checks: (s, angle) => (angle < 125 && torsoLean(s) > 50 ? ["Keep your chest up"] : []),
  },
  {
    id: "pushup",
    name: "Push-up",
    setup: "Place the camera at floor level, side-on, with your whole body in frame.",
    joints: ["shoulder", "elbow", "wrist", "hip", "ankle"],
    primaryAngle: elbowAngle,
    startAbove: 155,
    targetBelow: 95,
    attemptBelow: 135,
    depthCue: "Lower your chest further: elbows to about 90°",
    checks: (s) => {
      const line = angleAt(s.shoulder, s.hip, s.ankle);
      if (line >= 160) return [];
      return offsetFromLine(s.shoulder, s.ankle, s.hip) > 0
        ? ["Hips are sagging: brace your core and squeeze your glutes"]
        : ["Hips are too high: lower them into a straight line"];
    },
  },
  {
    id: "curl",
    name: "Bicep curl",
    setup: "Stand side-on to the camera with the working arm closest to it.",
    joints: ["shoulder", "elbow", "wrist", "hip"],
    primaryAngle: elbowAngle,
    startAbove: 150,
    targetBelow: 55,
    attemptBelow: 110,
    depthCue: "Curl all the way up",
    checks: (s) => {
      const cues: string[] = [];
      if (angleFromVertical(s.shoulder, s.elbow) > 30) cues.push("Keep your elbow pinned to your side");
      if (torsoLean(s) > 15) cues.push("Don't swing: keep your torso still");
      return cues;
    },
  },
];

export const exerciseById = (id: string) => EXERCISES.find((e) => e.id === id) ?? EXERCISES[0];
