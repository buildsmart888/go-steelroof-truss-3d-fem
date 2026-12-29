import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ROOF_LIMITS } from '../engine/projectSchema';
import type { RoofModel } from '../engine/roofGeometry';
import { canBeGable, cleanOutline, isReflex, outlineArea, presetOutline, roofPlan } from '../engine/roofPlanes';
import {
  addColumn, addPorch, bodyFromDrag, columnSpot, edgeLength, hasWing, insidePlan, longestEdgeSpan, moveColumn, moveCorner, moveEdge, nextCorner, outlineTemplate, planColumns, planLines, planOutline,
  removeColumn, removeCorner, removePorch, reshapeRoof, setEdge, setEdgeLength, SNAP_STEPS, snapTo, toEdge, usableOutline, wingFromDrag, withOutline, type PlanPoint, type TemplateId,
} from '../engine/roofSketch';
import { useI18n } from '../i18n/I18nContext';
import type { RoofEdge, RoofInputs } from '../types/steel';
import {
  IconAddColumn, IconAuto, IconClose, IconDelete, IconDrawBody, IconDrawWing, IconFit, IconGable, IconLock, IconPick, IconPorch, IconSketch, IconSlope, IconUnlock, IconZoomIn, IconZoomOut,
} from './icons';
import { NumberInput } from './NumberInput';

type Tool = 'move' | 'body' | 'wing' | 'outline' | 'column';
type Edge = 'left' | 'right' | 'top' | 'bottom' | 'wingEnd' | 'wingTop';
type Drag = { kind: 'draw'; from: PlanPoint; to: PlanPoint } | { kind: 'edge'; edge: Edge } | { kind: 'column'; id: string } | { kind: 'side'; i: number; from: PlanPoint } | { kind: 'corner'; i: number; from: PlanPoint };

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

const clamp = (v: number, lim: { min: number; max: number }) => Math.min(lim.max, Math.max(lim.min, v));

