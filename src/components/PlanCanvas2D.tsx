import { chordPoints } from '../engine/truss2dSolver';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RoofModel } from '../engine/fem3dSolver';
import {
  axialMap, bounds, dimChain, distinct, fit, frameDiagram, GROUP_COLOR, middleFrame, planGrid, roofFrameLines, roofSectionElems, type ForceKey, type FrameBar, type Ink,
} from '../engine/figures';
import { SUPPORT_TYPE_LABEL } from '../engine/roofSupports';
import { usePanZoom } from '../hooks/usePanZoom';
import { secondaryName } from '../engine/secondaryTruss';
import { useI18n } from '../i18n/I18nContext';
import type { RoofAnalysisResult, RoofMemberGroup, TrussAnalysisResult, TrussModel } from '../types/steel';
import { IconDimension, IconFit, IconLabel, IconPurlin, IconReaction, IconZoomIn, IconZoomOut } from './icons';

interface PlanCanvas2DProps {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  theme: 'light' | 'dark';
  selectedId: string | null;
  /** False while the model waits for its analysis: failing members are not marked then */
  judged?: boolean;
  onSelectMember: (id: string | null) => void;
}

const LIGHT: Ink = { line: '#64748b', text: '#0f172a', paper: '#ffffff' };
const DARK: Ink = {
  line: '#94a3b8', text: '#e2e8f0', paper: '#020617',
  force: { N: '#a78bfa', V: '#38bdf8', M: '#fb7185' }, axial: { tension: '#60a5fa', compression: '#fb7185' },
};
const SELECTED = '#eab308';
const FAILED = '#e11d48';
const size = 11;

/** Purlins first, then rafters, then the beams they rest on */
const drawOrder = (g: RoofMemberGroup) => (g === 'purlin' ? 0 : g === 'king' || g === 'strut' ? 1 : g === 'rafter' ? 2 : 3);
const Drawn = ({ svg }: { svg: string }) => <g pointerEvents="none" dangerouslySetInnerHTML={{ __html: svg }} />;

