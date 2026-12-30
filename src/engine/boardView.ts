/** Where a plan sits on the drawing board: the pixel of the model's origin and pixels per metre, y up */
export interface BoardView {
  k: number;
  x0: number;
  y0: number;
}
export const [MIN_SCALE, MAX_SCALE] = [3, 600];
type Px = [number, number];

/** Model box fitted into the board, clear of the margins kept for tools, grid names and dimensions */
export function fitBoard(box: { x0: number; x1: number; y0: number; y1: number }, W: number, H: number, pad: { l: number; r: number; t: number; b: number }): BoardView {
  const [w, h] = [Math.max(0.5, box.x1 - box.x0), Math.max(0.5, box.y1 - box.y0)];
  const k = Math.min(Math.max(120, W - pad.l - pad.r) / w, Math.max(120, H - pad.t - pad.b) / h);
  return {
    k,
    x0: pad.l + (W - pad.l - pad.r) / 2 - (box.x0 + w / 2) * k,
    y0: pad.t + (H - pad.t - pad.b) / 2 + (box.y0 + h / 2) * k,
  };
}

/** Magnifies about a pixel; lines and text keep their size, only the metres get longer */
export function zoomBoard(v: BoardView, factor: number, [px, py]: Px): BoardView {
  const k = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.k * factor));
  const r = k / v.k;
  return { k, x0: px + (v.x0 - px) * r, y0: py + (v.y0 - py) * r };
}

export const panBoard = (v: BoardView, dx: number, dy: number): BoardView => ({ k: v.k, x0: v.x0 + dx, y0: v.y0 + dy });

/** Two fingers from their old to their new pixels */
export function pinchBoard(v: BoardView, from: [Px, Px], to: [Px, Px]): BoardView {
  const mid = ([a, b]: [Px, Px]): Px => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const span = ([a, b]: [Px, Px]) => Math.max(1e-6, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const [a, b] = [mid(from), mid(to)];
  return panBoard(zoomBoard(v, span(to) / span(from), a), b[0] - a[0], b[1] - a[1]);
}

/** Spacing of the metre grid at a scale: the finest one whose lines stand at least 22 pixels apart */
export const gridCell = (k: number): number => [0.1, 0.25, 0.5, 1, 2, 5, 10, 20].find((c) => c * k >= 22) ?? 50;
