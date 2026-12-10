export interface Point {
  x: number;
  y: number; // image coordinates: y grows downward
  visibility?: number;
}

const DEG = 180 / Math.PI;

/** Angle ABC at vertex b, in degrees (0-180). */
export function angleAt(a: Point, b: Point, c: Point): number {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const dot = v1x * v2x + v1y * v2y;
  const norm = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (norm === 0) return 0;
  return Math.acos(Math.min(1, Math.max(-1, dot / norm))) * DEG;
}

/** Angle between segment from→to and the vertical axis, in degrees (0 = straight up or down). */
export function angleFromVertical(from: Point, to: Point): number {
  const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y);
  return Math.atan2(dx, dy) * DEG;
}

/** Signed distance of p from the line a→c (positive = below the line in image space). */
export function offsetFromLine(a: Point, c: Point, p: Point): number {
  const t = (p.x - a.x) / ((c.x - a.x) || 1e-6);
  const lineY = a.y + t * (c.y - a.y);
  return p.y - lineY;
}