export default function PlanCanvas2D(props: PlanCanvas2DProps) {
  const { mode, roofModel, roofResult, theme, selectedId, onSelectMember, judged = true } = props;
  /** Line of secondary trusses drawn, counted from 0, or null for the main truss */
  const [line, setLine] = useState<number | null>(null);
  const secondary = mode === 'truss' ? props.trussResult?.secondary : undefined;
  const sub = line === null ? undefined : secondary?.lines[Math.min(line, secondary.lines.length - 1)];
  const trussModel = sub ? secondary!.model : props.trussModel;
  const trussResult = sub ? sub.result : props.trussResult;
  const { tr, locale } = useI18n();
  const [showReactions, setShowReactions] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [showPurlins, setShowPurlins] = useState(true);
  const [showDims, setShowDims] = useState(true);
  const [force, setForce] = useState<ForceKey | null>(null);
  const [caseId, setCaseId] = useState('SLS');
  /** Position of the section drawn, or null for the plan */
  const [cut, setCut] = useState<number | null>(null);

  const ink = theme === 'dark' ? DARK : LIGHT;
  const red = theme === 'dark' ? '#fca5a5' : '#b91c1c';
  const isRoof = mode === 'roof';
  const frames = useMemo(() => (roofModel ? roofFrameLines(roofModel) : []), [roofModel]);
  const at = cut !== null && frames.length ? frames.reduce((a, v) => (Math.abs(v - cut) < Math.abs(a - cut) ? v : a)) : null;
  const isPlan = isRoof && at === null;
  const stage = useRef<HTMLDivElement>(null);
  // The sheet takes the shape of the screen, close to one unit per pixel but never too narrow for the text
  const [[W, H, bar], setSheet] = useState([960, 620, 50]);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fitSheet = () => {
      if (!el.clientWidth || !el.clientHeight) return;
      const w = Math.min(1200, Math.max(620, el.clientWidth));
      const k = w / el.clientWidth;
      const tools = (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
      setSheet([w, Math.round(el.clientHeight * k), Math.round((tools + 12) * k)]);
    };
    fitSheet();
    const ro = new ResizeObserver(fitSheet);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  const { ref, dragged, step, viewBox } = usePanZoom(W, H);

  const result = isRoof ? roofResult : trussResult;
  const cases = result?.displayCases ?? [];
  const shown = cases.find((c) => c.id === caseId) ?? cases[0];

  const drawing = useMemo((): ReactNode => {
    if (!result || !shown) return null;
    const lineNow = result.lineByCase[shown.id];
    const pick = (id: string) => () => !dragged.current && onSelectMember(id);
    /** A member with a wide band, so it can be hit with a finger; the band is red when the member fails */
    const member = (id: string, pass: boolean, a: [number, number], b: [number, number], stroke: string, width: number, opacity = 1) => (
      <g key={id} style={{ cursor: 'pointer' }} onClick={pick(id)}>
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={pass || !judged ? 'transparent' : FAILED} strokeOpacity={0.28} strokeWidth={Math.max(9, width + 6)} strokeLinecap="round" />
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={id === selectedId ? SELECTED : stroke} strokeWidth={id === selectedId ? width + 2.4 : width} strokeOpacity={id === selectedId ? 1 : opacity} strokeLinecap="round" />
      </g>
    );
    const name = (id: string, a: [number, number], b: [number, number], text = id) => (
      <text key={`t${id}`} x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - 4} textAnchor="middle" fill={ink.text} stroke={ink.paper} strokeWidth={2.4} paintOrder="stroke" fontSize={8.5} fontWeight={600} pointerEvents="none">{text}</text>
    );
    const diagram = (bars: FrameBar[], reach: number, truss = false) =>
      force ? <Drawn svg={truss && force === 'N' ? axialMap(bars, lineNow, ink, 9.5) : frameDiagram(bars, lineNow, force, reach, ink, 9.5)} /> : null;

    if (isRoof && roofModel && roofResult) {
      const { nodes, elems, supports } = roofModel;
      const forces = roofResult.reactionsByCase[shown.id] ?? {};
      if (at === null) {
        const box = bounds(nodes.map((n) => n.x), nodes.map((n) => n.y));
        const { X, Y } = fit(box, W, H, { l: 128, r: 104, t: bar + 92, b: 104 });
        const P = (n: number): [number, number] => [X(nodes[n].x), Y(nodes[n].y)];
        const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
        const list = [...roofResult.elemResults].map((e, i) => ({ e, i })).filter(({ e }) => showPurlins || e.group !== 'purlin').sort((p, q) => drawOrder(p.e.group) - drawOrder(q.e.group));
        const colX = supports.map((s) => X(s.x));
        const colY = supports.map((s) => Y(s.y));
        // The reaction boxes hang outside the columns; the dimensions start beyond them
        const out = showReactions
          ? { x: Math.max(0, 78 - (Math.min(...colX) - X(box.x0))), y: Math.max(0, 40 - (Y(box.y0) - Math.max(...colY))) }
          : { x: 0, y: 0 };
        return (
          <>
            {showDims && <Drawn svg={planGrid(roofModel, X, Y, ink, size, out)} />}
            {list.map(({ e }) => {
              const purlin = e.group === 'purlin';
              const width = purlin ? 1.15 : drawOrder(e.group) === 3 ? 3.2 : 2.1;
              return member(e.id, e.pass, P(e.n1), P(e.n2), force && !purlin ? ink.line : GROUP_COLOR[e.group], width, purlin ? 0.65 : 1);
            })}
            {diagram(list.filter(({ e }) => e.group !== 'purlin').map(({ e, i }) => ({ i, a: P(e.n1), b: P(e.n2), L: e.L })), 24)}
            {showLabels && list.filter(({ e }) => e.group !== 'purlin' && e.group !== 'king').map(({ e }) => name(e.id, P(e.n1), P(e.n2)))}
            {supports.map((s) => {
              const r = forces[s.id];
              const slides = s.type !== undefined && s.type !== 'pin';
              const [px, py] = [X(s.x), Y(s.y)];
              const bx = px + (s.x < cx ? -74 : 6);
              const by = py + (s.y < cy ? 7 : -37);
              return (
                <g key={s.id}>
                  <circle cx={px} cy={py} r={5.5} fill={slides ? '#ffffff' : '#ef4444'} stroke={slides ? '#ef4444' : '#ffffff'} strokeWidth={slides ? 2.4 : 1.6}>
                    <title>{tr(SUPPORT_TYPE_LABEL[s.type ?? 'pin'].th, SUPPORT_TYPE_LABEL[s.type ?? 'pin'].en)}</title>
                  </circle>
                  {showReactions && r && (
                    <g pointerEvents="none" textAnchor="middle" fill={red} fontSize={9.5} fontWeight={700}>
                      <rect x={bx} y={by} width={68} height={30} rx={4} fill={theme === 'dark' ? '#0f172a' : '#fef2f2'} stroke="#ef4444" strokeWidth={0.9} />
                      <text x={bx + 34} y={by + 12.5}>{s.label}: {Math.round(r.Rz)}</text>
                      <text x={bx + 34} y={by + 24.5}>H {Math.round(Math.hypot(r.Rx, r.Ry))}</text>
                    </g>
                  )}
                </g>
              );
            })}
          </>
        );
      }

      const box = bounds(nodes.map((n) => n.x), nodes.map((n) => n.z));
      const { X, Y } = fit(box, W, H, { l: 84, r: 50, t: bar + 60, b: 110 });
      const P = (n: number): [number, number] => [X(nodes[n].x), Y(nodes[n].z)];
      const list = roofSectionElems(roofModel, at).map((i) => ({ i, e: roofResult.elemResults[i] }));
      const cols = distinct(supports.map((c) => c.x));
      const base = Math.min(...supports.map((c) => c.z));
      const yd = Y(box.y0) + 34;
      const ids = new Set(list.map(({ i }) => i));
      return (
        <>
          {elems.map((e, i) => (ids.has(i) || e.group === 'purlin' || (e.group !== 'king' && e.group !== 'eave') ? null : (
            <line key={`b${e.id}`} x1={P(e.n1)[0]} y1={P(e.n1)[1]} x2={P(e.n2)[0]} y2={P(e.n2)[1]} stroke={ink.line} strokeOpacity={0.35} strokeWidth={1.6} />
          )))}
          {showDims && (
            <Drawn svg={dimChain('x', distinct([box.x0, ...cols, box.x1]), X, yd, ink, size) + dimChain('x', [box.x0, box.x1], X, yd + 24, ink, size) + dimChain('y', [base, box.y1], Y, X(box.x0) - 22, ink, size)} />
          )}
          {list.map(({ e }) => member(e.id, e.pass, P(e.n1), P(e.n2), force ? ink.line : GROUP_COLOR[e.group], 3.2))}
          {diagram(list.map(({ e, i }) => ({ i, a: P(e.n1), b: P(e.n2), L: e.L })), 46)}
          {showLabels && list.map(({ e }) => name(e.id, P(e.n1), P(e.n2)))}
        </>
      );
    }

    if (!isRoof && trussModel && trussResult) {
      const { nodes, inp } = trussModel;
      const box = bounds(nodes.map((n) => n.x), nodes.map((n) => n.z));
      const { X, Y } = fit(box, W, H, { l: 76, r: 40, t: bar + 50, b: 130 });
      const P = (n: number): [number, number] => [X(nodes[n].x), Y(nodes[n].z)];
      const r = trussResult.reactByCase[shown.id];
      const bars = trussResult.memberResults.map((m, i): FrameBar => ({ i, a: P(m.n1), b: P(m.n2), L: m.L }));
      const yd = Y(box.y0) + 66;
      return (
        <>
          {showDims && (
            <Drawn svg={dimChain('x', distinct([box.x0, ...chordPoints(trussModel, 'bot').map((i) => nodes[i].x), box.x1]), X, yd, ink, size - 1) + dimChain('x', [0, inp.span], X, yd + 24, ink, size) + dimChain('y', [box.y0, box.y1], Y, X(box.x0) - 26, ink, size)} />
          )}
          {force === 'N' && diagram(bars, 0, true)}
          {trussResult.memberResults.map((m) =>
            member(m.id, m.pass, P(m.n1), P(m.n2), force === 'N' && m.id !== selectedId ? 'transparent' : force ? ink.line : m.group === 'tc' || m.group === 'bc' ? '#2563eb' : '#059669', m.group === 'tc' || m.group === 'bc' ? 3.6 : 2.4))}
          {force !== 'N' && diagram(bars, 34)}
          {nodes.map((n) => <circle key={n.id} cx={X(n.x)} cy={Y(n.z)} r={2.8} fill={ink.text} pointerEvents="none" />)}
          {showLabels && force !== 'N' && trussResult.memberResults.map((m) => name(m.id, P(m.n1), P(m.n2)))}
          {([[trussModel.supLeftId, r.left, 'RL', false], [trussModel.supRightId, r.right, 'RR', inp.support === 'pin-roller']] as const).map(([id, v, label, rolls]) => {
            const [x, y] = P(id);
            return (
              <g key={label} pointerEvents="none">
                <polygon points={`${x},${y + 4} ${x - 10},${y + 20} ${x + 10},${y + 20}`} fill={rolls ? ink.paper : '#ef4444'} stroke="#ef4444" strokeWidth={1.6} />
                {rolls && <line x1={x - 11} y1={y + 24} x2={x + 11} y2={y + 24} stroke="#ef4444" strokeWidth={1.6} />}
                {showReactions && (
                  <text x={x} y={y + 40} textAnchor="middle" fill={red} fontSize={11.5} fontWeight={700}>
                    {label} = {Math.round(v.Rz).toLocaleString()} kgf{Math.abs(v.Rx) >= 0.5 ? `, H = ${Math.round(v.Rx).toLocaleString()}` : ''}
                  </text>
                )}
              </g>
            );
          })}
        </>
      );
    }
    return null;
  }, [result, shown, isRoof, roofModel, roofResult, trussModel, trussResult, at, W, H, bar, ink, red, theme, force, showPurlins, showLabels, showReactions, showDims, selectedId, judged, onSelectMember, dragged, tr]);

  if (!result || !shown) return null;
  const toggle = (on: boolean, flip: () => void, icon: ReactNode, text: string) => (
    <button type="button" className={`btn-sm ${on ? 'active' : ''}`} aria-pressed={on} onClick={flip}>{icon} {text}</button>
  );
  const forceName = { N: tr('แรงตามแกน', 'Axial force'), V: tr('แรงเฉือน', 'Shear'), M: tr('โมเมนต์', 'Moment') };

  return (
    <div className="viewport-stage" ref={stage} style={{ background: ink.paper }}>
      <div className="viewport-toolbar">
        {isRoof && frames.length > 0 && (
          <select
            aria-label={tr('มุมมอง', 'View')} value={at === null ? 'plan' : 'cut'} style={{ width: 'auto' }}
            onChange={(e) => setCut(e.target.value === 'plan' ? null : roofModel ? middleFrame(roofModel) : null)}
          >
            <option value="plan">{tr('ผังหลังคา', 'Plan')}</option>
            <option value="cut">{tr('รูปตัด', 'Section')}</option>
          </select>
        )}
        {secondary && (
          <select aria-label={tr('โครงถักที่แสดง', 'Truss shown')} value={sub ? Math.min(line!, secondary.lines.length - 1) : 'main'} style={{ width: 'auto', maxWidth: 170 }} onChange={(e) => setLine(e.target.value === 'main' ? null : Number(e.target.value))}>
            <option value="main">{tr('โครงถักหลัก', 'Main truss')}</option>
            {secondary.lines.map((l, i) => <option key={i} value={i}>{tr('โครงถักรอง', 'Secondary')} {secondaryName(i)} · x = {l.x.toFixed(2)} · D/C {l.result.maxDC.toFixed(2)}</option>)}
          </select>
        )}
        {at !== null && (
          <select aria-label={tr('ตำแหน่งโครง', 'Frame')} value={at} style={{ width: 'auto' }} onChange={(e) => setCut(Number(e.target.value))}>
            {frames.map((y) => <option key={y} value={y}>Y = {y.toFixed(2)} {tr('ม.', 'm')}</option>)}
          </select>
        )}
        {toggle(showDims, () => setShowDims((v) => !v), <IconDimension />, tr('ระยะ', 'Dimensions'))}
        {at === null && toggle(showReactions, () => setShowReactions((v) => !v), <IconReaction />, tr('แรงหัวเสา', 'Reactions'))}
        {isPlan && toggle(showPurlins, () => setShowPurlins((v) => !v), <IconPurlin />, tr('แป', 'Purlins'))}
        {toggle(showLabels, () => setShowLabels((v) => !v), <IconLabel />, tr('ชื่อชิ้นส่วน', 'Labels'))}
        <span className="toolbar-sep" />
        {(['N', 'V', 'M'] as const).map((k) => (
          <button key={k} type="button" className={`btn-sm ${force === k ? 'active' : ''}`} aria-pressed={force === k} title={forceName[k]} onClick={() => setForce((f) => (f === k ? null : k))}>{k}</button>
        ))}
        <select aria-label={tr('กรณีน้ำหนัก', 'Load case')} value={shown.id} style={{ width: 'auto', maxWidth: 190 }} onChange={(e) => setCaseId(e.target.value)}>
          {cases.map((c) => <option key={c.id} value={c.id}>{locale === 'th' && c.name !== c.id ? `${c.id}: ${c.name}` : c.id}</option>)}
        </select>
        <span className="toolbar-sep" />
        <button type="button" className="btn-sm btn-view" onClick={() => step(1 / 1.25)} title={tr('ซูมออก', 'Zoom out')} aria-label={tr('ซูมออก', 'Zoom out')}><IconZoomOut /></button>
        <button type="button" className="btn-sm btn-view" onClick={() => step(0)} title={tr('พอดีจอ', 'Fit')} aria-label={tr('พอดีจอ', 'Fit')}><IconFit /></button>
        <button type="button" className="btn-sm btn-view" onClick={() => step(1.25)} title={tr('ซูมเข้า', 'Zoom in')} aria-label={tr('ซูมเข้า', 'Zoom in')}><IconZoomIn /></button>
      </div>

      <svg ref={ref} viewBox={viewBox} preserveAspectRatio="xMidYMid meet" className="plan-svg">{drawing}</svg>

      <div className="viewport-hint">
        {force
          ? `${forceName[force]} (${force === 'M' ? 'kgf-m' : 'kgf'}) · ${shown.id} · ${force === 'M' ? tr('เขียนด้านที่รับแรงดึง', 'drawn on the tension side') : force === 'N' ? tr('บวกคือดึง ลบคืออัด', 'positive is tension') : tr('ค่าสูงสุดของแต่ละท่อน', 'largest value of each bar')}`
          : tr('สกรอลล์หรือถ่างนิ้ว: ซูม · ลาก: เลื่อน · คลิกชิ้นส่วน: ตรวจกำลัง · แถบแดง: ไม่ผ่าน', 'Scroll or pinch: zoom · Drag: move · Click a member: check · Red band: fails')}
      </div>
    </div>
  );
}
