import type { Node3D, RoofElement } from '../types/steel';

/**
 * Per-member section overrides are stored by position, e.g. `rafter@400,120,187` (cm, member midpoint).
 * After a spacing change the setting stays with the member that passes through that point, and is reported as
 * unmatched when no such member exists. It can never move to an unrelated member the way running numbers did.
 */
export const MEMBER_KEY = /^(eave|rafter|king|ridge|bridge|hip|valley|purlin|strut)@(-?\d{1,5}),(-?\d{1,5}),(-?\d{1,5})$/;

const cm = (v: number) => Math.round(v * 100) + 0;

export function memberKey(e: Pick<RoofElement, 'group' | 'n1' | 'n2'>, nodes: Node3D[]): string {
  const a = nodes[e.n1];
  const b = nodes[e.n2];
  return `${e.group}@${cm((a.x + b.x) / 2)},${cm((a.y + b.y) / 2)},${cm((a.z + b.z) / 2)}`;
}

/** Applies overrides in place; returns the keys that no longer match any member. */
export function applyMemberOverrides(
  elems: RoofElement[],
  nodes: Node3D[],
  overrides: Record<string, string> | undefined
): string[] {
  const unmatched: string[] = [];
  for (const [key, secId] of Object.entries(overrides ?? {})) {
    const m = MEMBER_KEY.exec(key);
    if (!m) {
      unmatched.push(key);
      continue;
    }
    const p = [Number(m[2]) / 100, Number(m[3]) / 100, Number(m[4]) / 100];
    let best: RoofElement | null = null;
    let bestScore = Infinity;
    for (const e of elems) {
      if (e.group !== m[1]) continue;
      const a = nodes[e.n1];
      const b = nodes[e.n2];
      const d = [b.x - a.x, b.y - a.y, b.z - a.z];
      const w = [p[0] - a.x, p[1] - a.y, p[2] - a.z];
      const t = Math.min(1, Math.max(0, (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / (e.L * e.L)));
      const off = Math.hypot(w[0] - t * d[0], w[1] - t * d[1], w[2] - t * d[2]);
      if (off > 0.03) continue;
      const score = Math.abs(t - 0.5) * e.L;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best) {
      best.secId = secId;
      best.isOverridden = true;
    } else unmatched.push(key);
  }
  return unmatched;
}
