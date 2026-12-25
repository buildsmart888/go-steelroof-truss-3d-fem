import { useState } from 'react';
import type { RoofModel } from '../engine/fem3dSolver';
import type {
  RoofAnalysisResult,
  RoofMemberGroup,
  TrussAnalysisResult,
  TrussModel,
} from '../types/steel';

const ROOF_CSS: Record<RoofMemberGroup, string> = {
  eave: '#2563eb',
  rafter: '#059669',
  king: '#d97706',
  ridge: '#7c3aed',
  hip: '#e11d48',
  valley: '#0891b2',
  purlin: '#64748b',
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
  const [showReactions, setShowReactions] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [zoom, setZoom] = useState(1.0);

  const bg = theme === 'dark' ? '#020617' : '#ffffff';
  const ink = theme === 'dark' ? '#e2e8f0' : '#0f172a';
  const gridColor = theme === 'dark' ? '#1e293b' : '#e2e8f0';

  if (mode === 'roof' && roofModel && roofResult) {
    const { nodes, supports, inp } = roofModel;
    const pad = 2.2;
    const minX = -inp.oh - pad;
    const maxX = inp.W + inp.oh + pad;
    const minY = -pad;
    const maxY = inp.L + pad;
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const vbW = 900;
    const vbH = 580;
    const sc = Math.min((vbW - 80) / spanX, (vbH - 80) / spanY) * zoom;
    const ox = (vbW - spanX * sc) / 2 - minX * sc;
    const oy = (vbH - spanY * sc) / 2 - minY * sc;
    const sx = (x: number) => ox + x * sc;
    const sy = (y: number) => vbH - (oy + y * sc);

    return (
      <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 480, background: bg }}>
        <div className="viewport-toolbar">
          <button className={`btn-sm ${showReactions ? 'active' : ''}`} onClick={() => setShowReactions((v) => !v)}>
            แรงปฏิกิริยาหัวเสา (SLS)
          </button>
          <button className={`btn-sm ${showLabels ? 'active' : ''}`} onClick={() => setShowLabels((v) => !v)}>
            ป้ายชื่อชิ้นส่วน
          </button>
          <span className="toolbar-sep" />
          <button className="btn-sm" onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}>−</button>
          <button className="btn-sm" onClick={() => setZoom(1.0)}>Fit</button>
          <button className="btn-sm" onClick={() => setZoom((z) => Math.min(2.4, z + 0.15))}>+</button>
        </div>

        <svg viewBox={`0 0 ${vbW} ${vbH}`} style={{ width: '100%', height: '100%', minHeight: 480 }}>
          {/* Grid lines */}
          {[0, inp.W / 2, inp.W].map((gx, i) => (
            <g key={`gx-${i}`}>
              <line x1={sx(gx)} y1={24} x2={sx(gx)} y2={vbH - 24} stroke={gridColor} strokeDasharray="4,4" />
              <text x={sx(gx)} y={18} textAnchor="middle" fill={ink} fontSize={11} fontWeight={700}>
                X={gx.toFixed(1)}m
              </text>
            </g>
          ))}
          {[0, inp.L / 2, inp.L].map((gy, i) => (
            <g key={`gy-${i}`}>
              <line x1={24} y1={sy(gy)} x2={vbW - 24} y2={sy(gy)} stroke={gridColor} strokeDasharray="4,4" />
              <text x={14} y={sy(gy) + 4} fill={ink} fontSize={10} fontWeight={600}>
                {gy.toFixed(1)}m
              </text>
            </g>
          ))}

          {/* Structural members */}
          {roofResult.elemResults.map((e) => {
            const a = nodes[e.n1];
            const b = nodes[e.n2];
            const isSel = e.id === selectedId;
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
                  strokeWidth={isSel ? 5 : e.group === 'eave' || e.group === 'ridge' ? 3.2 : 2.1}
                  strokeLinecap="round"
                />
                {showLabels && e.group !== 'king' && (
                  <text x={mx} y={my - 4} textAnchor="middle" fill={ink} fontSize={8.5} fontWeight={600}>
                    {e.id}
                  </text>
                )}
              </g>
            );
          })}

          {/* Column Supports & Reactions */}
          {supports.map((s) => {
            const rSls = roofResult.reactionsByCase['SLS']?.[s.id]?.Rz ?? 0;
            return (
              <g key={s.id}>
                <circle cx={sx(s.x)} cy={sy(s.y)} r={6.5} fill="#ef4444" stroke="#ffffff" strokeWidth={1.8} />
                {showReactions && (
                  <g>
                    <rect
                      x={sx(s.x) - 34}
                      y={sy(s.y) + 9}
                      width={68}
                      height={17}
                      rx={3}
                      fill={theme === 'dark' ? '#0f172a' : '#fef2f2'}
                      stroke="#ef4444"
                      strokeWidth={0.8}
                    />
                    <text x={sx(s.x)} y={sy(s.y) + 21} textAnchor="middle" fill="#dc2626" fontSize={9.5} fontWeight={700}>
                      {s.label}: {Math.round(rSls)} kg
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
    const minX = Math.min(...xs) - 1.0;
    const maxX = Math.max(...xs) + 1.0;
    const minZ = Math.min(...zs) - 0.8;
    const maxZ = Math.max(...zs) + 1.0;
    const vbW = 900;
    const vbH = 480;
    const sc = Math.min((vbW - 100) / (maxX - minX), (vbH - 110) / (maxZ - minZ)) * zoom;
    const ox = (vbW - (maxX - minX) * sc) / 2 - minX * sc;
    const oy = (vbH - (maxZ - minZ) * sc) / 2 - minZ * sc;
    const sx = (x: number) => ox + x * sc;
    const sz = (z: number) => vbH - (oy + z * sc);
    const rSls = trussResult.reactByCase['SLS'];

    return (
      <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 480, background: bg }}>
        <div className="viewport-toolbar">
          <button className={`btn-sm ${showLabels ? 'active' : ''}`} onClick={() => setShowLabels((v) => !v)}>
            แสดงแรงในแกน P (kgf)
          </button>
          <span className="toolbar-sep" />
          <button className="btn-sm" onClick={() => setZoom((z) => Math.max(0.6, z - 0.15))}>−</button>
          <button className="btn-sm" onClick={() => setZoom(1.0)}>Fit</button>
          <button className="btn-sm" onClick={() => setZoom((z) => Math.min(2.2, z + 0.15))}>+</button>
        </div>

        <svg viewBox={`0 0 ${vbW} ${vbH}`} style={{ width: '100%', height: '100%', minHeight: 480 }}>
          {trussResult.memberResults.map((m) => {
            const a = nodes[m.n1];
            const b = nodes[m.n2];
            const isSel = m.id === selectedId;
            const stroke = isSel
              ? '#eab308'
              : !m.pass
              ? '#dc2626'
              : m.P < 0
              ? '#e11d48' // compression
              : '#2563eb'; // tension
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
                  strokeWidth={isSel ? 5.5 : 3.2}
                  strokeLinecap="round"
                />
                {showLabels && (
                  <text x={mx} y={mz - 5} textAnchor="middle" fill={ink} fontSize={9.5} fontWeight={700}>
                    {m.id} ({m.P >= 0 ? '+' : ''}
                    {Math.round(m.P)})
                  </text>
                )}
              </g>
            );
          })}

          {nodes.map((nd) => (
            <circle key={nd.id} cx={sx(nd.x)} cy={sz(nd.z)} r={3.5} fill={ink} />
          ))}

          {/* Left & Right supports */}
          {[
            { nd: nodes[trussModel.supLeftId], lbl: `RL = ${Math.round(rSls.left.Rz)} kg` },
            { nd: nodes[trussModel.supRightId], lbl: `RR = ${Math.round(rSls.right.Rz)} kg` },
          ].map((sp, i) => (
            <g key={i}>
              <polygon
                points={`${sx(sp.nd.x)},${sz(sp.nd.z) + 4} ${sx(sp.nd.x) - 10},${sz(sp.nd.z) + 20} ${sx(sp.nd.x) + 10},${sz(sp.nd.z) + 20}`}
                fill="#ef4444"
              />
              <text x={sx(sp.nd.x)} y={sz(sp.nd.z) + 36} textAnchor="middle" fill="#dc2626" fontSize={11} fontWeight={800}>
                {sp.lbl}
              </text>
            </g>
          ))}

          <text x={vbW / 2} y={vbH - 14} textAnchor="middle" fill={ink} fontSize={11} fontWeight={600}>
            สีแดง = แรงอัด (Compression) · สีน้ำเงิน = แรงดึง (Tension) · Span = {inp.span} ม. · Rise = {inp.rise} ม.
          </text>
        </svg>
      </div>
    );
  }

  return null;
}
