import { useEffect, useRef, useState } from 'react';
import { FULL_VIEW, panBy, pinch, zoomAt, type View } from '../engine/panZoom';

/** Wheel, drag and two-finger control of an SVG whose drawing is W by H units */
export function usePanZoom(W: number, H: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>(FULL_VIEW);
  const now = useRef(view);
  /** True from the moment a press turns into a drag until the next press, so the click that ends it selects nothing */
  const dragged = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = (v: View) => {
      now.current = v;
      setView(v);
    };
    set(FULL_VIEW);
    const at = (e: { clientX: number; clientY: number }): [number, number] => {
      // Not from the element's own matrix: that one lags behind the state until React has drawn it
      const box = el.getBoundingClientRect();
      const s = Math.min(box.width / W, box.height / H) || 1;
      const v = now.current;
      return [
        v.x + (e.clientX - box.left - (box.width - W * s) / 2) / (s * v.k),
        v.y + (e.clientY - box.top - (box.height - H * s) / 2) / (s * v.k),
      ];
    };
    const fingers = new Map<number, { clientX: number; clientY: number }>();
    let press = { clientX: 0, clientY: 0 };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 16 : 1;
      set(zoomAt(now.current, Math.exp(-Math.max(-120, Math.min(120, e.deltaY * lines)) * 0.0016), ...at(e)));
    };
    const down = (e: PointerEvent) => {
      if (e.button > 1) return;
      if (fingers.size === 0) dragged.current = false;
      fingers.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
      press = { clientX: e.clientX, clientY: e.clientY };
    };
    const move = (e: PointerEvent) => {
      const last = fingers.get(e.pointerId);
      if (!last) return;
      const next = { clientX: e.clientX, clientY: e.clientY };
      if (fingers.size === 1 && !dragged.current && Math.hypot(next.clientX - press.clientX, next.clientY - press.clientY) < 5) return;
      if (!dragged.current) {
        dragged.current = true;
        el.setPointerCapture(e.pointerId);
      }
      const before = [...fingers.values()].slice(0, 2).map(at);
      fingers.set(e.pointerId, next);
      const after = [...fingers.values()].slice(0, 2).map(at);
      if (before.length === 2) set(pinch(now.current, before, after, W, H));
      else set(panBy(now.current, after[0][0] - before[0][0], after[0][1] - before[0][1], W, H));
    };
    const up = (e: PointerEvent) => void fingers.delete(e.pointerId);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [W, H]);

  const step = (factor: number) => {
    const v = now.current;
    now.current = factor === 0 ? FULL_VIEW : zoomAt(v, factor, v.x + W / v.k / 2, v.y + H / v.k / 2);
    setView(now.current);
  };
  return { ref, dragged, step, viewBox: `${view.x} ${view.y} ${W / view.k} ${H / view.k}` };
}
