import { useState } from 'react';
import type { RoofModel } from '../engine/fem3dSolver';
import { SUPPORT_TYPE_LABEL } from '../engine/roofSupports';
import { useIsMobile } from '../hooks/useIsMobile';
import { useI18n } from '../i18n/I18nContext';
import type {
  RoofAnalysisResult,
  RoofMemberGroup,
  TrussAnalysisResult,
  TrussModel,
} from '../types/steel';
import { IconFit, IconLabel, IconPurlin, IconReaction, IconZoomIn, IconZoomOut } from './icons';

const ROOF_CSS: Record<RoofMemberGroup, string> = {
  eave: '#2563eb',
  rafter: '#059669',
  king: '#d97706',
  ridge: '#7c3aed',
  hip: '#e11d48',
  valley: '#0891b2',
  purlin: '#94a3b8',
  strut: '#9333ea',
};

interface PlanCanvas2DProps {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  theme: 'light' | 'dark';
  selectedId: string | null;
  onSelectMember: (id: string | null) => void;
}

export default function PlanCanvas2D({
  mode,
  roofModel,
  roofResult,
  trussModel,
  trussResult,
  theme,
  selectedId,
  onSelectMember,
}: PlanCanvas2DProps) {
  const isMobile = useIsMobile();
  const { tr } = useI18n();
  const [showReactions, setShowReactions] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [showPurlins, setShowPurlins] = useState(true);
  const [zoom, setZoom] = useState(1.0);

  const bg = theme === 'dark' ? '#020617' : '#ffffff';
  const ink = theme === 'dark' ? '#e2e8f0' : '#0f172a';
  const mutedInk = theme === 'dark' ? '#94a3b8' : '#475569';
  const gridColor = theme === 'dark' ? '#1e293b' : '#e2e8f0';

  if (mode === 'roof' && roofModel && roofResult) {
    const { nodes, supports } = roofModel;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    const padX = Math.max(1.2, (maxX - minX) * 0.14);
    const padY = Math.max(1.2, (maxY - minY) * 0.14);
    const bMinX = minX - padX;
    const bMaxX = maxX + padX;
    const bMinY = minY - padY;
    const bMaxY = maxY + padY;
    const spanX = Math.max(1, bMaxX - bMinX);
    const spanY = Math.max(1, bMaxY - bMinY);

    const vbW = isMobile ? 640 : 960;
    const vbH = isMobile ? 760 : 620;
    const sc = Math.min((vbW - 56) / spanX, (vbH - 96) / spanY) * zoom;
    const ox = (vbW - spanX * sc) / 2 - bMinX * sc;
    const oy = (vbH - spanY * sc) / 2 - bMinY * sc;
    const sx = (x: number) => ox + x * sc;
    const sy = (y: number) => vbH - (oy + y * sc);

    // Distinct support grid coordinates for crisp architectural gridlines
    const gridXs = Array.from(new Set(supports.map((s) => Number(s.x.toFixed(2))))).sort((a, b) => a - b);
    const gridYs = Array.from(new Set(supports.map((s) => Number(s.y.toFixed(2))))).sort((a, b) => a - b);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    // Draw order: purlins first (underneath), then rafters, then eave/ridge/hip/valley on top
    const drawOrder = (g: RoofMemberGroup) =>
      g === 'purlin' ? 0 : g === 'king' || g === 'strut' ? 1 : g === 'rafter' ? 2 : 3;
    const orderedElems = [...roofResult.elemResults]
      .filter((e) => showPurlins || e.group !== 'purlin')
      .sort((a, b) => drawOrder(a.group) - drawOrder(b.group));

    return (
      <div className="viewport-stage" style={{ background: bg }}>
        <div className="viewport-toolbar">
          <button type="button" className={`btn-sm ${showReactions ? 'active' : ''}`} onClick={() => setShowReactions((v) => !v)}>
            <IconReaction /> {tr('แรงหัวเสา', 'Reactions')}
          </button>
          <button type="button" className={`btn-sm ${showPurlins ? 'active' : ''}`} onClick={() => setShowPurlins((v) => !v)}>
            <IconPurlin /> {tr('แป', 'Purlins')}
          </button>
          <button type="button" className={`btn-sm ${showLabels ? 'active' : ''}`} onClick={() => setShowLabels((v) => !v)}>
            <IconLabel /> {tr('ชื่อชิ้นส่วน', 'Labels')}
          </button>
          <span className="toolbar-sep" />
          <button type="button" className="btn-sm" onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))} title={tr('ซูมออก', 'Zoom out')} aria-label={tr('ซูมออก', 'Zoom out')}><IconZoomOut /></button>
          <button type="button" className="btn-sm btn-view" onClick={() => setZoom(1.0)} title={tr('พอดีจอ', 'Fit')} aria-label={tr('พอดีจอ', 'Fit')}><IconFit /></button>
          <button type="button" className="btn-sm btn-view" onClick={() => setZoom((z) => Math.min(2.4, z + 0.15))} title={tr('ซูมเข้า', 'Zoom in')} aria-label={tr('ซูมเข้า', 'Zoom in')}><IconZoomIn /></button>
        </div>

        <svg viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="xMidYMid meet" className="plan-svg">
          {/* Column Grid lines */}
          {gridXs.map((gx, i) => (
            <g key={`gx-${i}`}>
              <line x1={sx(gx)} y1={44} x2={sx(gx)} y2={vbH - 22} stroke={gridColor} strokeDasharray="4,4" />
              <text x={sx(gx)} y={36} textAnchor="middle" fill={mutedInk} fontSize={10.5} fontWeight={700}>
                {gx.toFixed(1)}m
              </text>
            </g>
          ))}
          {gridYs.map((gy, i) => (
            <g key={`gy-${i}`}>
              <line x1={38} y1={sy(gy)} x2={vbW - 18} y2={sy(gy)} stroke={gridColor} strokeDasharray="4,4" />
              <text x={6} y={sy(gy) + 4} fill={mutedInk} fontSize={10} fontWeight={600}>
                {gy.toFixed(1)}m
              </text>
            </g>
          ))}

          {/* Structural members */}
          {orderedElems.map((e) => {
            const a = nodes[e.n1];
            const b = nodes[e.n2];
            const isSel = e.id === selectedId;
            const isPurlin = e.group === 'purlin';
            const stroke = isSel ? '#eab308' : !e.pass ? '#e11d48' : ROOF_CSS[e.group];
            const mx = (sx(a.x) + sx(b.x)) / 2;
            const my = (sy(a.y) + sy(b.y)) / 2;
            return (
              <g key={e.id} style={{ cursor: 'pointer' }} onClick={() => onSelectMember(e.id)}>
                <line
                  x1={sx(a.x)}
                  y1={sy(a.y)}
                  x2={sx(b.x)}
                  y2={sy(b.y)}
                  stroke={stroke}
                  strokeWidth={isSel ? 5.5 : isPurlin ? 1.15 : e.group === 'eave' || e.group === 'ridge' || e.group === 'hip' || e.group === 'valley' ? 3.2 : 2.1}
                  strokeOpacity={isPurlin && !isSel ? 0.65 : 1}
                  strokeLinecap="round"
                />
                {showLabels && !isPurlin && e.group !== 'king' && (
                  <text x={mx} y={my - 4} textAnchor="middle" fill={ink} fontSize={8.5} fontWeight={600}>
                    {e.id}
                  </text>
                )}
              </g>
            );
          })}

          {/* Column Supports & Smart Non-overlapping Reactions */}
          {supports.map((s) => {
            const sls = roofResult.reactionsByCase['SLS']?.[s.id];
            const rSls = sls?.Rz ?? 0;
            const hSls = sls ? Math.hypot(sls.Rx, sls.Ry) : 0;
            const slides = s.type !== undefined && s.type !== 'pin';
            const dx = s.x < cx ? -1 : 1;
            const dy = s.y < cy ? 1 : -1;
            const px = sx(s.x);
            const py = sy(s.y);
            const boxW = 68;
            const boxH = 30;
            const bx = px + (dx < 0 ? -boxW - 6 : 6);
            const by = py + (dy > 0 ? 7 : -boxH - 7);
            return (
              <g key={s.id}>
                <circle cx={px} cy={py} r={5.5} fill={slides ? '#ffffff' : '#ef4444'} stroke={slides ? '#ef4444' : '#ffffff'} strokeWidth={slides ? 2.4 : 1.6}>
                  <title>{tr(SUPPORT_TYPE_LABEL[s.type ?? 'pin'].th, SUPPORT_TYPE_LABEL[s.type ?? 'pin'].en)}</title>
                </circle>
                {showReactions && (
                  <g>
                    <rect
                      x={bx}
                      y={by}
                      width={boxW}
                      height={boxH}
                      rx={4}
                      fill={theme === 'dark' ? '#0f172a' : '#fef2f2'}
                      stroke="#ef4444"
                      strokeWidth={0.9}
                    />
                    <text x={bx + boxW / 2} y={by + 12.5} textAnchor="middle" fill={theme === 'dark' ? '#fca5a5' : '#b91c1c'} fontSize={9.5} fontWeight={700}>
                      {s.label}: {Math.round(rSls)}
                    </text>
                    <text x={bx + boxW / 2} y={by + 24.5} textAnchor="middle" fill={theme === 'dark' ? '#fca5a5' : '#b91c1c'} fontSize={9} fontWeight={600}>
                      H {Math.round(hSls)}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  // Truss 2D Elevation View
  if (mode === 'truss' && trussModel && trussResult) {
    const { nodes, inp } = trussModel;
    const xs = nodes.map((n) => n.x);
    const zs = nodes.map((n) => n.z);
    const minX = Math.min(...xs) - 0.8;
    const maxX = Math.max(...xs) + 0.8;
    const minZ = Math.min(...zs) - 0.7;
    const maxZ = Math.max(...zs) + 0.9;
    const vbW = 920;
    const vbH = 520;
    const sc = Math.min((vbW - 76) / Math.max(1, maxX - minX), (vbH - 110) / Math.max(1, maxZ - minZ)) * zoom;
    const ox = (vbW - (maxX - minX) * sc) / 2 - minX * sc;
    const oy = (vbH - (maxZ - minZ) * sc) / 2 - minZ * sc;
    const sx = (x: number) => ox + x * sc;
    const sz = (z: number) => vbH - (oy + z * sc);
    const rSls = trussResult.reactByCase['SLS'];

    return (
      <div className="viewport-stage" style={{ background: bg }}>
        <div className="viewport-toolbar">
          <button type="button" className={`btn-sm ${showLabels ? 'active' : ''}`} onClick={() => setShowLabels((v) => !v)}>
            {tr('แรงในแกน P (kgf)', 'Axial P (kgf)')}
          </button>
          <span className="toolbar-sep" />
          <button type="button" className="btn-sm" onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))} title={tr('ซูมออก', 'Zoom out')} aria-label={tr('ซูมออก', 'Zoom out')}><IconZoomOut /></button>
          <button type="button" className="btn-sm btn-view" onClick={() => setZoom(1.0)} title={tr('พอดีจอ', 'Fit')} aria-label={tr('พอดีจอ', 'Fit')}><IconFit /></button>
          <button type="button" className="btn-sm btn-view" onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))} title={tr('ซูมเข้า', 'Zoom in')} aria-label={tr('ซูมเข้า', 'Zoom in')}><IconZoomIn /></button>
        </div>

        <svg viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="xMidYMid meet" className="plan-svg">
          {trussResult.memberResults.map((m) => {
            const a = nodes[m.n1];
            const b = nodes[m.n2];
            const isSel = m.id === selectedId;
            const stroke = isSel
              ? '#eab308'
              : !m.pass
              ? '#dc2626'
              : m.P < 0
              ? '#e11d48'
              : '#2563eb';
            const mx = (sx(a.x) + sx(b.x)) / 2;
            const mz = (sz(a.z) + sz(b.z)) / 2;
            return (
              <g key={m.id} style={{ cursor: 'pointer' }} onClick={() => onSelectMember(m.id)}>
                <line
                  x1={sx(a.x)}
                  y1={sz(a.z)}
                  x2={sx(b.x)}
                  y2={sz(b.z)}
                  stroke={stroke}
                  strokeWidth={isSel ? 5.5 : 3.4}
                  strokeLinecap="round"
                />
                {showLabels && (
                  <text x={mx} y={mz - 5} textAnchor="middle" fill={ink} fontSize={9.5} fontWeight={700}>
                    {m.id} ({m.P >= 0 ? '+' : ''}{Math.round(m.P)})
                  </text>
                )}
              </g>
            );
          })}

          {nodes.map((nd) => (
            <circle key={nd.id} cx={sx(nd.x)} cy={sz(nd.z)} r={3.6} fill={ink} />
          ))}

          {[
            { nd: nodes[trussModel.supLeftId], lbl: `RL = ${Math.round(rSls.left.Rz)} kg` },
            { nd: nodes[trussModel.supRightId], lbl: `RR = ${Math.round(rSls.right.Rz)} kg` },
          ].map((sp, i) => (
            <g key={i}>
              <polygon
                points={`${sx(sp.nd.x)},${sz(sp.nd.z) + 4} ${sx(sp.nd.x) - 10},${sz(sp.nd.z) + 20} ${sx(sp.nd.x) + 10},${sz(sp.nd.z) + 20}`}
                fill="#ef4444"
              />
              <text x={sx(sp.nd.x)} y={sz(sp.nd.z) + 37} textAnchor="middle" fill={theme === 'dark' ? '#fca5a5' : '#b91c1c'} fontSize={11.5} fontWeight={800}>
                {sp.lbl}
              </text>
            </g>
          ))}

          <text x={vbW / 2} y={vbH - 14} textAnchor="middle" fill={mutedInk} fontSize={11} fontWeight={600}>
            {tr(
              `แดง = แรงอัด · น้ำเงิน = แรงดึง · Span ${inp.span} ม. · Rise ${inp.rise} ม.`,
              `Red = Compression · Blue = Tension · Span ${inp.span}m · Rise ${inp.rise}m`
            )}
          </text>
        </svg>
      </div>
    );
  }

  return null;
}
