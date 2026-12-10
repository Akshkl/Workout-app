import type { ExerciseDef } from "./exercises";

export interface Rep {
  score: number; // 0-100
  issues: string[];
  min_angle: number;
}

export interface Summary {
  reps: number;
  avg_score: number;
  issues: Record<string, number>; // cue -> number of reps it appeared on
  rep_details: Rep[];
}

/** A cue must show up in this many frames of a rep to count (filters out tracking jitter). */
export const MIN_ISSUE_FRAMES = 3;
const PENALTY_PER_ISSUE = 30;
const SMOOTHING = 0.5; // exponential moving average weight for the newest angle
const MOVE_MARGIN = 15; // degrees below startAbove that mark the start of a rep

type State = "waiting" | "ready" | "moving";

export class RepCounter {
  state: State = "waiting";
  angle: number | null = null;
  reps: Rep[] = [];
  private minAngle = Infinity;
  private issueFrames = new Map<string, number>();

  constructor(private readonly ex: ExerciseDef) {}

  /** Feed one frame. Returns the completed rep when this frame finishes one. */
  update(rawAngle: number, frameIssues: string[]): Rep | null {
    this.angle = this.angle === null ? rawAngle : SMOOTHING * rawAngle + (1 - SMOOTHING) * this.angle;
    const a = this.angle;
    const { startAbove } = this.ex;

    if (this.state !== "moving") {
      if (a >= startAbove) this.state = "ready";
      else if (this.state === "ready" && a < startAbove - MOVE_MARGIN) {
        this.state = "moving";
        this.minAngle = a;
        this.issueFrames.clear();
      }
      if (this.state !== "moving") return null;
    }

    this.minAngle = Math.min(this.minAngle, a);
    for (const cue of frameIssues) this.issueFrames.set(cue, (this.issueFrames.get(cue) ?? 0) + 1);
    if (a < startAbove) return null;

    // Back at the start position: the rep is over.
    this.state = "ready";
    if (this.minAngle > this.ex.attemptBelow) return null; // too small to be a rep
    const issues = [...this.issueFrames].filter(([, n]) => n >= MIN_ISSUE_FRAMES).map(([cue]) => cue);
    if (this.minAngle > this.ex.targetBelow) issues.unshift(this.ex.depthCue);
    const rep: Rep = {
      score: Math.max(0, 100 - PENALTY_PER_ISSUE * issues.length),
      issues,
      min_angle: Math.round(this.minAngle),
    };
    this.reps.push(rep);
    return rep;
  }

  summary(): Summary {
    const issues: Record<string, number> = {};
    for (const r of this.reps) for (const i of r.issues) issues[i] = (issues[i] ?? 0) + 1;
    const avg = this.reps.length ? this.reps.reduce((s, r) => s + r.score, 0) / this.reps.length : 0;
    return { reps: this.reps.length, avg_score: Math.round(avg), issues, rep_details: this.reps };
  }
}
