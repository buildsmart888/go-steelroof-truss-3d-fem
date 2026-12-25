import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Home,
  LayoutGrid,
  Moon,
  Sun,
  Table,
  Triangle,
} from 'lucide-react';
import PlanCanvas2D from './components/PlanCanvas2D';
import ReportA4 from './components/ReportA4';
import Viewport3D from './components/Viewport3D';
import { buildBoqCSV, computeRoofBOQ, computeTrussBOQ } from './engine/boqEngine';
import { buildRoofDXF, buildTrussDXF } from './engine/dxfExporter';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from './engine/fem3dSolver';
import { DEFAULT_ROOF_SECS, DEFAULT_TRUSS_SECS, SECTIONS } from './engine/sections';
import { buildTrussModel, exportTrussReactionsV1, solve2DTruss } from './engine/truss2dSolver';
import type { RoofInputs, TrussInputs } from './types/steel';

const INITIAL_ROOF: RoofInputs = {
  projectName: 'Hip Roof 8x12m',
  roofType: 'hip',
  W: 8.0,
  L: 12.0,
  slopeDeg: 25,
  oh: 0.8,
  rafSp: 1.2,
  colSp: 4.0,
  enablePurlin: true,
  purSp: 1.0,
  diagStrut: false,
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 30,
  wl: 50,
  sections: { ...DEFAULT_ROOF_SECS },
};

const INITIAL_TRUSS: TrussInputs = {
  projectName: 'Pratt Truss 12m',
  type: 'pratt',
  modelMode: 'frame',
  support: 'pin-roller',
  span: 12.0,
  rise: 2.0,
  edgeH: 0.5,
  curveTop: 0,
  curveBot: 0,
  panels: 8,
  oh: 0.6,
  spacing: 4.0,
  nBays: 4,
  method: 'LRFD',
  loadCode: 'thai2566',
  steelGrade: 'SS400',
  dlRoof: 10,
  dlCeil: 15,
  ll: 30,
  wl: 50,
  ptTop: 0,
  ptBot: 0,
  sections: { ...DEFAULT_TRUSS_SECS },
};

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ActiveTab = '3d' | '2d' | 'report' | 'boq';

