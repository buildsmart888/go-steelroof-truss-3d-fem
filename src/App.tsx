import { useMemo, useState } from 'react';
import { Download, Home, Triangle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { buildRoofModel, exportRoofReactionsV1, solve3DFEM } from './engine/fem3dSolver';
import { buildTrussModel, exportTrussReactionsV1, solve2DTruss } from './engine/truss2dSolver';
import { DEFAULT_ROOF_SECS, DEFAULT_TRUSS_SECS, SECTIONS } from './engine/sections';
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

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [module, setModule] = useState<'roof' | 'truss'>('roof');
  const [roofInp, setRoofInp] = useState<RoofInputs>(INITIAL_ROOF);
  const [trussInp, setTrussInp] = useState<TrussInputs>(INITIAL_TRUSS);

  const roofRun = useMemo(() => {
    const model = buildRoofModel(roofInp);
    const result = solve3DFEM(model);
    const exchange = exportRoofReactionsV1(model, result);
    return { model, result, exchange };
  }, [roofInp]);

  const trussRun = useMemo(() => {
    const model = buildTrussModel(trussInp);
    const result = solve2DTruss(model);
    const exchange = exportTrussReactionsV1(model, result);
    return { model, result, exchange };
  }, [trussInp]);

  const activeStability = module === 'roof' ? roofRun.result.stability : trussRun.result.stability;

  const handleExportReactions = () => {
    if (module === 'roof') {
      downloadJson('roof-reactions.v1.json', roofRun.exchange);
    } else {
      downloadJson('truss-reactions.v1.json', trussRun.exchange);
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">GO</div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 14 }}>GO SteelRoof &amp; SteelTruss 3D FEM</div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>
              AISC 360-22 (LTB/FLB) · กฎกระทรวง 2566 · RC-FloorFEM Exchange v1
            </div>
          </div>
        </div>

        <div className="mod-switch">
          <button
            className={`btn ${module === 'roof' ? 'btn-primary' : ''}`}
            onClick={() => setModule('roof')}
          >
            <Home size={14} /> โครงหลังคา 3D FEM
          </button>
          <button
            className={`btn ${module === 'truss' ? 'btn-primary' : ''}`}
            onClick={() => setModule('truss')}
          >
            <Triangle size={14} /> โครงถัก Truss
          </button>
        </div>

        <button className="btn btn-primary" onClick={handleExportReactions}>
          <Download size={14} /> Export roof-reactions.v1.json (ส่งเข้า RC-FloorFEM)
        </button>
      </header>

      <div className="workspace">
        <aside className="card">
          {module === 'roof' ? (
            <>
              <h3 style={{ margin: '0 0 10px 0', fontSize: 13 }}>พารามิเตอร์โครงหลังคา 3D</h3>
              <div className="field-grid">
                <div>
                  <label>รูปทรงหลังคา</label>
                  <select
                    value={roofInp.roofType}
                    onChange={(e) =>
                      setRoofInp({ ...roofInp, roofType: e.target.value as RoofInputs['roofType'] })
                    }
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
                    onChange={(e) =>
                      setRoofInp({ ...roofInp, method: e.target.value as RoofInputs['method'] })
                    }
                  >
                    <option value="LRFD">LRFD</option>
                    <option value="ASD">ASD</option>
                  </select>
                </div>
                <div>
                  <label>กว้าง W (ม.)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={roofInp.W}
                    onChange={(e) => setRoofInp({ ...roofInp, W: Math.max(3, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>ยาว L (ม.)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={roofInp.L}
                    onChange={(e) => setRoofInp({ ...roofInp, L: Math.max(4, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>ความชัน (°)</label>
                  <input
                    type="number"
                    value={roofInp.slopeDeg}
                    onChange={(e) => setRoofInp({ ...roofInp, slopeDeg: Math.max(5, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>แรงลม WL (kg/m²)</label>
                  <input
                    type="number"
                    value={roofInp.wl}
                    onChange={(e) => setRoofInp({ ...roofInp, wl: Math.max(0, Number(e.target.value)) })}
                  />
                </div>
              </div>
              <div style={{ marginTop: 10 }}>
                <label>หน้าตัดจันทัน (Rafter)</label>
                <select
                  value={roofInp.sections.rafter}
                  onChange={(e) =>
                    setRoofInp({ ...roofInp, sections: { ...roofInp.sections, rafter: e.target.value } })
                  }
                >
                  {SECTIONS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.w} kg/m)
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <h3 style={{ margin: '0 0 10px 0', fontSize: 13 }}>พารามิเตอร์โครงถัก Truss</h3>
              <div className="field-grid">
                <div>
                  <label>รูปแบบโครงถัก</label>
                  <select
                    value={trussInp.type}
                    onChange={(e) =>
                      setTrussInp({ ...trussInp, type: e.target.value as TrussInputs['type'] })
                    }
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
                    onChange={(e) =>
                      setTrussInp({ ...trussInp, modelMode: e.target.value as TrussInputs['modelMode'] })
                    }
                  >
                    <option value="frame">Frame (มี FEM ดัดคอร์ด)</option>
                    <option value="truss">Pin-Jointed Truss</option>
                  </select>
                </div>
                <div>
                  <label>ช่วงพาด Span (ม.)</label>
                  <input
                    type="number"
                    step="1"
                    value={trussInp.span}
                    onChange={(e) => setTrussInp({ ...trussInp, span: Math.max(4, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>ความสูงดั้ง Rise (ม.)</label>
                  <input
                    type="number"
                    step="0.2"
                    value={trussInp.rise}
                    onChange={(e) => setTrussInp({ ...trussInp, rise: Math.max(0.5, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>ระยะห่างโครงถัก (ม.)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={trussInp.spacing}
                    onChange={(e) => setTrussInp({ ...trussInp, spacing: Math.max(1, Number(e.target.value)) })}
                  />
                </div>
                <div>
                  <label>จำนวนโครงถัก (ตัว)</label>
                  <input
                    type="number"
                    value={trussInp.nBays}
                    onChange={(e) => setTrussInp({ ...trussInp, nBays: Math.max(1, Number(e.target.value)) })}
                  />
                </div>
              </div>
            </>
          )}
        </aside>

        <main className="card">
          {!activeStability.isStable && (
            <div className="warn-box">
              <AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {activeStability.warnings.join(' | ')}
            </div>
          )}

          {module === 'roof' ? (
            <>
              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label">เสถียรภาพโครงสร้าง</div>
                  <div className="kpi-val" style={{ color: activeStability.isStable ? '#047857' : '#be123c' }}>
                    {activeStability.isStable ? (
                      <span>
                        <CheckCircle2 size={16} style={{ verticalAlign: 'middle' }} /> Stable
                      </span>
                    ) : (
                      'Unstable'
                    )}
                  </div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">Max D/C (AISC 360)</div>
                  <div className="kpi-val">{roofRun.result.maxDC.toFixed(2)}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">น้ำหนักเหล็กรวม</div>
                  <div className="kpi-val">{roofRun.result.totalWeightKg.toFixed(0)} kg</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">แรงลงหัวเสารวม (SLS)</div>
                  <div className="kpi-val">{roofRun.exchange.totals.totalServiceDownKgf.toFixed(0)} kgf</div>
                </div>
              </div>

              <h4 style={{ margin: '0 0 8px 0' }}>
                ตารางแรงปฏิกิริยาหัวเสา (ส่งต่อเข้า RC-FloorFEM — {roofRun.exchange.supports.length} จุดรองรับ)
              </h4>
              <div style={{ overflowX: 'auto', marginBottom: 16 }}>
                <table>
                  <thead>
                    <tr>
                      <th>จุดรองรับ</th>
                      <th className="num">X (ม.)</th>
                      <th className="num">Y (ม.)</th>
                      <th className="num">DL ลง (kgf)</th>
                      <th className="num">Lr ลง (kgf)</th>
                      <th className="num">Wp ราบ Fx (kgf)</th>
                      <th className="num">Max Factored ลง (kgf)</th>
                      <th className="num">Max Uplift (kgf)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roofRun.exchange.supports.map((s) => (
                      <tr key={s.id}>
                        <td><strong>{s.label}</strong> ({s.id})</td>
                        <td className="num">{s.x.toFixed(2)}</td>
                        <td className="num">{s.y.toFixed(2)}</td>
                        <td className="num">{s.unfactored.DL.fzDownKgf.toFixed(0)}</td>
                        <td className="num">{s.unfactored.Lr.fzDownKgf.toFixed(0)}</td>
                        <td className="num">{s.unfactored.Wp.fxKgf.toFixed(0)}</td>
                        <td className="num">{s.envelope.maxFactoredDownKgf.toFixed(0)}</td>
                        <td className="num">{s.envelope.maxFactoredUpliftKgf.toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h4 style={{ margin: '0 0 8px 0' }}>ชิ้นส่วนวิกฤตสูงสุด 10 อันดับแรก (AISC 360 + LTB + Midspan Deflection)</h4>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>หน้าตัด</th>
                      <th>Compact</th>
                      <th className="num">LTB Factor</th>
                      <th className="num">Mux (kg-m)</th>
                      <th className="num">แอ่นตัว (ซม.)</th>
                      <th className="num">D/C</th>
                      <th>ผล</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...roofRun.result.elemResults]
                      .sort((a, b) => b.dc - a.dc)
                      .slice(0, 10)
                      .map((e) => (
                        <tr key={e.id}>
                          <td><strong>{e.id}</strong></td>
                          <td>{e.secId}</td>
                          <td>{e.chk.compact}</td>
                          <td className="num">{e.chk.MnLTBReduction.toFixed(2)}</td>
                          <td className="num">{e.forces.Mux.toFixed(1)}</td>
                          <td className="num">{e.chk.deflCm.toFixed(2)} / {e.chk.deflAllowCm.toFixed(2)}</td>
                          <td className="num">{e.dc.toFixed(2)}</td>
                          <td>
                            <span className={e.pass && e.chk.deflPass ? 'badge-pass' : 'badge-fail'}>
                              {e.pass && e.chk.deflPass ? 'PASS' : 'FAIL'}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label">Max D/C (Truss)</div>
                  <div className="kpi-val">{trussRun.result.maxDC.toFixed(2)}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">น้ำหนักต่อโครงถัก</div>
                  <div className="kpi-val">{trussRun.result.weightOne.toFixed(0)} kg</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">น้ำหนักรวม ({trussInp.nBays} ตัว)</div>
                  <div className="kpi-val">{trussRun.result.weightTotal.toFixed(0)} kg</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label">การแอ่นตัว SLS</div>
                  <div className="kpi-val">
                    {trussRun.result.deflCm.toFixed(2)} / {trussRun.result.deflAllowCm.toFixed(2)} ซม.
                  </div>
                </div>
              </div>

              <h4 style={{ margin: '0 0 8px 0' }}>ผลวิเคราะห์ชิ้นส่วนโครงถัก ({trussRun.result.memberResults.length} ชิ้นส่วน)</h4>
              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>หน้าตัด</th>
                      <th className="num">P (kgf)</th>
                      <th className="num">M (kg-m)</th>
                      <th className="num">KL/r</th>
                      <th className="num">D/C</th>
                      <th>ผล</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...trussRun.result.memberResults]
                      .sort((a, b) => b.dc - a.dc)
                      .slice(0, 12)
                      .map((m) => (
                        <tr key={m.id}>
                          <td><strong>{m.id}</strong></td>
                          <td>{m.secId}</td>
                          <td className="num">{m.P.toFixed(0)}</td>
                          <td className="num">{m.M.toFixed(1)}</td>
                          <td className="num">{m.chk.KLr.toFixed(0)}</td>
                          <td className="num">{m.dc.toFixed(2)}</td>
                          <td>
                            <span className={m.pass ? 'badge-pass' : 'badge-fail'}>
                              {m.pass ? 'PASS' : 'FAIL'}
                            </span>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