/** The plan as a drawing board: drag out the roof, pull its edges, place the columns. One drag is one undo step. */
export default function RoofSketch({ inp, model, onChange, onUnlock }: RoofSketchProps) {
  const { tr } = useI18n();
  const [tool, setTool] = useState<Tool>('move');
  const [step, setStep] = useState(0.25);
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<RoofInputs | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Side picked for its slope, and where along it the pointer was */
  const [side, setSide] = useState<{ i: number; t: number } | null>(null);
  const [corner, setCorner] = useState<number | null>(null);
  /** Corners drawn so far with the outline tool */
  const [path, setPath] = useState<PlanPoint[]>([]);
  const [anyAngle, setAnyAngle] = useState(false);
  const [refused, setRefused] = useState(false);
  const [hover, setHover] = useState<PlanPoint | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // One drawing unit is one pixel, so text and handles keep their size on a phone
  const [{ w: VW, h: VH }, setSize] = useState({ w: 960, h: 640 });
  useEffect(() => {
    const el = svg.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) setSize({ w: el.clientWidth, h: el.clientHeight });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const locked = !!inp.importedFromLabel;
  const cur = draft ?? inp;
  const free = cur.roofType === 'free';
  /** Outline with the setting of every side; a ready-made shape becomes a free one at the first change to a side */
  const edges = useMemo(() => cleanOutline(presetOutline(cur)), [cur]);
  const plan = useMemo(() => (free ? roofPlan({ ...cur, outline: edges }) : null), [free, cur, edges]);

  // The view keeps still during a drag, so the point stays under the pointer
  const view = useMemo(() => {
    const { xs, ys } = planLines(inp);
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
    const k = Math.min(Math.max(120, VW - 150) / (w * 1.12 + 0.6), Math.max(120, VH - 210) / (h * 1.12 + 0.6)) * zoom;
    return { k, x0: VW / 2 - (x0 + w / 2) * k, y0: VH / 2 + (y0 + h / 2) * k };
  }, [inp, zoom, VW, VH]);
  const X = (v: number) => view.x0 + v * view.k;
  const Y = (v: number) => view.y0 - v * view.k;
  const at = (e: { clientX: number; clientY: number }): PlanPoint => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: (p.x - view.x0) / view.k, y: (view.y0 - p.y) / view.k };
  };
  const reach = 12 / view.k;
  /** Sides as they were before the drag */
  const edges0 = useMemo(() => cleanOutline(presetOutline(inp)), [inp]);

  const columns = useMemo(() => planColumns(cur, model), [cur, model]);
  const outline = planOutline(cur);
  const { xs, wing } = planLines(cur);
  const chosen = columns.find((c) => c.id === selected);

  const commit = (next: RoofInputs | null | undefined) => {
    if (next && next !== inp) onChange(next);
  };
  const change = (next: RoofEdge[] | null) => {
    setRefused(!next);
    if (next) commit(withOutline(inp, next));
  };
  const pick = (i: number, t = 0.5) => {
    setSide({ i, t });
    setSelected(null);
    setCorner(null);
    setRefused(false);
  };
  const closePath = (pts: PlanPoint[]) => {
    const ring = cleanOutline(outlineArea(pts) < 0 ? [...pts].reverse() : pts);
    setPath([]);
    if (!usableOutline(ring)) return setRefused(true);
    commit(withOutline({ ...inp, ...(!locked && { customSupports: undefined, supportOverrides: {} }) }, ring));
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
  useEffect(() => {
    if (!chosen || locked) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || /INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      e.preventDefault();
      drop(chosen.id);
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

  const down = (e: ReactPointerEvent, start?: Drag) => {
    // Imported columns stay where they are, but the outline over them can still be drawn
    const onOutline = tool === 'outline' || start?.kind === 'side' || start?.kind === 'corner';
    if (e.button !== 0 || (locked && !onOutline)) return;
    e.stopPropagation();
    const p = at(e);
    if (tool === 'outline') {
      const q = nextCorner(path, p, step, anyAngle, reach);
      const first = path[0];
      if (path.length > 2 && Math.hypot(p.x - first.x, p.y - first.y) < 1.5 * reach) return closePath(path);
      const last = path[path.length - 1];
      if (!last || Math.hypot(q.x - last.x, q.y - last.y) > 0.2) setPath([...path, q]);
      return;
    }
    if (tool === 'column' && start?.kind !== 'column') {
      const spot = columnSpot(inp, columns, p, step, reach);
      const next = spot && addColumn(columns, spot);
      if (next) {
        commit({ ...inp, customSupports: next });
        setSelected(next[next.length - 1].id);
      }
      return;
    }
    let d = start;
    if (tool === 'body' || tool === 'wing') d = { kind: 'draw', from: p, to: p };
    if (!d) {
      setSelected(null);
      setSide(null);
      setCorner(null);
      return;
    }
    if (d.kind === 'column') {
      setSelected(d.id);
      setSide(null);
      setCorner(null);
    }
    svg.current!.setPointerCapture(e.pointerId);
    setDrag(d);
  };
  const move = (e: ReactPointerEvent) => {
    const p = at(e);
    if (!drag) {
      if (tool === 'column' && !locked) setHover(columnSpot(inp, columns, p, step, reach));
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
  const up = () => {
    if (drag?.kind === 'draw') {
      if (drawn) {
        commit(reshapeRoof(inp, drawn));
        setTool('move');
      }
    } else {
      // A press without a real movement picks the side or the corner
      if (!draft && drag?.kind === 'side') pick(drag.i, toEdge(edges0[drag.i], edges0[(drag.i + 1) % edges0.length], drag.from).t);
      else if (!draft && drag?.kind === 'edge') {
        const h = handles.find(([edge]) => edge === drag.edge);
        const near = h && edges0.map((a, i) => ({ i, ...toEdge(a, edges0[(i + 1) % edges0.length], { x: h[1], y: h[2] }) })).sort((a, b) => a.off - b.off)[0];
        if (near) pick(near.i, near.t);
      } else if (!draft && drag?.kind === 'corner') {
        setCorner(drag.i);
        setSide(null);
        setSelected(null);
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
    ['move', <IconPick key="i" />, tr('ปรับขอบ / ย้ายเสา', 'Pull edges / move columns', 'ປັບຂອບ / ຍ້າຍເສົາ')],
    ['body', <IconDrawBody key="i" />, tr('ลากขอบเขต', 'Draw outline', 'ລາກຂອບເຂດ')],
    ['outline', <IconSketch key="i" />, tr('วาดทีละมุม', 'Draw corners', 'ແຕ້ມທີລະມຸມ')],
    ...(free ? [] : ([['wing', <IconDrawWing key="i" />, tr('ลากปีก', 'Draw wing', 'ລາກປີກ')]] as Array<[Tool, ReactNode, string]>)),
    ['column', <IconAddColumn key="i" />, tr('เพิ่มเสา', 'Add columns', 'ເພີ່ມເສົາ')],
  ];
  const hint = refused
    ? tr('ทำแบบนั้นไม่ได้ เส้นขอบจะตัดกันหรือด้านจะสั้นเกินไป', 'That does not work: the outline would cross itself or a side would get too short', 'ເຮັດບໍ່ໄດ້ ເສັ້ນຂອບຈະຕັດກັນ')
    : tool === 'outline'
    ? path.length
      ? tr('แตะมุมถัดไป แตะมุมแรกหรือกด Enter เพื่อปิดรูป', 'Tap the next corner; tap the first one or press Enter to close', 'ແຕະມຸມຖັດໄປ ແຕະມຸມທຳອິດເພື່ອປິດ')
      : tr('แตะมุมแรกของแนวผนังหรือแนวเสา แล้วไล่ไปรอบหลังคา', 'Tap the first corner on the column line, then go round the roof', 'ແຕະມຸມທຳອິດ ແລ້ວໄລ່ໄປຮອບຫຼັງຄາ')
    : locked
    ? tr('ผังเสานำเข้าจาก RC-FloorFEM ล็อกพิกัดไว้ให้ตรงกัน', 'These columns come from RC-FloorFEM and are locked to match it', 'ຜັງເສົາຈາກ RC-FloorFEM ຖືກລັອກໄວ້')
    : {
        move: tr('คลิกเส้นขอบเพื่อเลือกลาด จั่ว หรือใส่ความชัน ลากจุดกลางขอบเพื่อปรับขนาด', 'Click a side to make it slope or a gable; drag its middle to resize', 'ຄລິກເສັ້ນຂອບເພື່ອເລືອກຄວາມຊັນ ລາກເພື່ອປັບຂະໜາດ'),
        outline: '',
        body: tr('ลากจากมุมหนึ่งไปอีกมุมเพื่อกำหนดตัวหลังคา', 'Drag from corner to corner for the main roof', 'ລາກຈາກມຸມໜຶ່ງໄປອີກມຸມ'),
        wing: tr('ลากจากขอบขวาของตัวหลังคาออกไป ใกล้มุมล่างได้ตัว L ใกล้กลางได้ตัว T', 'Drag out from the right edge: near the lower corner gives an L, near the middle a T', 'ລາກອອກຈາກຂອບຂວາ'),
        column: tr('แตะตำแหน่งที่ต้องการวางเสา จะเข้าแนวกับขอบและเสาต้นอื่นให้', 'Tap where a column goes. It lines up with edges and other columns.', 'ແຕະຕຳແໜ່ງວາງເສົາ'),
      }[tool];

  // Metre grid, coarser when zoomed out
  const cell = [0.5, 1, 2, 5, 10].find((c) => c * view.k >= 22) ?? 20;
  const grid = (from: number, to: number) => Array.from({ length: Math.max(0, Math.floor(to / cell) - Math.ceil(from / cell) + 1) }, (_, i) => (Math.ceil(from / cell) + i) * cell);
  const [gx, gy] = [grid((-VW - view.x0) / view.k, (2 * VW - view.x0) / view.k), grid((view.y0 - 2 * VH) / view.k, (view.y0 + VH) / view.k)];
  const dim = (key: string, a: [number, number], b: [number, number], text: string) => {
    const flat = Math.abs(a[1] - b[1]) < 1e-6;
    const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return (
      <g key={key} className="sk-dim">
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
        {[a, b].map(([x, y], i) => <line key={i} x1={x - 4} y1={y + 4} x2={x + 4} y2={y - 4} />)}
        <text x={mx} y={my} dy={-5} transform={flat ? undefined : `rotate(-90 ${mx} ${my})`}>{text}</text>
      </g>
    );
  };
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
  const right = Math.max(...xs);
  const span = longestEdgeSpan(cur, columns);
  const rect = drag?.kind === 'draw' && drag;

  return (
    <div className="viewport-stage sketch">
      <div className="viewport-toolbar">
        {tools.map(([id, icon, name]) => (
          <button key={id} type="button" className={`btn-sm ${tool === id ? 'active' : ''}`} aria-pressed={tool === id} disabled={locked && id !== 'outline' && id !== 'move'} onClick={() => { setTool(id); setHover(null); setPath([]); setRefused(false); }}>
            {icon} {name}
          </button>
        ))}
        <select
          className="sk-template" value="" disabled={locked} aria-label={tr('เริ่มจากแม่แบบ', 'Start from a template')}
          onChange={(e) => {
            commit(withOutline({ ...inp, customSupports: undefined, supportOverrides: {} }, outlineTemplate(e.target.value as TemplateId)));
            setSide(null);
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
        <button type="button" className="btn-sm" aria-label={tr('ย่อ', 'Zoom out', 'ຫຍໍ້')} onClick={() => setZoom((z) => Math.max(0.2, z / 1.25))}><IconZoomOut /></button>
        <button type="button" className="btn-sm" aria-label={tr('พอดีจอ', 'Fit', 'ພໍດີຈໍ')} onClick={() => setZoom(1)}><IconFit /></button>
        <button type="button" className="btn-sm" aria-label={tr('ขยาย', 'Zoom in', 'ຂະຫຍາຍ')} onClick={() => setZoom((z) => Math.min(4, z * 1.25))}><IconZoomIn /></button>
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
        className={`plan-svg sketch-svg tool-${locked && tool !== 'outline' ? 'locked' : tool}`}
        viewBox={`0 0 ${VW} ${VH}`}
        role="img"
        aria-label={tr(`ผังหลังคา ${cur.W} × ${cur.L} ม. เสา ${columns.length} ต้น`, `Roof plan ${cur.W} × ${cur.L} m, ${columns.length} columns`)}
        onPointerDown={(e) => down(e)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onPointerLeave={() => setHover(null)}
      >
        <g className="sk-grid">
          {gx.map((v) => <line key={`x${v}`} x1={X(v)} y1={-VH} x2={X(v)} y2={2 * VH} />)}
          {gy.map((v) => <line key={`y${v}`} x1={-VW} y1={Y(v)} x2={2 * VW} y2={Y(v)} />)}
        </g>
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
        {!free && dim('W', [X(0), Y(0) + 44], [X(cur.W), Y(0) + 44], `${cur.W.toFixed(2)} ${tr('ม.', 'm', 'ມ.')}`)}
        {wing && dim('w', [X(wing.x0), Y(0) + 44], [X(wing.x1), Y(0) + 44], `${(wing.x1 - wing.x0).toFixed(2)}`)}
        {!free && dim('L', [X(0) - 44, Y(0)], [X(0) - 44, Y(cur.L)], `${cur.L.toFixed(2)} ${tr('ม.', 'm', 'ມ.')}`)}
        {wing && dim('l', [X(right) + 34, Y(wing.y0)], [X(right) + 34, Y(wing.y1)], `${(wing.y1 - wing.y0).toFixed(2)}`)}
        {/* Distances between columns along the lower and left edges */}
        {!free && ([['x', 'y', 0], ['y', 'x', 0]] as const).flatMap(([a, o]) => {
          const line = [...new Set(columns.filter((c) => Math.abs(c[o]) < 0.16).map((c) => c[a]))].sort((p, q) => p - q);
          return line.slice(1).filter((v, i) => (v - line[i]) * view.k > 26 && line.length > 2).map((v, i) =>
            a === 'x'
              ? dim(`x${i}`, [X(line[i]), Y(0) + 24], [X(v), Y(0) + 24], (v - line[i]).toFixed(2))
              : dim(`y${i}`, [X(0) - 24, Y(line[i])], [X(0) - 24, Y(v)], (v - line[i]).toFixed(2)));
        })}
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
        {inp.gridBeams && !draft && (
          <g className="sk-ties">
            {model.elems.filter((e) => e.group === 'eave' && !e.isOverhang && model.nodes[e.n1].z < 0.01 && model.nodes[e.n2].z < 0.01).map((e) => (
              <line key={e.id} x1={X(model.nodes[e.n1].x)} y1={Y(model.nodes[e.n1].y)} x2={X(model.nodes[e.n2].x)} y2={Y(model.nodes[e.n2].y)} />
            ))}
          </g>
        )}
        {columns.map((c) => (
          <g key={c.id} className={`sk-col ${c.id === selected ? 'active' : ''} ${insidePlan(cur, c) ? '' : 'bad'}`} onPointerDown={(e) => down(e, { kind: 'column', id: c.id })}>
            <circle cx={X(c.x)} cy={Y(c.y)} r={16} />
            <rect x={X(c.x) - 6} y={Y(c.y) - 6} width={12} height={12} />
            <text x={X(c.x) + 10} y={Y(c.y) - 9}>{c.label}</text>
          </g>
        ))}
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
        {tool === 'outline' && hover && <circle className="sk-spot" cx={X(hover.x)} cy={Y(hover.y)} r={4} />}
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
        <div className="sk-card" role="group" aria-label={tr(`ตั้งค่าด้าน ${own.i + 1}`, `Settings of side ${own.i + 1}`)}>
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

      <div className={`viewport-hint ${refused ? 'refused' : ''}`}>
        {locked && <IconLock />} {hint}
      </div>
      <div className="viewport-legend">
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
