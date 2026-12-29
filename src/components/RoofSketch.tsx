import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ROOF_LIMITS } from '../engine/projectSchema';
import type { RoofModel } from '../engine/roofGeometry';
import {
  addColumn, bodyFromDrag, columnSpot, hasWing, insidePlan, longestEdgeSpan, moveColumn, planColumns, planLines, planOutline, removeColumn, reshapeRoof, SNAP_STEPS, snapTo,
  wingFromDrag, type PlanPoint,
} from '../engine/roofSketch';
import { useI18n } from '../i18n/I18nContext';
import type { RoofInputs } from '../types/steel';
import { IconAddColumn, IconAuto, IconDelete, IconDrawBody, IconDrawWing, IconFit, IconLock, IconPick, IconUnlock, IconZoomIn, IconZoomOut } from './icons';

type Tool = 'move' | 'body' | 'wing' | 'column';
type Edge = 'left' | 'right' | 'top' | 'bottom' | 'wingEnd' | 'wingTop';
type Drag = { kind: 'draw'; from: PlanPoint; to: PlanPoint } | { kind: 'edge'; edge: Edge } | { kind: 'column'; id: string };

interface RoofSketchProps {
  inp: RoofInputs;
  /** Latest model, for its columns and roof lines */
  model: RoofModel;
  onChange: (next: RoofInputs) => void;
  onUnlock: () => void;
}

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

  // The view keeps still during a drag, so the point stays under the pointer
  const view = useMemo(() => {
    const { xs, ys } = planLines(inp);
    const [w, h] = [Math.max(...xs), Math.max(...ys)];
    const k = Math.min(Math.max(120, VW - 150) / (w * 1.12 + 0.6), Math.max(120, VH - 210) / (h * 1.12 + 0.6)) * zoom;
    return { k, x0: VW / 2 - (w / 2) * k, y0: VH / 2 + (h / 2) * k };
  }, [inp, zoom, VW, VH]);
  const X = (v: number) => view.x0 + v * view.k;
  const Y = (v: number) => view.y0 - v * view.k;
  const at = (e: { clientX: number; clientY: number }): PlanPoint => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: (p.x - view.x0) / view.k, y: (view.y0 - p.y) / view.k };
  };
  const reach = 12 / view.k;

  const columns = useMemo(() => planColumns(cur, model), [cur, model]);
  const outline = planOutline(cur);
  const { xs, wing } = planLines(cur);
  const chosen = columns.find((c) => c.id === selected);

  const commit = (next: RoofInputs | null | undefined) => {
    if (next && next !== inp) onChange(next);
  };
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
    if (e.button !== 0 || locked) return;
    e.stopPropagation();
    const p = at(e);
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
    if (!d) return setSelected(null);
    if (d.kind === 'column') setSelected(d.id);
    svg.current!.setPointerCapture(e.pointerId);
    setDrag(d);
  };
  const move = (e: ReactPointerEvent) => {
    const p = at(e);
    if (!drag) {
      if (tool === 'column' && !locked) setHover(columnSpot(inp, columns, p, step, reach));
      return;
    }
    if (drag.kind === 'draw') setDrag({ ...drag, to: p });
    else if (drag.kind === 'edge') setDraft(pulled(drag.edge, p));
    else {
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
    } else commit(draft);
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
    ['wing', <IconDrawWing key="i" />, tr('ลากปีก', 'Draw wing', 'ລາກປີກ')],
    ['column', <IconAddColumn key="i" />, tr('เพิ่มเสา', 'Add columns', 'ເພີ່ມເສົາ')],
  ];
  const hint = locked
    ? tr('ผังเสานำเข้าจาก RC-FloorFEM ล็อกพิกัดไว้ให้ตรงกัน', 'These columns come from RC-FloorFEM and are locked to match it', 'ຜັງເສົາຈາກ RC-FloorFEM ຖືກລັອກໄວ້')
    : {
        move: tr('ลากจุดกลางขอบเพื่อปรับขนาด ลากเสาเพื่อย้าย', 'Drag the middle of an edge to resize, or a column to move it', 'ລາກຈຸດກາງຂອບເພື່ອປັບຂະໜາດ'),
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
  const handles: Array<[Edge, number, number]> = locked || tool !== 'move' ? [] : [
    ['left', 0, gap('y', 0, 0, cur.L)],
    ['right', cur.W, gap('y', cur.W, wing ? wing.y1 : 0, cur.L)],
    ['top', gap('x', cur.L, 0, cur.W), cur.L],
    ['bottom', gap('x', 0, 0, cur.W), 0],
    ...(wing ? ([['wingEnd', wing.x1, gap('y', wing.x1, wing.y0, wing.y1)], ['wingTop', gap('x', wing.y1, wing.x0, wing.x1), wing.y1]] as Array<[Edge, number, number]>) : []),
  ];
  const right = Math.max(...xs);
  const span = longestEdgeSpan(cur, columns);
  const rect = drag?.kind === 'draw' && drag;

  return (
    <div className="viewport-stage sketch">
      <div className="viewport-toolbar">
        {tools.map(([id, icon, name]) => (
          <button key={id} type="button" className={`btn-sm ${tool === id ? 'active' : ''}`} aria-pressed={tool === id} disabled={locked} onClick={() => { setTool(id); setHover(null); }}>
            {icon} {name}
          </button>
        ))}
        <span className="toolbar-sep" />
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
        className={`plan-svg sketch-svg tool-${locked ? 'locked' : tool}`}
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
        {!draft && (
          <g className="sk-roof">
            {model.elems.filter((el) => ['ridge', 'hip', 'valley'].includes(el.group)).map((el) => {
              const [a, b] = [model.nodes[el.n1], model.nodes[el.n2]];
              return <line key={el.id} x1={X(a.x)} y1={Y(a.y)} x2={X(b.x)} y2={Y(b.y)} />;
            })}
          </g>
        )}
        {dim('W', [X(0), Y(0) + 44], [X(cur.W), Y(0) + 44], `${cur.W.toFixed(2)} ${tr('ม.', 'm', 'ມ.')}`)}
        {wing && dim('w', [X(wing.x0), Y(0) + 44], [X(wing.x1), Y(0) + 44], `${(wing.x1 - wing.x0).toFixed(2)}`)}
        {dim('L', [X(0) - 44, Y(0)], [X(0) - 44, Y(cur.L)], `${cur.L.toFixed(2)} ${tr('ม.', 'm', 'ມ.')}`)}
        {wing && dim('l', [X(right) + 34, Y(wing.y0)], [X(right) + 34, Y(wing.y1)], `${(wing.y1 - wing.y0).toFixed(2)}`)}
        {/* Distances between columns along the lower and left edges */}
        {([['x', 'y', 0], ['y', 'x', 0]] as const).flatMap(([a, o]) => {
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
        {columns.map((c) => (
          <g key={c.id} className={`sk-col ${c.id === selected ? 'active' : ''} ${insidePlan(cur, c) ? '' : 'bad'}`} onPointerDown={(e) => down(e, { kind: 'column', id: c.id })}>
            <circle cx={X(c.x)} cy={Y(c.y)} r={16} />
            <rect x={X(c.x) - 6} y={Y(c.y) - 6} width={12} height={12} />
            <text x={X(c.x) + 10} y={Y(c.y) - 9}>{c.label}</text>
          </g>
        ))}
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

      <div className="viewport-hint">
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
