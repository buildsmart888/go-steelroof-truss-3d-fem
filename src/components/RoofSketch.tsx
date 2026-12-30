import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fitBoard, gridCell, panBoard, pinchBoard, zoomBoard, type BoardView } from '../engine/boardView';
import { planGrid, type Ink } from '../engine/figures';
import { ROOF_LIMITS } from '../engine/projectSchema';
import { addBeam, addPost, beamSpot, cutBeam, moveBeam, planBeams, planPosts, postSpot, removePost } from '../engine/floorEdits';
import type { RoofModel } from '../engine/roofGeometry';
import { canBeGable, cleanOutline, isReflex, outlineArea, presetOutline, roofPlan } from '../engine/roofPlanes';
import {
  addColumn, addPorch, bodyFromDrag, columnSpot, edgeLength, hasWing, insidePlan, longestEdgeSpan, moveColumn, moveCorner, moveEdge, nextCorner, outlineTemplate, planColumns, planLines, planOutline,
  removeColumn, removeCorner, removePorch, reshapeRoof, setEdge, setEdgeLength, SNAP_STEPS, snapTo, toEdge, usableOutline, wingFromDrag, withOutline, type PlanPoint, type TemplateId,
} from '../engine/roofSketch';
import { useI18n } from '../i18n/I18nContext';
import type { RoofEdge, RoofInputs } from '../types/steel';
import {
  IconAddBeam, IconAddColumn, IconAddPost, IconAuto, IconClose, IconDelete, IconDimension, IconDrawBody, IconDrawWing, IconFit, IconGable, IconGrid, IconLock, IconPick, IconPorch, IconSketch, IconSlope, IconUnlock, IconZoomIn, IconZoomOut,
} from './icons';
import { NumberInput } from './NumberInput';

type Tool = 'move' | 'body' | 'wing' | 'outline' | 'column' | 'beam' | 'post';
type Line = [PlanPoint, PlanPoint];
type Edge = 'left' | 'right' | 'top' | 'bottom' | 'wingEnd' | 'wingTop';
type Drag = { kind: 'draw'; from: PlanPoint; to: PlanPoint } | { kind: 'edge'; edge: Edge } | { kind: 'column'; id: string } | { kind: 'side'; i: number; from: PlanPoint } | { kind: 'corner'; i: number; from: PlanPoint }
  | { kind: 'beam'; line: Line; whole: boolean; at: PlanPoint; from: PlanPoint; by: number } | { kind: 'post'; from: PlanPoint; to: PlanPoint | null };

interface RoofSketchProps {
  inp: RoofInputs;
  /** Latest model, for its columns and roof lines */
  model: RoofModel;
  onChange: (next: RoofInputs) => void;
  onUnlock: () => void;
}

export const OUTLINE_TEMPLATES: Array<[TemplateId, string, string]> = [
  ['rect', 'สี่เหลี่ยม', 'Rectangle'], ['L', 'ตัว L', 'L'], ['T', 'ตัว T', 'T'], ['U', 'ตัว U', 'U'], ['C', 'ตัว C', 'C'],
  ['Z', 'ตัว Z', 'Z'], ['plus', 'กากบาท', 'Cross'], ['H', 'ตัว H', 'H'], ['porch', 'ปั้นหยาหลายมุข', 'Hip with porches'],
];

/** Grid names and dimensions in the colours of the theme */
const INK: Ink = { line: 'var(--text-muted)', text: 'var(--text)', paper: 'var(--panel)' };

const clamp = (v: number, lim: { min: number; max: number }) => Math.min(lim.max, Math.max(lim.min, v));