export default function App() {
  const [module, setModule] = useState<'roof' | 'truss'>('roof');
  const [activeTab, setActiveTab] = useState<ActiveTab>('3d');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [roofInp, setRoofInp] = useState<RoofInputs>(INITIAL_ROOF);
  const [trussInp, setTrussInp] = useState<TrussInputs>(INITIAL_TRUSS);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const roofRun = useMemo(() => {
    const model = buildRoofModel(roofInp);
    const result = solve3DFEM(model);
    const exchange = exportRoofReactionsV1(model, result);
    const boq = computeRoofBOQ(result);
    return { model, result, exchange, boq };
  }, [roofInp]);

  const trussRun = useMemo(() => {
    const model = buildTrussModel(trussInp);
    const result = solve2DTruss(model);
    const exchange = exportTrussReactionsV1(model, result);
    const boq = computeTrussBOQ(model, result);
    return { model, result, exchange, boq };
  }, [trussInp]);

  const activeStability = module === 'roof' ? roofRun.result.stability : trussRun.result.stability;
  const activeExchange = module === 'roof' ? roofRun.exchange : trussRun.exchange;
  const activeBoq = module === 'roof' ? roofRun.boq : trussRun.boq;

  const selectedRoofElem = useMemo(
    () => (module === 'roof' && selectedId ? roofRun.result.elemResults.find((e) => e.id === selectedId) : null),
    [module, selectedId, roofRun]
  );
  const selectedTrussMem = useMemo(
    () => (module === 'truss' && selectedId ? trussRun.result.memberResults.find((m) => m.id === selectedId) : null),
    [module, selectedId, trussRun]
  );

  const handleExportReactions = () => {
    const name = module === 'roof' ? 'roof-reactions.v1.json' : 'truss-reactions.v1.json';
    downloadFile(name, JSON.stringify(activeExchange, null, 2), 'application/json;charset=utf-8');
  };

  const handleExportDXF = (is3D: boolean) => {
    if (module === 'roof') {
      const dxf = buildRoofDXF(roofRun.model, roofRun.result, is3D);
      downloadFile(is3D ? 'GO_SteelRoof_3D.dxf' : 'GO_SteelRoof_2D.dxf', dxf, 'application/dxf');
    } else {
      const dxf = buildTrussDXF(trussRun.model, trussRun.result, is3D);
      downloadFile(is3D ? 'GO_SteelTruss_3D.dxf' : 'GO_SteelTruss_2D.dxf', dxf, 'application/dxf');
    }
  };

  const handleExportCSV = () => {
    const csv = buildBoqCSV(activeBoq);
    downloadFile(
      module === 'roof' ? 'GO_SteelRoof_BOQ.csv' : 'GO_SteelTruss_BOQ.csv',
      csv,
      'text/csv;charset=utf-8'
    );
  };

  return (
    <div className="app-shell">
      <header className="topbar no-print">
        <div className="brand">
          <div className="brand-badge">GO</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 13.5 }}>GO SteelRoof &amp; SteelTruss 3D FEM</div>
            <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>
              AISC 360-22 (LTB/FLB) · กฎกระทรวง 2566 · RC-FloorFEM Exchange v1
            </div>
          </div>
          <div className="mod-switch" style={{ marginLeft: 8 }}>
            <button
              className={`btn ${module === 'roof' ? 'btn-primary' : ''}`}
              onClick={() => {
                setModule('roof');
                setSelectedId(null);
              }}
            >
              <Home size={13} /> โครงหลังคา
            </button>
            <button
              className={`btn ${module === 'truss' ? 'btn-primary' : ''}`}
              onClick={() => {
                setModule('truss');
                setSelectedId(null);
              }}
            >
              <Triangle size={13} /> โครงถัก Truss
            </button>
          </div>
        </div>

        <nav className="tab-nav">
          <button className={`cad-tab ${activeTab === '3d' ? 'active' : ''}`} onClick={() => setActiveTab('3d')}>
            <Box size={14} /> 1. 3D FEM
          </button>
          <button className={`cad-tab ${activeTab === '2d' ? 'active' : ''}`} onClick={() => setActiveTab('2d')}>
            <LayoutGrid size={14} /> 2. แปลน 2D &amp; แรงปฏิกิริยา
          </button>
          <button className={`cad-tab ${activeTab === 'report' ? 'active' : ''}`} onClick={() => setActiveTab('report')}>
            <FileText size={14} /> 3. รายการคำนวณ (A4)
          </button>
          <button className={`cad-tab ${activeTab === 'boq' ? 'active' : ''}`} onClick={() => setActiveTab('boq')}>
            <Table size={14} /> 4. BOQ &amp; DXF
          </button>
        </nav>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button className="btn btn-primary" onClick={handleExportReactions}>
            <Download size={13} /> Export JSON → RC-FloorFEM
          </button>
          <button
            className="btn"
            title="สลับธีมสว่าง/มืด"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          >
            {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        </div>
      </header>

      <div className="workspace">
        {/* LEFT SIDEBAR: PARAMETERS */}
        <aside className="card no-print" style={{ overflowY: 'auto' }}>
          {module === 'roof' ? (
            <>
              <h3 style={{ margin: '0 0 10px 0', fontSize: 12.5 }}>พารามิเตอร์โครงหลังคา 3D</h3>
              <div className="field-grid">
                <div>
                  <label>รูปทรงหลังคา</label>
                  <select
                    value={roofInp.roofType}
                    onChange={(e) => setRoofInp({ ...roofInp, roofType: e.target.value as RoofInputs['roofType'] })}
                  >
                    <option value="hip">ปั้นหยา (Hip)</option>
                    <option value="gable">จั่ว (Gable)</option>
                    <option value="leanto">เพิงหมาแหงน (Lean-to)</option>
                  </select>
                </div>
                <div>
                  <label>มาตรฐาน</label>
                  <select
                    value={roofInp.method}
                    onChange={(e) => setRoofInp({ ...roofInp, method: e.target.value as RoofInputs['method'] })}
                  >
                    <option value="LRFD">LRFD</option>
                    <option value="ASD">ASD</option>
                  </select>
                </div>
                <div>
                  <label>กว้าง W (ม.)</label>
                  <input type="number" step="0.5" value={roofInp.W} onChange={(e) => setRoofInp({ ...roofInp, W: Math.max(3, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>ยาว L (ม.)</label>
                  <input type="number" step="0.5" value={roofInp.L} onChange={(e) => setRoofInp({ ...roofInp, L: Math.max(4, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>ความชัน (°)</label>
                  <input type="number" value={roofInp.slopeDeg} onChange={(e) => setRoofInp({ ...roofInp, slopeDeg: Math.max(5, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>ชายคา OH (ม.)</label>
                  <input type="number" step="0.1" value={roofInp.oh} onChange={(e) => setRoofInp({ ...roofInp, oh: Math.max(0, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>แอดจันทัน (ม.)</label>
                  <input type="number" step="0.1" value={roofInp.rafSp} onChange={(e) => setRoofInp({ ...roofInp, rafSp: Math.max(0.6, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>แอดเสา (ม.)</label>
                  <input type="number" step="0.5" value={roofInp.colSp} onChange={(e) => setRoofInp({ ...roofInp, colSp: Math.max(2, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>วัสดุมุง DL (kg/m²)</label>
                  <input type="number" value={roofInp.dlRoof} onChange={(e) => setRoofInp({ ...roofInp, dlRoof: Math.max(0, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>แรงลม WL (kg/m²)</label>
                  <input type="number" value={roofInp.wl} onChange={(e) => setRoofInp({ ...roofInp, wl: Math.max(0, Number(e.target.value)) })} />
                </div>
              </div>

              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(
                  [
                    ['eave', 'อะเส (Eave)'],
                    ['rafter', 'จันทัน (Rafter)'],
                    ['ridge', 'อกไก่ (Ridge)'],
                    ['king', 'เสาดั้ง (King Post)'],
                    ['hip', 'ตะเฆ้สัน (Hip)'],
                  ] as const
                ).map(([grp, lbl]) => (
                  <div key={grp}>
                    <label>{lbl}</label>
                    <select
                      value={roofInp.sections[grp]}
                      onChange={(e) =>
                        setRoofInp({ ...roofInp, sections: { ...roofInp.sections, [grp]: e.target.value } })
                      }
                    >
                      {SECTIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <h3 style={{ margin: '0 0 10px 0', fontSize: 12.5 }}>พารามิเตอร์โครงถัก Truss</h3>
              <div className="field-grid">
                <div>
                  <label>รูปแบบโครงถัก</label>
                  <select
                    value={trussInp.type}
                    onChange={(e) => setTrussInp({ ...trussInp, type: e.target.value as TrussInputs['type'] })}
                  >
                    <option value="pratt">Pratt</option>
                    <option value="howe">Howe</option>
                    <option value="warren">Warren</option>
                    <option value="fink">Fink</option>
                    <option value="flat-pratt">Flat Pratt</option>
                    <option value="mono">Mono-slope</option>
                    <option value="arch">Arch</option>
                    <option value="scissors">Scissors</option>
                  </select>
                </div>
                <div>
                  <label>โหมดวิเคราะห์</label>
                  <select
                    value={trussInp.modelMode}
                    onChange={(e) => setTrussInp({ ...trussInp, modelMode: e.target.value as TrussInputs['modelMode'] })}
                  >
                    <option value="frame">Frame (มี FEM คอร์ด)</option>
                    <option value="truss">Pin-Jointed Truss</option>
                  </select>
                </div>
                <div>
                  <label>Span (ม.)</label>
                  <input type="number" step="1" value={trussInp.span} onChange={(e) => setTrussInp({ ...trussInp, span: Math.max(4, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>Rise (ม.)</label>
                  <input type="number" step="0.2" value={trussInp.rise} onChange={(e) => setTrussInp({ ...trussInp, rise: Math.max(0.5, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>ระยะห่าง (ม.)</label>
                  <input type="number" step="0.5" value={trussInp.spacing} onChange={(e) => setTrussInp({ ...trussInp, spacing: Math.max(1, Number(e.target.value)) })} />
                </div>
                <div>
                  <label>จำนวนโครงถัก</label>
                  <input type="number" value={trussInp.nBays} onChange={(e) => setTrussInp({ ...trussInp, nBays: Math.max(1, Number(e.target.value)) })} />
                </div>
              </div>
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(
                  [
                    ['tc', 'คอร์ดบน (Top Chord)'],
                    ['bc', 'คอร์ดล่าง (Bottom Chord)'],
                    ['vt', 'แนวดิ่ง (Vertical)'],
                    ['dg', 'แนวทแยง (Diagonal)'],
                  ] as const
                ).map(([grp, lbl]) => (
                  <div key={grp}>
                    <label>{lbl}</label>
                    <select
                      value={trussInp.sections[grp]}
                      onChange={(e) =>
                        setTrussInp({ ...trussInp, sections: { ...trussInp.sections, [grp]: e.target.value } })
                      }
                    >
                      {SECTIONS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>

        {/* CENTER WORKSPACE */}
        <main className="card" style={{ padding: activeTab === '3d' || activeTab === '2d' ? 0 : 14 }}>
          {!activeStability.isStable && (
            <div className="warn-box" style={{ margin: 10 }}>
              <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {activeStability.warnings.join(' | ')}
            </div>
          )}

          {activeTab === '3d' && (
            <Viewport3D
              mode={module}
              roofModel={roofRun.model}
              roofResult={roofRun.result}
              trussModel={trussRun.model}
              trussResult={trussRun.result}
              theme={theme}
              selectedId={selectedId}
              onSelectMember={setSelectedId}
            />
          )}

          {activeTab === '2d' && (
            <PlanCanvas2D
              mode={module}
              roofModel={roofRun.model}
              roofResult={roofRun.result}
              trussModel={trussRun.model}
              trussResult={trussRun.result}
              theme={theme}
              selectedId={selectedId}
              onSelectMember={setSelectedId}
            />
          )}

          {activeTab === 'report' && (
            <ReportA4
              mode={module}
              roofModel={roofRun.model}
              roofResult={roofRun.result}
              trussModel={trussRun.model}
              trussResult={trussRun.result}
              exchange={activeExchange}
            />
          )}

          {activeTab === 'boq' && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>ตารางปริมาณเหล็กรูปพรรณ (BOQ — เผื่อตัด 7%) &amp; AutoCAD DXF</h3>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn" onClick={handleExportCSV}>
                    <FileSpreadsheet size={13} /> Export BOQ (.CSV)
                  </button>
                  <button className="btn" onClick={() => handleExportDXF(false)}>
                    <Download size={13} /> Export 2D (.DXF)
                  </button>
                  <button className="btn btn-primary" onClick={() => handleExportDXF(true)}>
                    <Download size={13} /> Export 3D (.DXF)
                  </button>
                </div>
              </div>

              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label">ความยาวสุทธิ</div>
                  <div className="kpi-val">{activeBoq.totalNetLengthM.toFixed(1)} ม.</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">จำนวนเหล็ก (เส้น 6 ม.)</div>
                  <div className="kpi-val">{activeBoq.totalBars6m} เส้น</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">น้ำหนักรวม (เผื่อ 7%)</div>
                  <div className="kpi-val">{activeBoq.totalWeightKg.toFixed(0)} kg</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">งบค่าเหล็กประมาณการ</div>
                  <div className="kpi-val">฿{Math.round(activeBoq.totalCostThb).toLocaleString()}</div>
                </div>
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>หน้าตัดเหล็ก</th>
                      <th>กลุ่มใช้งาน</th>
                      <th className="num">ความยาวสุทธิ (ม.)</th>
                      <th className="num">เผื่อตัด 7% (ม.)</th>
                      <th className="num">จำนวนเส้น (6 ม.)</th>
                      <th className="num">น้ำหนัก (kg)</th>
                      <th className="num">ราคาประมาณ (บาท)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeBoq.rows.map((r) => (
                      <tr key={r.sec.id}>
                        <td><strong>{r.sec.name}</strong></td>
                        <td>{r.groups.join(', ')}</td>
                        <td className="num">{r.netLengthM.toFixed(2)}</td>
                        <td className="num">{r.withWasteM.toFixed(2)}</td>
                        <td className="num">{r.bars6m}</td>
                        <td className="num">{r.weightKg.toFixed(1)}</td>
                        <td className="num">{Math.round(r.estCostThb).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </main>

        {/* RIGHT SIDEBAR: LIVE INSPECTOR & KPI */}
        <aside className="card no-print" style={{ overflowY: 'auto' }}>
          <h3 style={{ margin: '0 0 10px 0', fontSize: 12.5 }}>สรุปผล &amp; ตรวจสอบชิ้นส่วน</h3>
          <div className="kpi-row" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="kpi">
              <div className="kpi-label">เสถียรภาพ</div>
              <div className="kpi-val" style={{ fontSize: 13, color: activeStability.isStable ? '#047857' : '#be123c' }}>
                {activeStability.isStable ? (
                  <span><CheckCircle2 size={13} style={{ verticalAlign: 'middle' }} /> Stable</span>
                ) : (
                  'Unstable'
                )}
              </div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Max D/C</div>
              <div className="kpi-val" style={{ fontSize: 15 }}>
                {(module === 'roof' ? roofRun.result.maxDC : trussRun.result.maxDC).toFixed(2)}
              </div>
            </div>
            <div className="kpi">
              <div className="kpi-label">น้ำหนักเหล็ก</div>
              <div className="kpi-val" style={{ fontSize: 14 }}>
                {activeExchange.totals.totalSteelWeightKg.toFixed(0)} kg
              </div>
            </div>
            <div className="kpi">
              <div className="kpi-label">แรงลงหัวเสา SLS</div>
              <div className="kpi-val" style={{ fontSize: 14 }}>
                {activeExchange.totals.totalServiceDownKgf.toFixed(0)} kg
              </div>
            </div>
          </div>

          {selectedRoofElem ? (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong>ชิ้นส่วน {selectedRoofElem.id} ({selectedRoofElem.group})</strong>
                <span className={selectedRoofElem.pass && selectedRoofElem.chk.deflPass ? 'badge-pass' : 'badge-fail'}>
                  D/C {selectedRoofElem.dc.toFixed(2)}
                </span>
              </div>
              <div style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div>หน้าตัด: <strong>{selectedRoofElem.secId}</strong></div>
                <div>Compactness: <strong>{selectedRoofElem.chk.compact}</strong> (LTB = {selectedRoofElem.chk.MnLTBReduction.toFixed(2)})</div>
                <div>Pu = <strong>{selectedRoofElem.forces.Pu.toFixed(0)} kgf</strong> · Mux = <strong>{selectedRoofElem.forces.Mux.toFixed(1)} kg-m</strong></div>
                <div>การแอ่นตัว: <strong>{selectedRoofElem.chk.deflCm.toFixed(2)} / {selectedRoofElem.chk.deflAllowCm.toFixed(2)} ซม.</strong></div>
                <div style={{ color: 'var(--muted)', marginTop: 4 }}>{selectedRoofElem.chk.reason}</div>
              </div>
            </div>
          ) : selectedTrussMem ? (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong>ชิ้นส่วน {selectedTrussMem.id} ({selectedTrussMem.group})</strong>
                <span className={selectedTrussMem.pass ? 'badge-pass' : 'badge-fail'}>
                  D/C {selectedTrussMem.dc.toFixed(2)}
                </span>
              </div>
              <div style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div>หน้าตัด: <strong>{selectedTrussMem.secId}</strong></div>
                <div>แรงในแกน P = <strong>{selectedTrussMem.P.toFixed(0)} kgf</strong></div>
                <div>โมเมนต์ดัด M = <strong>{selectedTrussMem.M.toFixed(1)} kg-m</strong></div>
                <div>ความชะลูด KL/r = <strong>{selectedTrussMem.chk.KLr.toFixed(0)}</strong></div>
                <div style={{ color: 'var(--muted)', marginTop: 4 }}>{selectedTrussMem.chk.reason}</div>
              </div>
            </div>
          ) : (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10, color: 'var(--muted)', fontSize: 11.5 }}>
              คลิกที่ชิ้นส่วนเหล็กในมุมมอง 3D หรือ 2D เพื่อตรวจสอบค่า AISC 360-22 (LTB, Compactness, Deflection) รายชิ้นส่วน
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
