/** Part of a drawing that is on screen: its top-left corner in drawing units and the magnification */
export interface View {
  x: number;
  y: number;
  k: number;
}
export const FULL_VIEW: View = { x: 0, y: 0, k: 1 };
export const [MIN_ZOOM, MAX_ZOOM] = [0.5, 12];

/** Magnifies by `factor` while the drawing point (px, py) stays where it is on screen */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor));
  const r = v.k / k;
  return { k, x: px - (px - v.x) * r, y: py - (py - v.y) * r };
}

/** Moves the drawing with the pointer; the drawing never leaves the screen completely */
export function panBy(v: View, dx: number, dy: number, W: number, H: number): View {
  const keep = (at: number, full: number) => Math.min(full * 0.85, Math.max(-full / v.k + full * 0.15, at));
  return { k: v.k, x: keep(v.x - dx, W), y: keep(v.y - dy, H) };
}

/** Two fingers: from their old to their new places, in drawing units of the view `v` */
export function pinch(v: View, from: [number, number][], to: [number, number][], W: number, H: number): View {
  const mid = (p: [number, number][]) => [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
  const span = (p: [number, number][]) => Math.max(1e-6, Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]));
  const [a, b] = [mid(from), mid(to)];
  const z = zoomAt(v, span(to) / span(from), a[0], a[1]);
  const r = v.k / z.k;
  return panBy(z, (b[0] - a[0]) * r, (b[1] - a[1]) * r, W, H);
}