/** The plan as a drawing board: drag out the roof, pull its edges, place the columns. One drag is one undo step. */
export default function RoofSketch({ inp, model, onChange, onUnlock }: RoofSketchProps) {
  const { tr } = useI18n();
  const [tool, setTool] = useState<Tool>('move');
  const [step, setStep] = useState(0.25);
  /** Where the user has moved the board to, or null to keep the roof fitted on screen */
  const [cam, setCam] = useState<BoardView | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [showDims, setShowDims] = useState(true);
  const [spot, setSpot] = useState<PlanPoint | null>(null);
  const [panning, setPanning] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<RoofInputs | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Side picked for its slope, and where along it the pointer was */
  const [side, setSide] = useState<{ i: number; t: number } | null>(null);
  const [corner, setCorner] = useState<number | null>(null);
  /** Beam picked, by the point where it was picked: the whole line or only the span there */
  const [beam, setBeam] = useState<{ at: PlanPoint; whole: boolean } | null>(null);
  const [post, setPost] = useState<PlanPoint | null>(null);
  /** First end of a beam being drawn */
  const [first, setFirst] = useState<PlanPoint | null>(null);
  /** Corners drawn so far with the outline tool */
  const [path, setPath] = useState<PlanPoint[]>([]);
  const [anyAngle, setAnyAngle] = useState(false);
  const [refused, setRefused] = useState(false);
  const [hover, setHover] = useState<PlanPoint | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // One drawing unit is one pixel, so text and handles keep their size on a phone
  const [{ w: VW, h: VH, bar }, setSize] = useState({ w: 960, h: 640, bar: 80 });
  useEffect(() => {
    const el = svg.current?.parentElement;
    const tools = el?.firstElementChild as HTMLElement | null;
    if (!el || !tools) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) setSize({ w: el.clientWidth, h: el.clientHeight, bar: tools.offsetHeight + 12 });
    });
    ro.observe(el);
    ro.observe(tools);
    return () => ro.disconnect();
  }, []);
  const locked = !!inp.importedFromLabel;
  const cur = draft ?? inp;
  const free = cur.roofType === 'free';
  /** Outline with the setting of every side; a ready-made shape becomes a free one at the first change to a side */
  const edges = useMemo(() => cleanOutline(presetOutline(cur)), [cur]);
  const plan = useMemo(() => (free ? roofPlan({ ...cur, outline: edges }) : null), [free, cur, edges]);

  // The fitted view follows the roof as it was before a drag, so the point stays under the pointer
  const fitted = useMemo(() => {
    const { xs, ys } = planLines(inp);
    const box = { x0: Math.min(...xs) - inp.oh, x1: Math.max(...xs) + inp.oh, y0: Math.min(...ys) - inp.oh, y1: Math.max(...ys) + inp.oh };
    return fitBoard(box, VW, VH, { l: 92, r: 62, t: bar + 82, b: 100 });
  }, [inp, VW, VH, bar]);
  const view = cam ?? fitted;
  const X = (v: number) => view.x0 + v * view.k;
  const Y = (v: number) => view.y0 - v * view.k;
  const px = (e: { clientX: number; clientY: number }): [number, number] => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  const at = (e: { clientX: number; clientY: number }): PlanPoint => {
    const [x, y] = px(e);
    return { x: (x - view.x0) / view.k, y: (view.y0 - y) / view.k };
  };
  // Several wheel or finger events can come before React draws again, so they build on the newest view
  const now = useRef(view);
  useEffect(() => {
    now.current = view;
  });
  const look = (next: BoardView) => {
    now.current = next;
    setCam(next);
  };
  const zoomBy = (factor: number) => look(zoomBoard(now.current, factor, [VW / 2, VH / 2]));
  const fingers = useRef(new Map<number, [number, number]>());
  /** A press on empty ground: it moves the board once it travels, and does what the tool does when it does not */
  const ground = useRef<{ id: number; from: [number, number]; tap: PlanPoint | null; moved: boolean } | null>(null);
  const space = useRef(false);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    let over = false;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(el.getScreenCTM()!.inverse());
      const lines = e.deltaMode === 1 ? 16 : 1;
      now.current = zoomBoard(now.current, Math.exp(-Math.max(-120, Math.min(120, e.deltaY * lines)) * 0.0016), [p.x, p.y]);
      setCam(now.current);
    };
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (e.type === 'keydown' && (!over || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName))) return;
      space.current = e.type === 'keydown';
      if (space.current) e.preventDefault();
    };
    const enter = () => void (over = true);
    const leave = () => void (over = false);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
    };
  }, []);
  const reach = 12 / view.k;
  /** Sides as they were before the drag */
  const edges0 = useMemo(() => cleanOutline(presetOutline(inp)), [inp]);

  const columns = useMemo(() => planColumns(cur, model), [cur, model]);
  const outline = planOutline(cur);
  const { wing } = planLines(cur);
  const chosen = columns.find((c) => c.id === selected);

  const beams = useMemo(() => planBeams(model), [model]);
  const posts = useMemo(() => planPosts(model), [model]);
  const inner = beams.filter((b) => !b.wall);
  const near = <T,>(list: T[], line: (t: T) => Line, p: PlanPoint) => list.map((t) => ({ t, off: toEdge(...line(t), p).off })).sort((a, b) => a.off - b.off).find((h) => h.off < 0.06)?.t;
  const myBeam = beam && near(inner, (b) => [b.a, b.b], beam.at);
  const myLine = myBeam && (beam.whole ? ([myBeam.a, myBeam.b] as Line) : near(myBeam.spans, (s) => s, beam.at));
  const myPost = post && posts.find((q) => Math.hypot(q.x - post.x, q.y - post.y) < 0.12);
  const clear = () => {
    setSelected(null);
    setSide(null);
    setCorner(null);
    setBeam(null);
    setPost(null);
  };
  /** Which way a straight beam can be placed by number: along x for an upright one */
  const axisOf = ([a, b]: Line): 'x' | 'y' | null => (Math.abs(a.x - b.x) < 0.02 ? 'x' : Math.abs(a.y - b.y) < 0.02 ? 'y' : null);
  /** Columns on a beam, and the ones that go along when the whole line moves */
  const colsOn = (l: Line) => columns.filter((c) => toEdge(l[0], l[1], c).off < 0.03);
  const shift = (line: Line, whole: boolean, by: number, at: PlanPoint) => {
    const next = Math.abs(by) > 0.005 && moveBeam(inp, line, by, whole ? columns : []);
    if (next === null) return setRefused(true);
    if (!next) return;
    commit(next);
    const len = Math.hypot(line[1].x - line[0].x, line[1].y - line[0].y);
    setBeam({ whole, at: { x: at.x - ((line[1].y - line[0].y) / len) * by, y: at.y + ((line[1].x - line[0].x) / len) * by } });
  };
  /** The card stands clear of what it is about */
  const cardAt = (p: PlanPoint) => `sk-card ${X(p.x) > VW * 0.5 ? 'left' : ''} ${VW < 560 && Y(p.y) > VH * 0.5 ? 'up' : ''}`;
  /** How far to push a beam so that it follows the pointer and lands on the snap grid */
  const pushOf = (l: Line, from: PlanPoint, p: PlanPoint): number => {
    const len = Math.hypot(l[1].x - l[0].x, l[1].y - l[0].y);
    const n = { x: -(l[1].y - l[0].y) / len, y: (l[1].x - l[0].x) / len };
    const by = (p.x - from.x) * n.x + (p.y - from.y) * n.y;
    const k = axisOf(l);
    if (Math.abs(by) < reach / 2) return 0;
    return k ? (snapTo(l[0][k] + by * n[k], step) - l[0][k]) * n[k] : snapTo(by, step);
  };

  const commit = (next: RoofInputs | null | undefined) => {
    if (next && next !== inp) onChange(next);
  };
  const change = (next: RoofEdge[] | null) => {
    setRefused(!next);
    if (next) commit(withOutline(inp, next));
  };
  const pick = (i: number, t = 0.5) => {
    clear();
    setSide({ i, t });
    setRefused(false);
  };
  const closePath = (pts: PlanPoint[]) => {
    const ring = cleanOutline(outlineArea(pts) < 0 ? [...pts].reverse() : pts);
    setPath([]);
    if (!usableOutline(ring)) return setRefused(true);
    commit(withOutline({ ...inp, floorEdits: undefined, ...(!locked && { customSupports: undefined, supportOverrides: {} }) }, ring));
    setTool('move');
    setSide(null);
    setRefused(false);
  };
  useEffect(() => {
    if (!path.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPath([]);
      else if (e.key === 'Enter' && path.length > 2) closePath(path);
      else if (e.key === 'Backspace') setPath(path.slice(0, -1));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const drop = (id: string) => {
    const next = removeColumn(inp, columns, id);
    if (next) commit({ ...inp, ...next });
    setSelected(null);
  };
  const dropBeam = () => {
    if (myLine) commit(cutBeam(inp, myLine));
    setBeam(null);
  };
  const dropPost = () => {
    if (myPost) commit(removePost(inp, myPost));
    setPost(null);
  };
  useEffect(() => {
    if (!first) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFirst(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [first]);
  useEffect(() => {
    if (!(chosen && !locked) && !myLine && !myPost) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      e.preventDefault();
      if (myPost) dropPost();
      else if (myLine) dropBeam();
      else if (chosen) drop(chosen.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pulled = (edge: Edge, p: PlanPoint): RoofInputs => {
    const s = (v: number) => snapTo(v, step);
    const W = (v: number) => ({ W: clamp(s(v), ROOF_LIMITS.W) });
    const L = (v: number) => ({ L: clamp(s(v), ROOF_LIMITS.L) });
    const now = planLines(inp).wing;
    const patch =
      edge === 'right' ? W(p.x)
      : edge === 'left' ? W(inp.W - p.x)
      : edge === 'top' ? L(p.y)
      : edge === 'bottom' ? L(inp.L - p.y)
      : edge === 'wingEnd' ? { wingL: clamp(s(p.x - inp.W), ROOF_LIMITS.wingL) }
      : { wingW: Math.min(clamp(s(inp.roofType === 'T' ? 2 * (p.y - inp.L / 2) : p.y - (now?.y0 ?? 0)), ROOF_LIMITS.wingW), inp.W, inp.L) };
    return reshapeRoof(inp, patch);
  };

  /** What a click on the board does with the tool in hand */
  const place = (p: PlanPoint) => {
    if (tool === 'outline') {
      const q = nextCorner(path, p, step, anyAngle, reach);
      const start = path[0];
      if (path.length > 2 && Math.hypot(p.x - start.x, p.y - start.y) < 1.5 * reach) return closePath(path);
      const last = path[path.length - 1];
      if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.2) setPath([...path, q]);
    } else if (tool === 'beam') {
      const q = beamSpot(model, columns, first, p, step, reach);
      if (!first) return setFirst(q);
      if (Math.hypot(q.x - first.x, q.y - first.y) < 0.3) return;
      commit(addBeam(inp, [first, q]));
      setFirst(null);
    } else if (tool === 'post') {
      const q = postSpot(model, p, step, 2 * reach);
      setRefused(!q);
      if (q) commit(addPost(inp, q));
    } else if (tool === 'column' && !locked) {
      const at = columnSpot(inp, columns, p, step, reach);
      const next = at && addColumn(columns, at);
      if (next) {
        commit({ ...inp, customSupports: next });
        setSelected(next[next.length - 1].id);
      }
    } else if (tool === 'move') clear();
  };
  /** Fingers, the middle and right buttons and the space bar move the board whatever is under them */
  const press = (e: ReactPointerEvent) => {
    if (fingers.current.size === 0) ground.current = null;
    fingers.current.set(e.pointerId, px(e));
    if (fingers.current.size === 2) {
      cancel();
      ground.current = { id: -1, from: px(e), tap: null, moved: true };
      e.stopPropagation();
    } else if (fingers.current.size === 1 && (e.button === 1 || e.button === 2 || space.current)) {
      e.preventDefault();
      e.stopPropagation();
      hold(e, null);
    }
  };
  const hold = (e: ReactPointerEvent, tap: PlanPoint | null) => {
    ground.current = { id: e.pointerId, from: px(e), tap, moved: false };
    svg.current!.setPointerCapture(e.pointerId);
  };
  const down = (e: ReactPointerEvent, start?: Drag) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    // Imported columns stay where they are, but the outline over them can still be drawn
    const fixed = locked && !(start?.kind === 'side' || start?.kind === 'corner' || start?.kind === 'beam' || start?.kind === 'post');
    const p = at(e);
    let d = fixed ? undefined : start;
    if (tool === 'outline' || tool === 'beam' || tool === 'post' || (tool === 'column' && start?.kind !== 'column')) d = undefined;
    else if ((tool === 'body' || tool === 'wing') && !locked) d = { kind: 'draw', from: p, to: p };
    if (!d) return hold(e, p);
    setRefused(false);
    if (d.kind === 'column') {
      clear();
      setSelected(d.id);
    } else if (d.kind === 'beam') {
      clear();
      setBeam({ at: d.at, whole: d.whole });
    } else if (d.kind === 'post') {
      clear();
      setPost(d.from);
    }
    svg.current!.setPointerCapture(e.pointerId);
    setDrag(d);
  };
  const move = (e: ReactPointerEvent) => {
    const old = fingers.current.get(e.pointerId);
    const g = ground.current;
    if (g && old) {
      const to = px(e);
      if (fingers.current.size === 2) {
        const [other] = [...fingers.current].filter(([id]) => id !== e.pointerId);
        look(pinchBoard(now.current, [other[1], old], [other[1], to]));
      } else if (g.moved || Math.hypot(to[0] - g.from[0], to[1] - g.from[1]) > 5) {
        if (!g.moved) setPanning(true);
        g.moved = true;
        look(panBoard(now.current, to[0] - old[0], to[1] - old[1]));
      } else return;
      fingers.current.set(e.pointerId, to);
      return;
    }
    const p = at(e);
    setSpot(p);
    if (!drag) {
      if (tool === 'column' && !locked) setHover(columnSpot(inp, columns, p, step, reach));
      else if (tool === 'beam') setHover(beamSpot(model, columns, first, p, step, reach));
      else if (tool === 'post') setHover(postSpot(model, p, step, 2 * reach));
      else if (tool === 'outline') setHover(nextCorner(path, p, step, anyAngle, reach));
      return;
    }
    if (drag.kind === 'draw') setDrag({ ...drag, to: p });
    else if (drag.kind === 'edge') setDraft(pulled(drag.edge, p));
    else if (drag.kind === 'side') {
      if (!free) return;
      const [a, b] = [edges0[drag.i], edges0[(drag.i + 1) % edges0.length]];
      const len = edgeLength(edges0, drag.i);
      const by = snapTo(((p.x - drag.from.x) * (b.y - a.y) - (p.y - drag.from.y) * (b.x - a.x)) / len, step);
      const next = by !== 0 && moveEdge(edges0, drag.i, by);
      if (next) setDraft(withOutline(inp, next));
      else if (by === 0) setDraft(null);
    } else if (drag.kind === 'corner') {
      const next = Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > reach / 2 && moveCorner(edges0, drag.i, { x: snapTo(p.x, step), y: snapTo(p.y, step) });
      if (next) setDraft(withOutline(inp, next));
    } else if (drag.kind === 'beam') {
      const by = pushOf(drag.line, drag.from, p);
      if (by !== drag.by) setDrag({ ...drag, by });
    } else if (drag.kind === 'post') {
      const far = Math.hypot(p.x - drag.from.x, p.y - drag.from.y) > reach / 2;
      setDrag({ ...drag, to: far || drag.to ? postSpot(model, p, step, 3 * reach) : null });
    } else {
      const cols = planColumns(inp, model);
      const spot = columnSpot(inp, cols.filter((c) => c.id !== drag.id), p, step, reach);
      const next = spot && moveColumn(inp, cols, drag.id, spot);
      const was = cols.find((c) => c.id === drag.id);
      // A press without a real movement only selects
      if (next && was && (draft || Math.hypot(p.x - was.x, p.y - was.y) > reach / 2)) setDraft({ ...inp, ...next });
    }
  };
  const drawn = drag?.kind === 'draw' ? (tool === 'body' ? bodyFromDrag(drag.from, drag.to, step) : wingFromDrag(inp, drag.from, drag.to, step)) : null;
  const up = (e: ReactPointerEvent) => {
    fingers.current.delete(e.pointerId);
    const g = ground.current;
    if (g) {
      // The finger that stays down after a pinch goes on moving the board
      if (fingers.current.size) return;
      ground.current = null;
      setPanning(false);
      if (!g.moved && g.tap) place(g.tap);
      return;
    }
    if (drag?.kind === 'draw') {
      if (drawn) {
        commit(reshapeRoof(inp, drawn));
        setTool('move');
      }
    } else if (drag?.kind === 'beam') {
      if (drag.by) shift(drag.line, drag.whole, drag.by, drag.at);
    } else if (drag?.kind === 'post') {
      if (drag.to) {
        commit(addPost(removePost(inp, drag.from), drag.to));
        setPost(drag.to);
      }
    } else {
      // A press without a real movement picks the side or the corner
      if (!draft && drag?.kind === 'side') pick(drag.i, toEdge(edges0[drag.i], edges0[(drag.i + 1) % edges0.length], drag.from).t);
      else if (!draft && drag?.kind === 'edge') {
        const h = handles.find(([edge]) => edge === drag.edge);
        const near = h && edges0.map((a, i) => ({ i, ...toEdge(a, edges0[(i + 1) % edges0.length], { x: h[1], y: h[2] }) })).sort((a, b) => a.off - b.off)[0];
        if (near) pick(near.i, near.t);
      } else if (!draft && drag?.kind === 'corner') {
        clear();
        setCorner(drag.i);
      }
      commit(draft);
    }
    setDrag(null);
    setDraft(null);
  };
  const cancel = () => {
    setDrag(null);
    setDraft(null);
  };

  const tools: Array<[Tool, ReactNode, string]> = [
    ['move', <IconPick key="i" />, tr('เลือก / ย้าย', 'Select / move', 'ເລືອກ / ຍ້າຍ')],
    ['body', <IconDrawBody key="i" />, tr('ลากขอบเขต', 'Draw outline', 'ລາກຂອບເຂດ')],
    ['outline', <IconSketch key="i" />, tr('วาดทีละมุม', 'Draw corners', 'ແຕ້ມທີລະມຸມ')],
    ...(free ? [] : ([['wing', <IconDrawWing key="i" />, tr('ลากปีก', 'Draw wing', 'ລາກປີກ')]] as Array<[Tool, ReactNode, string]>)),
    ['column', <IconAddColumn key="i" />, tr('เพิ่มเสา', 'Add columns', 'ເພີ່ມເສົາ')],
    ['beam', <IconAddBeam key="i" />, tr('เพิ่มอเส', 'Add beam', 'ເພີ່ມອະເສ')],
    ['post', <IconAddPost key="i" />, tr('เพิ่มเสาดั้ง', 'Add king post', 'ເພີ່ມເສົາດັ້ງ')],
  ];
  const hint = refused && (tool === 'post' || post)
    ? tr('เสาดั้งต้องอยู่ใต้สันหลังคา ตะเข้ หรือสะพานรับจันทัน', 'A king post stands under a ridge, hip, valley or rafter beam', 'ເສົາດັ້ງຕ້ອງຢູ່ໃຕ້ສັນຫຼັງຄາ')
    : refused && beam
    ? tr('ย้ายไปตรงนั้นไม่ได้ เพราะเสาบนแนวนี้จะชนเสาอื่นหรือออกนอกผัง', 'It cannot go there: a column on this line would meet another one or leave the plan')
    : refused
    ? tr('ทำแบบนั้นไม่ได้ เส้นขอบจะตัดกันหรือด้านจะสั้นเกินไป', 'That does not work: the outline would cross itself or a side would get too short', 'ເຮັດບໍ່ໄດ້ ເສັ້ນຂອບຈະຕັດກັນ')
    : tool === 'outline'
    ? path.length
      ? tr('แตะมุมถัดไป แตะมุมแรกหรือกด Enter เพื่อปิดรูป', 'Tap the next corner; tap the first one or press Enter to close', 'ແຕະມຸມຖັດໄປ ແຕະມຸມທຳອິດເພື່ອປິດ')
      : tr('แตะมุมแรกของแนวผนังหรือแนวเสา แล้วไล่ไปรอบหลังคา', 'Tap the first corner on the column line, then go round the roof', 'ແຕະມຸມທຳອິດ ແລ້ວໄລ່ໄປຮອບຫຼັງຄາ')
    : tool === 'beam'
    ? first
      ? tr('แตะปลายอีกด้าน เส้นจะเข้าหาเสา ผนัง หรืออเสที่อยู่ใกล้ กด Esc เพื่อยกเลิก', 'Tap the other end. It snaps to columns, walls and beams. Esc cancels.', 'ແຕະປາຍອີກດ້ານ')
      : tr('แตะจุดเริ่มของอเสเส้นใหม่', 'Tap where the new beam starts', 'ແຕະຈຸດເລີ່ມຂອງອະເສ')
    : tool === 'post'
    ? tr('แตะบนสันหลังคา ตะเข้ หรือสะพานรับจันทัน เพื่อวางเสาดั้ง ถ้าไม่มีอเสรับจะเพิ่มให้', 'Tap a ridge, hip, valley or rafter beam to stand a king post there. A beam is added under it when there is none.', 'ແຕະສັນຫຼັງຄາເພື່ອວາງເສົາດັ້ງ')
    : locked
    ? tr('ผังเสานำเข้าจาก RC-FloorFEM ล็อกพิกัดไว้ให้ตรงกัน', 'These columns come from RC-FloorFEM and are locked to match it', 'ຜັງເສົາຈາກ RC-FloorFEM ຖືກລັອກໄວ້')
    : {
        move: tr('คลิกเส้นขอบเพื่อตั้งความชัน คลิกอเส เสาดั้ง หรือเสา เพื่อลบหรือลากย้าย', 'Click a side to set its slope. Click a beam, king post or column to delete it, or drag to move it.', 'ຄລິກເສັ້ນຂອບເພື່ອເລືອກຄວາມຊັນ ລາກເພື່ອປັບຂະໜາດ'),
        outline: '', beam: '', post: '',
        body: tr('ลากจากมุมหนึ่งไปอีกมุมเพื่อกำหนดตัวหลังคา', 'Drag from corner to corner for the main roof', 'ລາກຈາກມຸມໜຶ່ງໄປອີກມຸມ'),
        wing: tr('ลากจากขอบขวาของตัวหลังคาออกไป ใกล้มุมล่างได้ตัว L ใกล้กลางได้ตัว T', 'Drag out from the right edge: near the lower corner gives an L, near the middle a T', 'ລາກອອກຈາກຂອບຂວາ'),
        column: tr('แตะตำแหน่งที่ต้องการวางเสา จะเข้าแนวกับขอบและเสาต้นอื่นให้', 'Tap where a column goes. It lines up with edges and other columns.', 'ແຕະຕຳແໜ່ງວາງເສົາ'),
      }[tool];

  // Metre grid, coarser when zoomed out
  const cell = gridCell(view.k);
  const grid = (from: number, to: number) => Array.from({ length: Math.max(0, Math.floor(to / cell) - Math.ceil(from / cell) + 1) }, (_, i) => (Math.ceil(from / cell) + i) * cell);
  const isMain = (v: number) => Math.abs(v / (5 * cell) - Math.round(v / (5 * cell))) < 1e-6;
  const [gx, gy] = [grid((-VW - view.x0) / view.k, (2 * VW - view.x0) / view.k), grid((view.y0 - 2 * VH) / view.k, (view.y0 + VH) / view.k)];
  // Column lines and dimensions as on the plan view; while something is dragged the new outline counts, not the last model
  const reachOut = planLines(cur);
  const eaves = draft
    ? [{ x: Math.min(...reachOut.xs) - cur.oh, y: Math.min(...reachOut.ys) - cur.oh }, { x: Math.max(...reachOut.xs) + cur.oh, y: Math.max(...reachOut.ys) + cur.oh }]
    : model.nodes;
  /** Middle of the widest gap between columns along an edge, so a handle never sits on a column */
  const gap = (along: 'x' | 'y', edge: number, from: number, to: number) => {
    const other = along === 'x' ? 'y' : 'x';
    const stops = [from, ...columns.filter((c) => Math.abs(c[other] - edge) < 0.2 && c[along] > from && c[along] < to).map((c) => c[along]).sort((p, q) => p - q), to];
    let best = 0;
    for (let i = 1; i < stops.length; i++) if (stops[i] - stops[i - 1] > stops[best + 1] - stops[best] + 0.01) best = i - 1;
    return (stops[best] + stops[best + 1]) / 2;
  };
  const handles: Array<[Edge, number, number]> = locked || free || tool !== 'move' ? [] : [
    ['left', 0, gap('y', 0, 0, cur.L)],
    ['right', cur.W, gap('y', cur.W, wing ? wing.y1 : 0, cur.L)],
    ['top', gap('x', cur.L, 0, cur.W), cur.L],
    ['bottom', gap('x', 0, 0, cur.W), 0],
    ...(wing ? ([['wingEnd', wing.x1, gap('y', wing.x1, wing.y0, wing.y1)], ['wingTop', gap('x', wing.y1, wing.x0, wing.x1), wing.y1]] as Array<[Edge, number, number]>) : []),
  ];
  /** Middle of the widest gap between columns on side i */
  const sideMid = (i: number): PlanPoint => {
    const [a, b] = [edges[i], edges[(i + 1) % edges.length]];
    const stops = [0, ...columns.map((c) => toEdge(a, b, c)).filter((h) => h.off < 0.2).map((h) => h.t), 1].sort((p, q) => p - q);
    let best = 0;
    for (let k = 1; k < stops.length; k++) if (stops[k] - stops[k - 1] > stops[best + 1] - stops[best] + 0.002) best = k - 1;
    const t = (stops[best] + stops[best + 1]) / 2;
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  };
  const own = side && side.i < edges.length ? side : null;
  const slopeAt = (i: number) => edges[i].slopeDeg ?? cur.slopeDeg;
  const span = longestEdgeSpan(cur, columns);
  const rect = drag?.kind === 'draw' && drag;

  return (
    <div className="viewport-stage sketch">
      <div className="viewport-toolbar">
        {tools.map(([id, icon, name]) => (
          <button key={id} type="button" className={`btn-sm ${tool === id ? 'active' : ''}`} aria-pressed={tool === id} disabled={locked && !['outline', 'move', 'beam', 'post'].includes(id)} onClick={() => { setTool(id); setHover(null); setPath([]); setFirst(null); clear(); setRefused(false); }}>
            {icon} {name}
          </button>
        ))}
        <select
          className="sk-template" value="" disabled={locked} aria-label={tr('เริ่มจากแม่แบบ', 'Start from a template')}
          onChange={(e) => {
            commit(withOutline({ ...inp, floorEdits: undefined, customSupports: undefined, supportOverrides: {} }, outlineTemplate(e.target.value as TemplateId)));
            setCam(null);
            clear();
            setTool('move');
          }}
        >
          <option value="">{tr('แม่แบบ…', 'Template…', 'ແມ່ແບບ…')}</option>
          {OUTLINE_TEMPLATES.map(([id, th, en]) => <option key={id} value={id}>{tr(th, en)}</option>)}
        </select>
        <span className="toolbar-sep" />
        {tool === 'outline' && (
          <>
            <label className="sk-snap"><input type="checkbox" checked={anyAngle} onChange={(e) => setAnyAngle(e.target.checked)} /> {tr('มุมเฉียง', 'Any angle', 'ມຸມສະຫຼຽງ')}</label>
            {path.length > 2 && <button type="button" className="btn-sm active" onClick={() => closePath(path)}>{tr('ปิดรูป', 'Close', 'ປິດຮູບ')}</button>}
            {path.length > 0 && <button type="button" className="btn-sm" onClick={() => setPath(path.slice(0, -1))}>{tr('ถอยมุม', 'Undo corner', 'ຖອຍມຸມ')}</button>}
          </>
        )}
        <label className="sk-snap">
          {tr('จับระยะ', 'Snap', 'ຈັບໄລຍະ')}
          <select value={step} onChange={(e) => setStep(Number(e.target.value))}>
            {SNAP_STEPS.map((s) => <option key={s} value={s}>{s * 100} {tr('ซม.', 'cm', 'ຊມ')}</option>)}
          </select>
        </label>
        <button type="button" className={`btn-sm ${showGrid ? 'active' : ''}`} aria-pressed={showGrid} onClick={() => setShowGrid((v) => !v)}><IconGrid /> {tr('กริด', 'Grid', 'ກຣິດ')}</button>
        <button type="button" className={`btn-sm ${showDims ? 'active' : ''}`} aria-pressed={showDims} onClick={() => setShowDims((v) => !v)}><IconDimension /> {tr('ระยะ', 'Dimensions')}</button>
        <button type="button" className="btn-sm" aria-label={tr('ย่อ', 'Zoom out', 'ຫຍໍ້')} onClick={() => zoomBy(1 / 1.25)}><IconZoomOut /></button>
        <button type="button" className="btn-sm" aria-label={tr('พอดีจอ', 'Fit', 'ພໍດີຈໍ')} onClick={() => setCam(null)}><IconFit /></button>
        <button type="button" className="btn-sm" aria-label={tr('ขยาย', 'Zoom in', 'ຂະຫຍາຍ')} onClick={() => zoomBy(1.25)}><IconZoomIn /></button>
        {inp.floorEdits && (
          <button type="button" className="btn-sm" onClick={() => { clear(); commit({ ...inp, floorEdits: undefined }); }}>
            <IconAuto /> {tr('คืนอเสและเสาดั้งอัตโนมัติ', 'Automatic beams and posts', 'ອະເສ ແລະ ເສົາດັ້ງອັດຕະໂນມັດ')}
          </button>
        )}
        {locked ? (
          <button type="button" className="btn-sm" onClick={onUnlock}><IconUnlock /> {tr('ปลดล็อกผังเสา', 'Unlock columns', 'ປົດລັອກ')}</button>
        ) : (
          <>
            {free && corner !== null && corner < edges.length && (
              <button type="button" className="btn-sm" disabled={!removeCorner(edges, corner)} onClick={() => { change(removeCorner(edges, corner)); setCorner(null); }}>
                <IconDelete /> {tr('ลบมุมนี้', 'Delete corner', 'ລຶບມຸມນີ້')}
              </button>
            )}
            {chosen && (
              <button type="button" className="btn-sm" disabled={columns.length <= 3} onClick={() => drop(chosen.id)}>
                <IconDelete /> {tr(`ลบเสา ${chosen.label}`, `Delete ${chosen.label}`, `ລຶບເສົາ ${chosen.label}`)}
              </button>
            )}
            {!!inp.customSupports?.length && (
              <button type="button" className="btn-sm" onClick={() => { setSelected(null); commit({ ...inp, customSupports: undefined, supportOverrides: {} }); }}>
                <IconAuto /> {tr('วางเสาอัตโนมัติ', 'Automatic columns', 'ວາງເສົາອັດຕະໂນມັດ')}
              </button>
            )}
          </>
        )}
      </div>

      <svg
        ref={svg}
        className={`plan-svg sketch-svg tool-${locked && tool !== 'outline' ? 'locked' : tool} ${panning ? 'panning' : ''}`}
        viewBox={`0 0 ${VW} ${VH}`}
        role="img"
        aria-label={tr(`ผังหลังคา ${cur.W} × ${cur.L} ม. เสา ${columns.length} ต้น`, `Roof plan ${cur.W} × ${cur.L} m, ${columns.length} columns`)}
        onPointerDown={(e) => down(e)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={(e) => {
          fingers.current.delete(e.pointerId);
          if (!fingers.current.size) ground.current = null;
          setPanning(false);
          cancel();
        }}
        onPointerDownCapture={press}
        onPointerLeave={() => {
          setHover(null);
          setSpot(null);
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {showGrid && (
          <g className="sk-grid">
            {gx.map((v) => <line key={`x${v}`} className={isMain(v) ? 'main' : ''} x1={X(v)} y1={-VH} x2={X(v)} y2={2 * VH} />)}
            {gy.map((v) => <line key={`y${v}`} className={isMain(v) ? 'main' : ''} x1={-VW} y1={Y(v)} x2={2 * VW} y2={Y(v)} />)}
          </g>
        )}
        <polygon className="sk-body" points={outline.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')} />
        {plan && plan.faces.map((f, k) => {
          // One tint for every plane that faces the same way
          const a = Math.round((Math.atan2(plan.planes[k].n.y, plan.planes[k].n.x) / Math.PI) * 2 + 4) % 4;
          return f.length > 0 && <path key={`f${k}`} className={`sk-face tint${a}`} d={ringPath(f.map(([p, q]) => [X(p.x), Y(p.y), X(q.x), Y(q.y)]))} />;
        })}
        {plan && (
          <g className="sk-roof free">
            {plan.arcs.map((a, i) => <line key={i} className={a.kind} x1={X(a.a.x)} y1={Y(a.a.y)} x2={X(a.b.x)} y2={Y(a.b.y)} />)}
          </g>
        )}
        {plan && <polygon className="sk-wall" points={outline.map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')} />}
        {!draft && !free && (
          <g className="sk-roof">
            {model.elems.filter((el) => ['ridge', 'hip', 'valley'].includes(el.group)).map((el) => {
              const [a, b] = [model.nodes[el.n1], model.nodes[el.n2]];
              return <line key={el.id} x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)} />;
            })}
          </g>
        )}
        {tool === 'move' && edges.map((a, i) => {
          const b = edges[(i + 1) % edges.length];
          return (
            <g key={`s${i}`} className={`sk-side ${own?.i === i ? 'active' : ''}`} onPointerDown={(e) => down(e, { kind: 'side', i, from: at(e) })}>
              <line className="hit" x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)} />
              <line className="show" x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)} />
            </g>
          );
        })}
        {free && tool !== 'outline' && edges.map((a, i) => {
          const b = edges[(i + 1) % edges.length];
          const len = edgeLength(edges, i);
          const out: PlanPoint = { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
          const m = sideMid(i);
          const [px, py] = [X(m.x) - out.x * 24, Y(m.y) + out.y * 24];
          const n = edges.length;
          // Beside a porch there is no room outside the overhang
          const far = isReflex(edges, i) || isReflex(edges, (i + 1) % n) ? 20 : cur.oh * view.k + 14;
          const [lx, ly] = [(X(a.x) + X(b.x)) / 2 + out.x * far, (Y(a.y) + Y(b.y)) / 2 - out.y * far];
          const up = Math.abs(out.x) > 0.7;
          return (
            <g key={`t${i}`} className="sk-side-text">
              {len * view.k > 34 && <text className="len" x={lx} y={ly + 4} transform={up ? `rotate(-90 ${lx} ${ly})` : undefined}>{len.toFixed(2)}</text>}
              {len * view.k > 48 && (
                <text className={edges[i].gable ? 'gable' : 'slope'} x={px} y={py + 4}>{edges[i].gable ? tr('จั่ว', 'gable', 'ຈົ່ວ') : `${slopeAt(i)}°`}</text>
              )}
            </g>
          );
        })}
        {showDims && columns.length > 0 && (
          <g pointerEvents="none" dangerouslySetInnerHTML={{ __html: planGrid({ nodes: eaves, supports: columns }, X, Y, INK, 11, free ? { x: 14, y: 14 } : undefined) }} />
        )}
        {!draft && (
          <g className={`sk-ties ${tool === 'move' ? 'pick' : ''}`}>
            {beams.map((b, i) => {
              const on = b === myBeam;
              return (
                <g
                  key={i} className={`${b.wall ? 'wall' : ''} ${on ? 'active' : ''}`}
                  onPointerDown={b.wall || tool !== 'move' ? undefined : (e) => {
                    const p = at(e);
                    const t = toEdge(b.a, b.b, p).t;
                    const spot = { x: b.a.x + t * (b.b.x - b.a.x), y: b.a.y + t * (b.b.y - b.a.y) };
                    // Another press on the picked beam keeps the choice of line or span
                    const whole = on ? beam!.whole : true;
                    const line: Line = whole ? [b.a, b.b] : near(b.spans, (s) => s, spot) ?? [b.a, b.b];
                    down(e, { kind: 'beam', line, whole, at: spot, from: p, by: 0 });
                  }}
                >
                  {!b.wall && <line className="hit" x1={X(b.a.x)} y1={Y(b.a.y)} x2={X(b.b.x)} y2={Y(b.b.y)} />}
                  <line className="show" x1={X(b.a.x)} y1={Y(b.a.y)} x2={X(b.b.x)} y2={Y(b.b.y)} />
                </g>
              );
            })}
            {myLine && <line className="chosen" x1={X(myLine[0].x)} y1={Y(myLine[0].y)} x2={X(myLine[1].x)} y2={Y(myLine[1].y)} />}
          </g>
        )}
        {handles.map(([edge, x, y]) => (
          <g key={edge} className={`sk-handle ${edge === 'top' || edge === 'bottom' || edge === 'wingTop' ? 'ns' : 'ew'}`} onPointerDown={(e) => down(e, { kind: 'edge', edge })}>
            <circle cx={X(x)} cy={Y(y)} r={18} />
            <rect x={X(x) - 6} y={Y(y) - 6} width={12} height={12} rx={3} />
          </g>
        ))}
        {free && tool === 'move' && edges.map((_, i) => {
          const m = sideMid(i);
          const b = edges[(i + 1) % edges.length];
          const flat = Math.abs(b.x - edges[i].x) > Math.abs(b.y - edges[i].y);
          return edgeLength(edges, i) * view.k > 30 && (
            <g key={`h${i}`} className={`sk-handle ${flat ? 'ns' : 'ew'}`} onPointerDown={(e) => down(e, { kind: 'side', i, from: at(e) })}>
              <circle cx={X(m.x)} cy={Y(m.y)} r={16} />
              <rect x={X(m.x) - 6} y={Y(m.y) - 6} width={12} height={12} rx={3} />
            </g>
          );
        })}
        {columns.map((c) => (
          <g key={c.id} className={`sk-col ${c.id === selected ? 'active' : ''} ${insidePlan(cur, c) && !model.idle?.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < 0.02) ? '' : 'bad'}`} onPointerDown={(e) => down(e, { kind: 'column', id: c.id })}>
            <circle cx={X(c.x)} cy={Y(c.y)} r={16} />
            <rect x={X(c.x) - 6} y={Y(c.y) - 6} width={12} height={12} />
            <text x={X(c.x) + 10} y={Y(c.y) - 9}>{c.label}</text>
          </g>
        ))}
        {!draft && posts.map((q, i) => {
          // Beside the column when it stands on one
          const s = columns.some((c) => Math.hypot(c.x - q.x, c.y - q.y) < 0.1) ? 12 : 0;
          const [cx, cy] = [X(q.x) - s, Y(q.y) + s];
          return (
            <g key={`p${i}`} className={`sk-post ${q === myPost ? 'active' : ''}`} onPointerDown={tool === 'move' ? (e) => down(e, { kind: 'post', from: { x: q.x, y: q.y }, to: null }) : undefined}>
              {tool === 'move' && <circle className="hit" cx={cx} cy={cy} r={s ? 8 : 12} />}
              <circle cx={cx} cy={cy} r={5.5} />
              <path d={`M${cx - 3.9} ${cy - 3.9}L${cx + 3.9} ${cy + 3.9}M${cx - 3.9} ${cy + 3.9}L${cx + 3.9} ${cy - 3.9}`} />
            </g>
          );
        })}
        {drag?.kind === 'beam' && drag.by !== 0 && (() => {
          const [a, b] = drag.line;
          const len = Math.hypot(b.x - a.x, b.y - a.y);
          const [dx, dy] = [(-(b.y - a.y) / len) * drag.by, ((b.x - a.x) / len) * drag.by];
          const k = axisOf(drag.line);
          return (
            <g className="sk-path">
              <polyline points={[a, b].map((p) => `${X(p.x + dx)},${Y(p.y + dy)}`).join(' ')} />
              <text x={X((a.x + b.x) / 2 + dx)} y={Y((a.y + b.y) / 2 + dy) - 10}>{k ? `${k.toUpperCase()} = ${(a[k] + (k === 'x' ? dx : dy)).toFixed(2)}` : `${Math.abs(drag.by).toFixed(2)} ${tr('ม.', 'm', 'ມ.')}`}</text>
            </g>
          );
        })()}
        {drag?.kind === 'post' && drag.to && <circle className="sk-spot post" cx={X(drag.to.x)} cy={Y(drag.to.y)} r={6} />}
        {tool === 'beam' && first && (
          <g className="sk-path">
            {hover && <polyline points={`${X(first.x)},${Y(first.y)} ${X(hover.x)},${Y(hover.y)}`} />}
            <circle cx={X(first.x)} cy={Y(first.y)} r={5} />
            {hover && <text x={X(hover.x)} y={Y(hover.y) - 12}>{Math.hypot(hover.x - first.x, hover.y - first.y).toFixed(2)} {tr('ม.', 'm', 'ມ.')}</text>}
          </g>
        )}
        {tool === 'post' && hover && <circle className="sk-spot post" cx={X(hover.x)} cy={Y(hover.y)} r={6} />}
        {free && tool === 'move' && edges.map((p, i) => {
          // Corner grips stand clear of the column on the corner
          const n = edges.length;
          const [a, b] = [edges[(i + n - 1) % n], edges[(i + 1) % n]];
          const [u, v] = [edgeLength(edges, (i + n - 1) % n), edgeLength(edges, i)];
          const [dx, dy] = [(p.x - a.x) / u - (b.x - p.x) / v, (p.y - a.y) / u - (b.y - p.y) / v];
          const l = Math.hypot(dx, dy) || 1;
          // Upper right is where the column name stands
          const s = dx > 0 && dy > 0 ? -20 : 20;
          const [cx, cy] = [X(p.x) + (dx / l) * s, Y(p.y) - (dy / l) * s];
          return (
            <g key={`k${i}`} className={`sk-corner ${corner === i ? 'active' : ''}`} onPointerDown={(e) => down(e, { kind: 'corner', i, from: at(e) })}>
              <circle className="hit" cx={cx} cy={cy} r={12} />
              <circle cx={cx} cy={cy} r={4.5} />
            </g>
          );
        })}
        {tool === 'outline' && path.length > 0 && (
          <g className="sk-path">
            <polyline points={[...path, ...(hover ? [hover] : [])].map((p) => `${X(p.x)},${Y(p.y)}`).join(' ')} />
            {path.map((p, i) => <circle key={i} className={i ? '' : 'first'} cx={X(p.x)} cy={Y(p.y)} r={i ? 4 : 7} />)}
            {hover && <text x={X(hover.x)} y={Y(hover.y) - 12}>{Math.hypot(hover.x - path[path.length - 1].x, hover.y - path[path.length - 1].y).toFixed(2)} {tr('ม.', 'm', 'ມ.')}</text>}
          </g>
        )}
        {(tool === 'outline' || tool === 'beam') && hover && <circle className="sk-spot" cx={X(hover.x)} cy={Y(hover.y)} r={4} />}
        {tool === 'column' && hover && <rect className="sk-ghost" x={X(hover.x) - 6} y={Y(hover.y) - 6} width={12} height={12} />}
        {rect && (
          <g className="sk-draw">
            <rect
              x={Math.min(X(rect.from.x), X(rect.to.x))} y={Math.min(Y(rect.from.y), Y(rect.to.y))}
              width={Math.abs(X(rect.to.x) - X(rect.from.x))} height={Math.abs(Y(rect.to.y) - Y(rect.from.y))}
            />
            <text x={X(rect.to.x)} y={Y(rect.to.y) - 12}>
              {drawn
                ? 'W' in drawn ? `${drawn.W.toFixed(2)} × ${drawn.L.toFixed(2)}` : `${tr('ปีก', 'Wing', 'ປີກ')} ${drawn.roofType}: ${drawn.wingL!.toFixed(2)} × ${drawn.wingW!.toFixed(2)}`
                : tr('ลากต่อ', 'keep dragging', 'ລາກຕໍ່')}
            </text>
          </g>
        )}
      </svg>

      {own && tool === 'move' && (
        <div className={cardAt(sideMid(own.i))} role="group" aria-label={tr(`ตั้งค่าด้าน ${own.i + 1}`, `Settings of side ${own.i + 1}`)}>
          <div className="sk-card-head">
            <strong>{tr(`ด้าน ${own.i + 1}`, `Side ${own.i + 1}`, `ດ້ານ ${own.i + 1}`)}</strong>
            <button type="button" className="btn-sm" aria-label={tr('ปิด', 'Close', 'ປິດ')} onClick={() => setSide(null)}><IconClose /></button>
          </div>
          <div className="sk-card-row" role="radiogroup" aria-label={tr('ชนิดของด้าน', 'Kind of side')}>
            <button type="button" role="radio" aria-checked={!edges[own.i].gable} className={`btn-sm ${edges[own.i].gable ? '' : 'active'}`} onClick={() => edges[own.i].gable && change(setEdge(edges, own.i, { gable: false }))}>
              <IconSlope /> {tr('ลาด', 'Slope', 'ລາດ')}
            </button>
            <button type="button" role="radio" aria-checked={!!edges[own.i].gable} disabled={!canBeGable(edges, own.i)} className={`btn-sm ${edges[own.i].gable ? 'active' : ''}`} onClick={() => !edges[own.i].gable && change(setEdge(edges, own.i, { gable: true }))}>
              <IconGable /> {tr('จั่ว', 'Gable', 'ຈົ່ວ')}
            </button>
          </div>
          <div className="sk-card-row">
            {!edges[own.i].gable && (
              <label>{tr('ความชัน (°)', 'Slope (°)', 'ຄວາມຊັນ (°)')}
                <NumberInput value={slopeAt(own.i)} limits={ROOF_LIMITS.slopeDeg} onCommit={(v) => change(setEdge(edges, own.i, { slopeDeg: v === cur.slopeDeg ? undefined : v }))} />
              </label>
            )}
            <label>{tr('ยาว (ม.)', 'Length (m)', 'ຍາວ (ມ.)')}
              <NumberInput step="0.25" value={Math.round(edgeLength(edges, own.i) * 100) / 100} limits={{ min: 0.3, max: 120 }} onCommit={(v) => change(setEdgeLength(edges, own.i, v))} />
            </label>
          </div>
          <div className="sk-card-row">
            {!edges[own.i].gable && (
              <button type="button" className="btn-sm" onClick={() => { change(addPorch(edges, own.i, own.t)); setSide({ i: own.i + 2, t: 0.5 }); }} disabled={!addPorch(edges, own.i, own.t)}><IconPorch /> {tr('เพิ่มมุข', 'Add porch', 'ເພີ່ມມຸກ')}</button>
            )}
            {removePorch(edges, own.i) && (
              <button type="button" className="btn-sm" onClick={() => { change(removePorch(edges, own.i)); setSide(null); }}><IconDelete /> {tr('ลบมุขนี้', 'Remove porch', 'ລຶບມຸກນີ້')}</button>
            )}
          </div>
          {!canBeGable(edges, own.i) && <p>{tr('ด้านที่ติดมุมเว้าเป็นจั่วไม่ได้ ให้เลือกด้านปลายปีกหรือปลายมุข', 'A side next to an inner corner cannot be a gable. Pick the end of the wing or porch.')}</p>}
          {cur.roofType === 'manila' && <p>{tr('เมื่อแก้ด้านใด จั่วเล็กของทรงมะนิลาจะหายไป กลายเป็นปั้นหยาที่แก้ทีละด้านได้', 'Changing a side turns this Manila roof into a hip roof without its small gables.')}</p>}
        </div>
      )}

      {myLine && tool === 'move' && (() => {
        const k = axisOf(myLine);
        const along = beam!.whole && !locked ? colsOn(myLine).filter((c) => !outline.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 0.02)).length : 0;
        const len = Math.hypot(myLine[1].x - myLine[0].x, myLine[1].y - myLine[0].y);
        const n = k === 'x' ? -(myLine[1].y - myLine[0].y) / len : (myLine[1].x - myLine[0].x) / len;
        return (
          <div className={cardAt({ x: (myLine[0].x + myLine[1].x) / 2, y: (myLine[0].y + myLine[1].y) / 2 })} role="group" aria-label={tr('อเสที่เลือก', 'Selected beam')}>
            <div className="sk-card-head">
              <strong>{tr('อเส', 'Beam', 'ອະເສ')} {k && `${k.toUpperCase()} = ${myLine[0][k].toFixed(2)}`}</strong>
              <button type="button" className="btn-sm" aria-label={tr('ปิด', 'Close', 'ປິດ')} onClick={() => setBeam(null)}><IconClose /></button>
            </div>
            <div className="sk-card-row" role="radiogroup" aria-label={tr('ส่วนที่แก้', 'Part to change')}>
              <button type="button" role="radio" aria-checked={beam!.whole} className={`btn-sm ${beam!.whole ? 'active' : ''}`} onClick={() => setBeam({ ...beam!, whole: true })}>{tr('ทั้งแนว', 'Whole line', 'ທັງແນວ')}</button>
              <button type="button" role="radio" aria-checked={!beam!.whole} disabled={myBeam!.spans.length < 2} className={`btn-sm ${beam!.whole ? '' : 'active'}`} onClick={() => setBeam({ ...beam!, whole: false })}>{tr('เฉพาะช่วงนี้', 'This span', 'ສະເພາະຊ່ວງນີ້')}</button>
            </div>
            <div className="sk-card-row">
              {k && (
                <label>{tr('ตำแหน่ง', 'Position', 'ຕຳແໜ່ງ')} {k.toUpperCase()} ({tr('ม.', 'm', 'ມ.')})
                  <NumberInput step="0.05" value={Math.round(myLine[0][k] * 100) / 100} limits={{ min: -120, max: 240 }} onCommit={(v) => shift(myLine, beam!.whole, (v - myLine[0][k]) * n, beam!.at)} />
                </label>
              )}
              <div>{tr('ยาว', 'Length', 'ຍາວ')}<br /><strong>{len.toFixed(2)} {tr('ม.', 'm', 'ມ.')}</strong></div>
            </div>
            <div className="sk-card-row">
              <button type="button" className="btn-sm" onClick={dropBeam}><IconDelete /> {beam!.whole ? tr('ลบทั้งแนว', 'Delete line', 'ລຶບທັງແນວ') : tr('ลบช่วงนี้', 'Delete span', 'ລຶບຊ່ວງນີ້')}</button>
            </div>
            <p className="tip">{along > 0 ? tr(`ลากเส้นเพื่อย้าย เสา ${along} ต้นบนแนวนี้จะย้ายตาม`, `Drag the line to move it. ${along} columns on it go along.`) : tr('ลากเส้นเพื่อย้าย', 'Drag the line to move it.', 'ລາກເພື່ອຍ້າຍ')}</p>
          </div>
        );
      })()}

      {myPost && tool === 'move' && (
        <div className={cardAt(myPost)} role="group" aria-label={tr('เสาดั้งที่เลือก', 'Selected king post')}>
          <div className="sk-card-head">
            <strong>{tr('เสาดั้ง', 'King post', 'ເສົາດັ້ງ')} {tr('สูง', 'height', 'ສູງ')} {myPost.h.toFixed(2)} {tr('ม.', 'm', 'ມ.')}</strong>
            <button type="button" className="btn-sm" aria-label={tr('ปิด', 'Close', 'ປິດ')} onClick={() => setPost(null)}><IconClose /></button>
          </div>
          <div className="sk-card-row">
            {(['x', 'y'] as const).map((k) => (
              <label key={k}>{k.toUpperCase()} ({tr('ม.', 'm', 'ມ.')})
                <NumberInput step="0.05" value={Math.round(myPost[k] * 100) / 100} limits={{ min: -120, max: 240 }} onCommit={(v) => {
                  const to = postSpot(model, { x: myPost.x, y: myPost.y, [k]: v }, 0.01, 0.05);
                  setRefused(!to);
                  if (!to) return;
                  commit(addPost(removePost(inp, myPost), to));
                  setPost(to);
                }} />
              </label>
            ))}
          </div>
          <div className="sk-card-row">
            <button type="button" className="btn-sm" onClick={dropPost}><IconDelete /> {tr('ลบเสาดั้งนี้', 'Delete post', 'ລຶບເສົາດັ້ງນີ້')}</button>
          </div>
          <p className="tip">{tr('ลากไปตามสันหลังคาหรือตะเข้เพื่อย้าย', 'Drag it along the ridge or hip to move it.', 'ລາກໄປຕາມສັນຫຼັງຄາເພື່ອຍ້າຍ')}</p>
        </div>
      )}

      <div className={`viewport-hint ${refused ? 'refused' : ''}`}>
        {locked && <IconLock />} {hint}
        <span className="sk-nav">{tr('สกรอลล์: ซูม · ลากพื้นที่ว่าง หรือลากปุ่มกลาง/ขวา: เลื่อน', 'Scroll: zoom · Drag empty ground, or the middle or right button: move', 'ເລື່ອນລໍ້: ຊູມ · ລາກບ່ອນຫວ່າງ ຫຼື ປຸ່ມກາງ/ຂວາ: ເລື່ອນ')}</span>
      </div>
      <div className="viewport-legend">
        {showGrid && <span className="sk-xy">{tr(`กริด ${cell} ม.`, `Grid ${cell} m`, `ກຣິດ ${cell} ມ.`)}{spot && ` · X ${spot.x.toFixed(2)} Y ${spot.y.toFixed(2)}`}</span>}
        <span className="sk-key"><i className="beam" />{tr('อเส', 'Beam', 'ອະເສ')} <i className="post" />{tr(`เสาดั้ง ${posts.length} ต้น`, `${posts.length} king posts`, `ເສົາດັ້ງ ${posts.length} ຕົ້ນ`)}</span>{' · '}
        {cur.W.toFixed(2)} × {cur.L.toFixed(2)} {tr('ม.', 'm', 'ມ.')}
        {hasWing(cur) && ` + ${tr('ปีก', 'wing', 'ປີກ')} ${(cur.wingL ?? 5).toFixed(2)} × ${(cur.wingW ?? 4).toFixed(2)}`}
        {' · '}{tr(`เสา ${columns.length} ต้น · ช่วงขอบยาวสุด ${span.toFixed(2)} ม.`, `${columns.length} columns · longest edge span ${span.toFixed(2)} m`, `ເສົາ ${columns.length} ຕົ້ນ · ຊ່ວງຍາວສຸດ ${span.toFixed(2)} ມ.`)}
      </div>
    </div>
  );
}

/** Boundary pieces of one plane joined into closed rings, as an SVG path */
function ringPath(parts: number[][]): string {
  const left = [...parts];
  const same = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by) < 0.6;
  let d = '';
  while (left.length) {
    const [x0, y0, x1, y1] = left.shift()!;
    let [x, y] = [x1, y1];
    d += `M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}`;
    while (!same(x, y, x0, y0)) {
      const i = left.findIndex((p) => same(p[0], p[1], x, y) || same(p[2], p[3], x, y));
      if (i < 0) break;
      const [p] = left.splice(i, 1);
      [x, y] = same(p[0], p[1], x, y) ? [p[2], p[3]] : [p[0], p[1]];
      d += `L${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    d += 'Z';
  }
  return d;
}
