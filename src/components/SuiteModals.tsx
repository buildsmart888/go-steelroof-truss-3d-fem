import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import {
  deleteSteelCloudProject,
  listSteelCloudProjects,
  logoutMember,
  type SteelCloudProject,
  type SuiteMemberUser,
} from '../services/authService';
import type { TrussPart } from '../engine/steelPieces';
import type { RoofElementResult, RoofType, TrussType } from '../types/steel';
import { APP_VERSION } from '../version';
import {
  IconAuto,
  IconClose,
  IconCloud,
  IconDelete,
  IconFolder,
  IconGuide,
  IconInspect,
  IconLink,
  IconNewFile,
  IconPass,
  IconRoof,
  IconSave,
  IconSaveAs,
  IconSettings,
  IconSketch,
  IconSignOut,
  IconTruss,
  IconWarning,
} from './icons';
import SectionSelect from './SectionSelect';

/* ==================== 2. CLOUD PROJECTS MODAL ==================== */
export const CloudProjectsModal: React.FC<{
  open: boolean;
  user: SuiteMemberUser | null;
  onClose: () => void;
  onLoadProject: (p: SteelCloudProject) => void;
  onSaveCurrent: () => void;
  onDeleted: (id: string) => void;
  onLogout: () => void;
}> = ({ open, user, onClose, onLoadProject, onSaveCurrent, onDeleted, onLogout }) => {
  const { tr } = useI18n();
  const [projects, setProjects] = useState<SteelCloudProject[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await listSteelCloudProjects(user);
      setProjects(res.projects);
      setError(res.error ?? '');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    setConfirmId(null);
    if (open && user) void reload();
  }, [open, user, reload]);

  if (!open || !user) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(620px, 95vw)', maxHeight: '88vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconCloud />
            <div>
              <strong>{tr('โครงการบนคลาวด์ (BuildSmart Cloud)', 'Cloud Projects')}</strong>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{user.fullName || user.email} · {user.plan.toUpperCase()}</div>
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{tr(`พบ ${projects.length} โครงการ`, `${projects.length} projects`)}</span>
            <button type="button" className="btn btn-sm btn-primary" onClick={onSaveCurrent}>
              <IconSave /> {tr('บันทึกโครงการปัจจุบัน', 'Save current project')}
            </button>
          </div>
          {loading ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)' }}>Loading...</div>
          ) : error ? (
            <div role="alert" className="warn-box"><IconWarning /> <span>{error}</span></div>
          ) : projects.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', border: '1px dashed var(--border-strong)', borderRadius: 8 }}>
              {tr('ยังไม่มีโครงการที่บันทึกไว้ กดปุ่ม "บันทึก" หรือ Ctrl+S เพื่อบันทึกโครงการแรก', 'No saved projects yet. Press Save or Ctrl+S.')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {projects.map((p) => (
                <div key={p.id} className="list-row">
                  <div>
                    <strong className="with-icon" style={{ fontSize: 12.5 }}>{p.appType === 'steel_roof' ? <IconRoof /> : <IconTruss />} {p.name}</strong>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      {p.appType === 'steel_roof' ? '3D Steel Roof' : '2D/3D Truss'} · {new Date(p.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => { onLoadProject(p); onClose(); }}>
                      <IconFolder /> {tr('เปิด', 'Open')}
                    </button>
                    {confirmId === p.id ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={async () => {
                          const res = await deleteSteelCloudProject(user, p.id);
                          setConfirmId(null);
                          if (res.error) setError(res.error);
                          else {
                            onDeleted(p.id);
                            void reload();
                          }
                        }}
                      >
                        <IconDelete /> {tr('ยืนยันลบ', 'Confirm delete')}
                      </button>
                    ) : (
                      <button type="button" className="btn btn-sm btn-icon" title={tr('ลบ', 'Delete')} aria-label={tr(`ลบ ${p.name}`, `Delete ${p.name}`)} onClick={() => setConfirmId(p.id)}>
                        <IconDelete />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button
            type="button"
            className="btn btn-sm"
            onClick={async () => {
              await logoutMember();
              onLogout();
              onClose();
            }}
          >
            <IconSignOut /> {tr('ออกจากระบบ', 'Sign out')}
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>{tr('ปิด', 'Close')}</button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. SAVE AS DIALOG ==================== */
export const SaveProjectDialog: React.FC<{
  open: boolean;
  initialName: string;
  saving: boolean;
  onSave: (name: string) => void;
  onClose: () => void;
}> = ({ open, initialName, saving, onSave, onClose }) => {
  const { tr } = useI18n();
  const [name, setName] = useState(initialName);
  useEffect(() => { setName(initialName); }, [initialName, open]);
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card"
        style={{ width: 'min(420px, 94vw)' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !saving) onSave(name.trim());
        }}
      >
        <div className="modal-header">
          <div className="with-icon"><IconSave /> <strong>{tr('บันทึกโครงการ (Ctrl+S)', 'Save Project (Ctrl+S)')}</strong></div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body">
          <label>{tr('ชื่อโครงการ', 'Project Name')}</label>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={onClose}>{tr('ยกเลิก', 'Cancel')}</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={!name.trim() || saving}>
            <IconSave /> {saving ? '...' : tr('บันทึก', 'Save')}
          </button>
        </div>
      </form>
    </div>
  );
};

/** Someone, or another tab, saved the project after it was opened here */
export const SaveConflictDialog: React.FC<{
  open: boolean;
  name: string;
  onOverwrite: () => void;
  onSaveAsNew: () => void;
  onClose: () => void;
}> = ({ open, name, onOverwrite, onSaveAsNew, onClose }) => {
  const { tr } = useI18n();
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="conflict-title" style={{ width: 'min(460px, 94vw)' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="with-icon" id="conflict-title"><IconWarning /> <strong>{tr('โครงการนี้ถูกบันทึกจากที่อื่นแล้ว', 'This project was saved elsewhere')}</strong></div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ fontSize: 13, lineHeight: 1.6 }}>
          {tr(
            `"${name}" บนคลาวด์ใหม่กว่างานที่คุณเปิดอยู่ ยังไม่มีอะไรถูกเขียนทับ บันทึกเป็นโครงการใหม่จะเก็บไว้ทั้งสองฉบับ`,
            `The cloud copy of "${name}" is newer than the one you opened. Nothing has been overwritten. Saving as a new project keeps both.`
          )}
        </div>
        <div className="modal-footer" style={{ flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={onClose}>{tr('ยกเลิก', 'Cancel')}</button>
          <button type="button" className="btn btn-sm btn-danger" onClick={onOverwrite}>{tr('บันทึกทับ', 'Overwrite')}</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onSaveAsNew}><IconSaveAs /> {tr('บันทึกเป็นโครงการใหม่', 'Save as new')}</button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 4. NEW PROJECT MODAL ==================== */
export const NewProjectModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreate: (opts: {
    module: 'roof' | 'truss';
    projectName: string;
    engineer: string;
    licenseNo: string;
    roofType: RoofType;
    W: number;
    L: number;
    trussType: TrussType;
    span: number;
  }) => void;
}> = ({ open, onClose, onCreate }) => {
  const { tr } = useI18n();
  const [mod, setMod] = useState<'roof' | 'truss'>('roof');
  const [projectName, setProjectName] = useState(() => tr('โครงการหลังคาเหล็กใหม่', 'New steel roof'));
  const [engineer, setEngineer] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [roofType, setRoofType] = useState<RoofType>('hip');
  const [W, setW] = useState(8);
  const [L, setL] = useState(12);
  const [trussType, setTrussType] = useState<TrussType>('pratt');
  const [span, setSpan] = useState(12);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-card"
        style={{ width: 'min(520px, 95vw)' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onCreate({ module: mod, projectName: projectName.trim() || 'Untitled', engineer, licenseNo, roofType, W, L, trussType, span });
          onClose();
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconNewFile />
            <strong>{tr('สร้างโครงการใหม่', 'New Project')}</strong>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field-grid">
            <button type="button" className={`btn ${mod === 'roof' ? 'btn-primary' : ''}`} onClick={() => setMod('roof')}>
              <IconRoof /> {tr('โครงหลังคา 3D Space Frame', '3D Steel Roof')}
            </button>
            <button type="button" className={`btn ${mod === 'truss' ? 'btn-primary' : ''}`} onClick={() => setMod('truss')}>
              <IconTruss /> {tr('โครงถัก 2D/3D Truss', '2D/3D Truss')}
            </button>
          </div>
          <div>
            <label>{tr('ชื่อโครงการ', 'Project Name')}</label>
            <input value={projectName} onChange={(e) => setProjectName(e.target.value)} />
          </div>
          <div className="field-grid">
            <div>
              <label>{tr('วิศวกรผู้ออกแบบ', 'Structural Engineer')}</label>
              <input value={engineer} onChange={(e) => setEngineer(e.target.value)} placeholder={tr('ชื่อ นามสกุล', 'Full name')} />
            </div>
            <div>
              <label>{tr('เลขที่ใบอนุญาต กว.', 'License No.')}</label>
              <input value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} placeholder="สย./ภย." />
            </div>
          </div>
          {mod === 'roof' ? (
            <div className="field-grid">
              <div>
                <label>{tr('รูปทรงหลังคา', 'Roof Shape')}</label>
                <select value={roofType} onChange={(e) => setRoofType(e.target.value as RoofType)}>
                  <option value="hip">{tr('ปั้นหยา', 'Hip')}</option>
                  <option value="gable">{tr('จั่ว', 'Gable')}</option>
                  <option value="leanto">{tr('เพิงหมาแหงน', 'Lean-to')}</option>
                  <option value="manila">{tr('มะนิลา', 'Manila')}</option>
                  <option value="L">{tr('รูปตัว L', 'L-shape')}</option>
                  <option value="T">{tr('รูปตัว T', 'T-shape')}</option>
                  <option value="free">{tr('ผสม / วาดเอง', 'Mixed / own outline')}</option>
                </select>
              </div>
              <div className="field-grid" style={{ margin: 0 }}>
                <div>
                  <label>W ({tr('ม.', 'm')})</label>
                  <input type="number" min={3} step={0.5} value={W} onChange={(e) => setW(Number(e.target.value) || 8)} />
                </div>
                <div>
                  <label>L ({tr('ม.', 'm')})</label>
                  <input type="number" min={4} step={0.5} value={L} onChange={(e) => setL(Number(e.target.value) || 12)} />
                </div>
              </div>
            </div>
          ) : (
            <div className="field-grid">
              <div>
                <label>{tr('รูปแบบโครงถัก', 'Truss Type')}</label>
                <select value={trussType} onChange={(e) => setTrussType(e.target.value as TrussType)}>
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
                <label>{tr('ช่วงพาด (ม.)', 'Span (m)')}</label>
                <input type="number" min={4} step={1} value={span} onChange={(e) => setSpan(Number(e.target.value) || 12)} />
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm" onClick={onClose}>{tr('ยกเลิก', 'Cancel')}</button>
          <button type="submit" className="btn btn-sm btn-primary"><IconNewFile /> {tr('สร้างโครงการ', 'Create Project')}</button>
        </div>
      </form>
    </div>
  );
};

/* ==================== 5. STATUS ISSUES MODAL ==================== */
export const StatusIssuesModal: React.FC<{
  open: boolean;
  module: 'roof' | 'truss';
  roofElems?: RoofElementResult[];
  trussMems?: TrussPart[];
  stabilityWarnings: string[];
  onClose: () => void;
  onSelectMember: (id: string) => void;
  onAutoOptimize: () => void;
}> = ({ open, module, roofElems = [], trussMems = [], stabilityWarnings, onClose, onSelectMember, onAutoOptimize }) => {
  const { tr } = useI18n();
  if (!open) return null;

  const failing =
    module === 'roof'
      ? roofElems.filter((e) => !e.pass).sort((a, b) => b.dc - a.dc)
      : trussMems.filter((m) => !m.pass).sort((a, b) => b.dc - a.dc);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(640px, 95vw)', maxHeight: '86vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {failing.length === 0 && stabilityWarnings.length === 0 ? (
              <IconPass style={{ color: 'var(--pass-fg)' }} />
            ) : (
              <IconWarning style={{ color: 'var(--fail-fg)' }} />
            )}
            <strong>
              {tr(`สรุปจุดตรวจสอบ AISC 360-22 (${failing.length} จุดไม่ผ่าน)`, `AISC 360-22 Status (${failing.length} failing)`)}
            </strong>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {stabilityWarnings.length > 0 && (
            <div className="warn-box">{stabilityWarnings.join(' · ')}</div>
          )}
          {failing.length === 0 && stabilityWarnings.length > 0 ? null : failing.length === 0 ? (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--pass-fg)', fontWeight: 700 }}>
              {tr('ทุกชิ้นส่วนผ่านเกณฑ์กำลังรับแรงและการแอ่นตัวตาม AISC 360-22 เรียบร้อยแล้ว', 'All members pass AISC 360-22 strength and deflection checks.')}
            </div>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>{tr('หน้าตัด', 'Section')}</th>
                    <th className="num">D/C</th>
                    <th>{tr('สาเหตุ / คำแนะนำ', 'Reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {failing.map((item) => (
                    <tr
                      key={item.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        onSelectMember(item.id);
                        onClose();
                      }}
                    >
                      <td><strong>{'label' in item ? item.label : item.id}</strong></td>
                      <td>{item.secId}</td>
                      <td className="num" style={{ color: 'var(--fail-fg)', fontWeight: 700 }}>{item.dc.toFixed(2)}</td>
                      <td>{'reason' in item ? tr(item.reason, item.reasonEn) : tr(item.chk.reason, item.chk.reasonEn)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="modal-footer">
          {failing.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => {
                onAutoOptimize();
                onClose();
              }}
            >
              <IconAuto /> {tr('Auto-Pass ปรับหน้าตัดให้ผ่านทันที', 'Auto-Pass Optimize Now')}
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={onClose}>{tr('ปิด', 'Close')}</button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 6. MEMBER INSPECTOR MODAL ==================== */
export const MemberInspectorModal: React.FC<{
  open: boolean;
  roofElem?: RoofElementResult | null;
  trussMem?: TrussPart | null;
  onOverrideRoofSection?: (id: string, secId: string) => void;
  onClose: () => void;
}> = ({ open, roofElem, trussMem, onOverrideRoofSection, onClose }) => {
  const { tr } = useI18n();
  if (!open || (!roofElem && !trussMem)) return null;

  const chk = roofElem ? roofElem.chk : trussMem!.chk;
  const tie = trussMem?.tie;
  const id = roofElem ? roofElem.id : trussMem!.label;
  const secId = roofElem ? roofElem.secId : trussMem!.secId;
  const dc = roofElem ? roofElem.dc : trussMem!.dc;
  const pass = roofElem ? roofElem.pass : trussMem!.pass;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(560px, 95vw)', maxHeight: '88vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <strong>{tr(`รายการตรวจสอบชิ้นส่วน ${id}`, `Member Inspection: ${id}`)}</strong>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {!chk ? `${secId} · AISC 360-22 (J3.7 / D2)` : <>{secId} · {chk.code === 'AISI' ? 'AISI S100-16' : 'AISC 360-22'} ({chk.compact} · Lb {(chk.Lb / 100).toFixed(2)} {tr('ม.', 'm')} · Cb {chk.Cb.toFixed(2)} · Mn/Mp {chk.MnLTBReduction.toFixed(2)})</>}
            </div>
          </div>
          <span className={pass ? 'badge-pass' : 'badge-fail'}>D/C {dc.toFixed(2)} {pass ? 'PASS' : 'FAIL'}</span>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {roofElem && onOverrideRoofSection && (
            <div>
              <label>{tr('เปลี่ยนหน้าตัดเฉพาะชิ้นส่วนนี้ (Override)', 'Per-member Section Override')}</label>
              <SectionSelect value={roofElem.secId} onChange={(sec) => onOverrideRoofSection(roofElem.id, sec)} />
            </div>
          )}

          {tie && (
            <table>
              <tbody>
                <tr><th>{tr('แรงดึงออกแบบ', 'Design tension')}</th><td className="num">{tie.T.toFixed(0)} kgf</td></tr>
                {tie.yieldCap !== undefined && <tr><th>{tr('กำลังที่จุดคราก', 'Strength at yielding')}</th><td className="num">{tie.yieldCap.toFixed(0)} kgf</td></tr>}
                <tr><th>{tr('กำลังที่เกลียวหรือจุดต่อ', 'Strength at the thread or joint')}</th><td className="num">{tie.cap.toFixed(0)} kgf</td></tr>
                {tie.slender !== undefined && <tr><th>L/r</th><td className="num">{tie.slender.toFixed(0)} (≤ 300)</td></tr>}
              </tbody>
            </table>
          )}

          {chk && <div className="kpi-row">
            <div className="kpi">
              <div className="kpi-label">Axial P / φPn</div>
              <div className="kpi-val">{(chk.rP * 100).toFixed(0)}%</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Flexure Mx / φMnx</div>
              <div className="kpi-val">{(chk.rMx * 100).toFixed(0)}%</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Shear V / φVn</div>
              <div className="kpi-val">{(chk.rV * 100).toFixed(0)}%</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Slenderness KL/r</div>
              <div className="kpi-val">{chk.KLr.toFixed(0)}</div>
            </div>
          </div>}

          {chk && <table>
            <tbody>
              <tr><th>{tr('กำลังรับแรงตามแนวแกน φPn', 'Axial Capacity Pc')}</th><td className="num">{chk.Pc.toFixed(0)} kgf</td></tr>
              <tr><th>{tr('กำลังรับโมเมนต์แกนหลัก φMnx (รวม LTB/FLB)', 'Flexural Capacity Mcx')}</th><td className="num">{chk.Mcx.toFixed(1)} kg-m</td></tr>
              <tr><th>{tr('กำลังรับแรงเฉือน φVn', 'Shear Capacity Vc')}</th><td className="num">{chk.Vc.toFixed(0)} kgf</td></tr>
              <tr><th>{tr('การแอ่นตัว SLS / เกณฑ์ยอมรับ', 'SLS Deflection / Limit')}</th><td className="num">{chk.deflCm.toFixed(2)} / {chk.deflAllowCm.toFixed(2)} cm (L/{chk.deflLimitRatio})</td></tr>
              <tr><th>{tr('สรุปผล', 'Status')}</th><td><strong>{tr(chk.reason, chk.reasonEn)}</strong></td></tr>
            </tbody>
          </table>}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>{tr('ปิด', 'Close')}</button>
        </div>
      </div>
    </div>
  );
};

/* ==================== 7. GUIDE & SHORTCUTS MODAL ==================== */
export const GuideModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { tr } = useI18n();
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ width: 'min(580px, 95vw)', maxHeight: '88vh' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconGuide />
            <strong>{tr(`คู่มือการใช้งาน ${APP_VERSION}`, `User guide ${APP_VERSION}`, `ຄູ່ມືການໃຊ້ງານ ${APP_VERSION}`)}</strong>
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12 }}>
          <div>
            <strong className="with-icon"><IconSketch /> {tr('ทำงานตามแถบขั้นตอน 11 ขั้น', 'Follow the 11 work steps', 'ເຮັດວຽກຕາມ 11 ຂັ້ນຕອນ')}</strong>
            <ol style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--text-secondary)' }}>
              <li>{tr('ขอบเขต: ลากขอบหลังคา ลากปีก L หรือ T และวางเสาบนผัง หรือนำเข้าผังเสาจาก RC-FloorFEM', 'Outline: drag out the roof, an L or T wing and the columns, or import columns from RC-FloorFEM')}</li>
              <li>{tr('หลังคาผสม: วาดทีละมุมหรือเริ่มจากแม่แบบ L T U C แล้วคลิกเส้นขอบเพื่อเลือกลาดหรือจั่ว ใส่ความชันของด้านนั้น หรือเพิ่มมุข', 'Mixed roof: draw corner by corner or start from an L, T, U or C template, then click a side to make it slope or a gable, set its angle, or add a porch')}</li>
              <li>{tr('บ้านที่มีเสากลาง: ติ๊ก "อเสเป็นตารางกริด" แล้วพิมพ์ช่วงเสา ส่วนจันทันยาวให้ติ๊ก "ใส่สะพานรับจันทัน" ในขั้นรูปแบบ', 'Columns inside the house: tick "Beams on a grid" and type the bays. For long rafters tick "Add beams under long rafters" in the shape step')}</li>
              <li>{tr('แก้อเสและเสาดั้งบนผัง: คลิกเส้นอเสเพื่อลบหรือย้าย ทั้งแนวหรือเฉพาะช่วง คลิกวงกลมเสาดั้งเพื่อลบหรือลากย้าย และใช้ปุ่ม "เพิ่มอเส" "เพิ่มเสาดั้ง" กด "คืนอเสและเสาดั้งอัตโนมัติ" ถ้าอยากเริ่มใหม่', 'Beams and king posts on the plan: click a beam to delete or move the whole line or one span, click a circle to delete or drag a king post, and add more with "Add beam" and "Add king post". "Automatic beams and posts" starts over')}</li>
              <li>{tr('รูปแบบ วัสดุ จุดรองรับ หน้าตัด แรงกระทำ: กรอกทีละหัวข้อแล้วกด "ถัดไป"', 'Shape, material, supports, sections, loads: fill in one at a time and press Next')}</li>
              <li>{tr('โครงถัก: ขั้นรูปแบบมีโครงถักรอง แป sag rod และค้ำยัน X ให้ติ๊กใส่ แล้วเลือกหน้าตัดในขั้นหน้าตัด โปรแกรมวิเคราะห์และออกแบบให้ทั้งหมด', 'Truss: the shape step has secondary trusses, purlins, sag rods and X-bracing to tick on. Pick their sections in the section step; all are analysed and designed')}</li>
              <li>{tr('ดูแรงบนหลังคา: ปุ่ม "แรง" ในหน้า 3D คลุมผิวหลังคาด้วยสีของแต่ละเคส พร้อมลูกศรและค่าตามที่กรอก', 'See the loads: the "Loads" button in 3D lays each case over the roof in its colour, with arrows and the values typed in')}</li>
              <li>{tr('กดวิเคราะห์ แล้วกดออกแบบ ถ้าขึ้นสีแดงให้ดูทางแก้ในแถบซ้าย', 'Press Analyse, then Design. If a step turns red, the left panel says how to fix it')}</li>
              <li>{tr('ตรวจรายการคำนวณ A4 และแบบก่อสร้าง A3 บนจอก่อนพิมพ์เป็น PDF', 'Check the A4 report and the A3 drawings on screen before printing to PDF')}</li>
              <li>{tr('ส่งออก BOQ Excel, SketchUp, DXF, IFC', 'Export BOQ Excel, SketchUp, DXF and IFC')}</li>
            </ol>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)' }}>
              {tr('สีเหลืองคือแก้แบบหลังทำขั้นนั้นแล้ว ต้องทำใหม่ กด "ทุกหัวข้อ" ถ้าอยากเห็นค่าทั้งหมดพร้อมกัน', 'Amber means the model changed after that step, so do it again. "All settings" shows every value at once.')}
            </p>
          </div>
          <div>
            <strong className="with-icon"><IconLink /> {tr('1. เชื่อมข้อมูล 2 ทางกับ RC-FloorFEM ACI 318-25', '1. Two-Way Sync with RC-FloorFEM')}</strong>
            <p style={{ margin: '4px 0 0', color: 'var(--text-secondary)' }}>
              {tr(
                'กด "Export ผังเสา" จาก RC-FloorFEM → นำเข้าด้วย "โครงการ > นำเข้าผังเสา RC" ในแอปนี้เพื่อล็อกพิกัดเสา 100% → คำนวณหลังคาเสร็จแล้วกด "ส่งออก > แรงหัวเสา roof-reactions.v1.json" กลับเข้า RC-FloorFEM เพื่อถ่ายน้ำหนักลงเสา-ฐานรากอัตโนมัติ',
                'Export top-storey columns from RC-FloorFEM -> Import here -> Export roof-reactions.v1.json back to RC-FloorFEM for automatic column/footing load takedown.'
              )}
            </p>
          </div>
          <div>
            <strong className="with-icon"><IconInspect /> {tr('2. มาตรฐานวิศวกรรมที่ตรวจสอบ', '2. Verified Engineering Standards')}</strong>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--text-secondary)' }}>
              <li>{tr('AISC 360-22 (LRFD / ASD) พร้อม Compactness, LTB, AISI S100 (แปกัลวาไนซ์ G450) และ AISC G6 (ท่อกลม)', 'AISC 360-22 (LRFD / ASD) with compactness and LTB, AISI S100 (galvanized purlins G450) and AISC G6 (round pipe)')}</li>
              <li>{tr('กฎกระทรวง พ.ศ. 2566 / วสท. พร้อมแรงลมกระทำตั้งฉากกับผืนหลังคา', 'Thai Ministerial Regulation 2566 (2023) / EIT, with wind normal to each roof plane')}</li>
              <li>{tr('3D Space Frame FEM (12-DOF) + ตรวจจับภาวะไม่เสถียร (StabilityReport) + Relative Midspan Deflection', '3D space frame FEM (12 DOF), detection of unstable models and midspan deflection')}</li>
            </ul>
          </div>
          <div>
            <strong className="with-icon"><IconSettings /> {tr('3. คีย์ลัด (Keyboard Shortcuts)', '3. Keyboard Shortcuts')}</strong>
            <table style={{ marginTop: 4 }}>
              <tbody>
                <tr><td><code>Ctrl + S</code></td><td>{tr('บันทึกโครงการขึ้นคลาวด์', 'Save project to cloud')}</td></tr>
                <tr><td><code>Ctrl + Z</code> / <code>Ctrl + Y</code></td><td>{tr('ย้อนกลับ / ทำซ้ำ (Undo / Redo)', 'Undo / Redo')}</td></tr>
                <tr><td><code>Esc</code></td><td>{tr('ปิดหน้าต่าง / ยกเลิกการเลือกชิ้นส่วน', 'Close modal / clear selection')}</td></tr>
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {tr('ไอคอนทั่วไปจาก ', 'General icons: ')}
            <a href="https://coreui.io/icons/" target="_blank" rel="noreferrer">CoreUI Icons Free</a> (CC BY 4.0)
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>{tr('เข้าใจแล้ว', 'Got it')}</button>
        </div>
      </div>
    </div>
  );
};
