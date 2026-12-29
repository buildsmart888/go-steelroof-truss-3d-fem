import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Icon3D,
  IconAuto,
  IconBars,
  IconBim,
  IconBolts,
  IconBoq,
  IconClose,
  IconCloud,
  IconCloudUpload,
  IconDimension,
  IconDrawing,
  IconImport,
  IconInspect,
  IconLoads,
  IconLock,
  IconMoney,
  IconParams,
  IconPick,
  IconPlan,
  IconRatio,
  IconReaction,
  IconReport,
  IconSave,
  IconSection,
  IconSidebarHide,
  IconSidebarShow,
  IconSpreadsheet,
  IconSupport,
  IconTruss,
  IconUnlock,
  IconViewIso,
  IconWarning,
  IconWeight,
  ROOF_SHAPE_ICON,
  TRUSS_TYPE_ICON,
} from './components/icons';
import { BottomNav, type ActiveTab } from './components/BottomNav';
import { NumberInput } from './components/NumberInput';
import BasePanel from './components/BasePanel';
import PlanCanvas2D from './components/PlanCanvas2D';
import ReportA4 from './components/ReportA4';
import {
  AuthModal,
  CloudProjectsModal,
  GuideModal,
  MemberInspectorModal,
  NewProjectModal,
  SaveConflictDialog,
  SaveProjectDialog,
  StatusIssuesModal,
} from './components/SuiteModals';
import SupportPanel from './components/SupportPanel';
import { ToastStack } from './components/Toast';
import { TopBar } from './components/TopBar';
import Viewport3D from './components/Viewport3D';
import { runInBackground } from './engine/analysisClient';
import { buildBoqCSV } from './engine/boqEngine';
import { buildRoofDXF, buildTrussDXF } from './engine/dxfExporter';
import { buildRoofModel } from './engine/fem3dSolver';
import { generateSteelIFC4 } from './engine/ifcExporter';
import { parseRcTopColumnsJSON, roofOnColumns } from './engine/rcColumnsImport';
import { getLoadWarnings } from './engine/loadLimits';
import {
  estimateRoofMembers,
  INITIAL_ROOF,
  INITIAL_TRUSS,
  MAX_ROOF_MEMBERS,
  newProjectId,
  parseProjectState,
  ROOF_LIMITS,
  TRUSS_LIMITS,
  type ParsedProject,
} from './engine/projectSchema';
import { SECTIONS } from './engine/sections';
import { useAnalysis } from './hooks/useAnalysis';
import { useIsMobile } from './hooks/useIsMobile';
import { useI18n } from './i18n/I18nContext';
import {
  getCurrentMember,
  saveSteelCloudProject,
  type SteelCloudProject,
  type SuiteMemberUser,
} from './services/authService';
import type {
  RoofInputs,
  SaveState,
  SuiteProjectState,
  ToastMessage,
  TrussInputs,
} from './types/steel';
import { APP_VERSION, ENGINE_REV } from './version';

const AUTOSAVE_KEY = 'go_steelroof_autosave_v098';
const MAX_HISTORY = 40;

const DEFAULT_STATE: SuiteProjectState = {
  version: APP_VERSION,
  engineRev: ENGINE_REV,
  module: 'roof',
  roofInp: INITIAL_ROOF,
  trussInp: INITIAL_TRUSS,
};

function loadInitialState(): ParsedProject {
  const fresh: ParsedProject = { state: { ...DEFAULT_STATE, projectId: newProjectId() }, issues: [], needsRecheck: false };
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    return raw ? parseProjectState(JSON.parse(raw)) : fresh;
  } catch {
    return fresh;
  }
}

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

export default function App() {
  const isMobile = useIsMobile();
  const { tr } = useI18n();

  const [boot] = useState(loadInitialState);

  // Undo / Redo state stack for SuiteProjectState
  const [history, setHistory] = useState<{
    past: SuiteProjectState[];
    present: SuiteProjectState;
    future: SuiteProjectState[];
  }>(() => ({
    past: [],
    present: boot.state,
    future: [],
  }));

  const { module, roofInp, trussInp } = history.present;
  const presentRef = useRef(history.present);
  presentRef.current = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  const [activeTab, setActiveTab] = useState<ActiveTab>('3d');
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('go_steelroof_theme') === 'dark' ? 'dark' : 'light'
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [paramsCollapsed, setParamsCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Cloud & Member state
  const [member, setMember] = useState<SuiteMemberUser | null>(null);
  /** Cloud project on screen, with the time of the copy we last saw */
  const [cloudProject, setCloudProject] = useState<{ id: string; updatedAt: string } | undefined>(undefined);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('local');

  // Modals
  const [authOpen, setAuthOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [statusIssuesOpen, setStatusIssuesOpen] = useState(false);
  const [inspectorModalOpen, setInspectorModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastSeq = useRef(1);
  const pushToast = useCallback((text: string, type: ToastMessage['type'] = 'info') => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-3), { id, text, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, type === 'warn' || type === 'error' ? 8000 : 3400);
  }, []);

  // Tell the user when an opened project had bad values or was calculated by an engine with different results
  const reportOpenIssues = useCallback(
    (p: ParsedProject) => {
      if (p.needsRecheck) {
        pushToast(
          tr(
            'โครงการนี้คำนวณด้วยระบบคำนวณรุ่นก่อนแก้ไข ผลเปลี่ยนแล้ว กรุณาตรวจ D/C และแรงหัวเสาอีกครั้ง',
            'This project was calculated by an earlier engine. Results have changed: please recheck D/C and reactions.'
          ),
          'warn'
        );
      }
      if (p.issues.length > 0) {
        pushToast(
          tr(
            `ค่าในไฟล์ไม่ถูกต้องหรือเกินช่วง ระบบปรับให้แล้ว: ${p.issues.join(', ')}`,
            `Invalid or out-of-range values were replaced: ${p.issues.join(', ')}`
          ),
          'warn'
        );
      }
    },
    [pushToast, tr]
  );
  useEffect(() => {
    reportOpenIssues(boot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Commit state change into undo/redo stack
  const commitState = useCallback((updater: (prev: SuiteProjectState) => SuiteProjectState) => {
    setHistory((h) => {
      const next = updater(h.present);
      if (next === h.present) return h;
      const past = [...h.past, h.present].slice(-MAX_HISTORY);
      return { past, present: next, future: [] };
    });
    setSaveState((s) => (s === 'saved' || s === 'local' ? 'dirty' : s));
  }, []);

  const updateRoof = useCallback(
    (patch: Partial<RoofInputs> | ((prev: RoofInputs) => RoofInputs)) => {
      const cur = presentRef.current.roofInp;
      const next = typeof patch === 'function' ? patch(cur) : { ...cur, ...patch };
      if (estimateRoofMembers(next) > MAX_ROOF_MEMBERS) {
        pushToast(
          tr(
            `แบบจำลองจะมีชิ้นส่วนเกิน ${MAX_ROOF_MEMBERS} ชิ้น กรุณาเพิ่มระยะจันทันหรือระยะแปก่อน`,
            `Model would exceed ${MAX_ROOF_MEMBERS} members. Increase rafter or purlin spacing first.`
          ),
          'warn'
        );
        return;
      }
      commitState((s) => ({
        ...s,
        roofInp: typeof patch === 'function' ? patch(s.roofInp) : { ...s.roofInp, ...patch },
      }));
    },
    [commitState, pushToast, tr]
  );

  const updateTruss = useCallback(
    (patch: Partial<TrussInputs> | ((prev: TrussInputs) => TrussInputs)) => {
      commitState((s) => ({
        ...s,
        trussInp: typeof patch === 'function' ? patch(s.trussInp) : { ...s.trussInp, ...patch },
      }));
    },
    [commitState]
  );

  const handleChangeModule = useCallback(
    (mod: 'roof' | 'truss') => {
      if (mod === module) return;
      setSelectedId(null);
      commitState((s) => ({ ...s, module: mod }));
    },
    [module, commitState]
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (!h.past.length) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future].slice(0, MAX_HISTORY),
      };
    });
    setSaveState('dirty');
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (!h.future.length) return h;
      const next = h.future[0];
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: next,
        future: h.future.slice(1),
      };
    });
    setSaveState('dirty');
  }, []);

  // Theme & local autosave & member boot
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('go_steelroof_theme', theme);
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(history.present));
    } catch {
      // ignore storage quota errors
    }
  }, [history.present]);

  useEffect(() => {
    void getCurrentMember().then((u) => {
      if (u) setMember(u);
    });
  }, []);

  // Run structural FEM engines
  const { run: roofRun, busy: roofBusy, flush: flushRoof } = useAnalysis('roof', roofInp);
  const { run: trussRun, busy: trussBusy, flush: flushTruss } = useAnalysis('truss', trussInp);
  const [optimizing, setOptimizing] = useState(false);
  const busy = module === 'roof' ? roofBusy : trussBusy;

  const activeProjectName =
    (module === 'roof' ? roofInp.projectName : trussInp.projectName) ||
    tr('โครงการยังไม่ตั้งชื่อ', 'Untitled project');
  const activeStability = module === 'roof' ? roofRun.result.stability : trussRun.result.stability;
  const activeExchange = module === 'roof' ? roofRun.exchange : trussRun.exchange;
  const activeBoq = module === 'roof' ? roofRun.boq : trussRun.boq;

  const statusSummary = useMemo(() => {
    const res = module === 'roof' ? roofRun.result : trussRun.result;
    const members: Array<{ pass: boolean }> =
      module === 'roof' ? roofRun.result.elemResults : trussRun.result.memberResults;
    const modelErrors = module === 'roof' ? (roofRun.model.issues ?? []).filter((i) => i.level === 'error').length : 0;
    const trussDeflFail = module === 'truss' && !trussRun.result.deflPass ? 1 : 0;
    return {
      allOk: res.allPass,
      failCount: members.filter((m) => !m.pass).length + trussDeflFail + modelErrors,
      maxDC: res.maxDC,
      isStable: res.stability.isStable,
    };
  }, [module, roofRun, trussRun]);

  const activeWarnings = useMemo(() => {
    const list = [...activeStability.warnings];
    if (module === 'truss' && activeStability.isStable && !trussRun.result.deflPass) {
      const { deflCm, deflAllowCm } = trussRun.result;
      list.push(
        tr(
          `โครงถักแอ่นตัว ${deflCm.toFixed(2)} ซม. เกิน L/240 = ${deflAllowCm.toFixed(2)} ซม.`,
          `Truss deflection ${deflCm.toFixed(2)} cm exceeds L/240 = ${deflAllowCm.toFixed(2)} cm`
        )
      );
    }
    return list;
  }, [activeStability, module, trussRun, tr]);

  const selectedRoofElem = useMemo(
    () => (module === 'roof' && selectedId ? roofRun.result.elemResults.find((e) => e.id === selectedId) ?? null : null),
    [module, selectedId, roofRun]
  );
  const selectedTrussMem = useMemo(
    () => (module === 'truss' && selectedId ? trussRun.result.memberResults.find((m) => m.id === selectedId) ?? null : null),
    [module, selectedId, trussRun]
  );

  // Auto-Optimize handler
  const handleAutoOptimize = useCallback(async () => {
    if (optimizing) return;
    setOptimizing(true);
    const stale = () => {
      pushToast(
        tr('มีการแก้ค่าระหว่างออกแบบอัตโนมัติ จึงยังไม่ปรับหน้าตัด กรุณากดอีกครั้ง', 'Inputs changed during Auto-Pass, so sections were left as they were. Please run it again.'),
        'warn'
      );
    };
    try {
      if (module === 'roof') {
        const opt = await runInBackground('roofAuto', roofInp);
        if (presentRef.current.roofInp !== roofInp) return stale();
        updateRoof((prev) => ({ ...prev, sections: opt.nextSections }));
        if (opt.overriddenFails > 0) {
          pushToast(
            tr(
              `ชิ้นส่วนที่ตั้งหน้าตัดเอง ${opt.overriddenFails} ชิ้นยังไม่ผ่าน Auto-Pass ไม่แก้ค่าที่ตั้งเอง กรุณาปรับหรือล้างรายชิ้น`,
              `${opt.overriddenFails} members with their own section still fail. Auto-Pass keeps those sections; change or clear them.`
            ),
            'warn'
          );
          return;
        }
        pushToast(
          opt.changedGroups.length > 0
            ? tr(
                `Auto-Pass ปรับหน้าตัด ${opt.changedGroups.length} กลุ่ม → Max D/C = ${opt.maxDC.toFixed(2)}`,
                `Auto-Pass updated ${opt.changedGroups.length} groups -> Max D/C = ${opt.maxDC.toFixed(2)}`
              )
            : opt.allPass
            ? tr('หน้าตัดโครงหลังคาทุกกลุ่มผ่านเกณฑ์อยู่แล้ว', 'All roof groups already pass AISC 360-22')
            : tr('Auto-Pass หาหน้าตัดที่ผ่านทุกเกณฑ์ไม่ได้ กรุณาปรับช่วงพาดหรือระยะเสา', 'Auto-Pass found no passing sections. Adjust spans or columns.'),
          opt.allPass ? 'success' : 'warn'
        );
      } else {
        const opt = await runInBackground('trussAuto', trussInp);
        if (presentRef.current.trussInp !== trussInp) return stale();
        updateTruss((prev) => ({ ...prev, sections: opt.nextSections }));
        pushToast(
          opt.changedGroups.length > 0
            ? tr(
                `Auto-Pass โครงถักปรับ ${opt.changedGroups.length} กลุ่ม → Max D/C = ${opt.maxDC.toFixed(2)}`,
                `Auto-Pass Truss updated ${opt.changedGroups.length} groups -> Max D/C = ${opt.maxDC.toFixed(2)}`
              )
            : opt.allPass
            ? tr('หน้าตัดโครงถักทุกกลุ่มเหมาะสมและผ่านเกณฑ์อยู่แล้ว', 'All truss sections are already optimal')
            : tr('Auto-Pass หาหน้าตัดที่ผ่านทุกเกณฑ์ไม่ได้ กรุณาปรับความสูงโครงหรือช่วงพาด', 'Auto-Pass found no passing sections. Adjust rise or span.'),
          opt.allPass ? 'success' : 'warn'
        );
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Auto-Pass ไม่สำเร็จ', 'error');
    } finally {
      setOptimizing(false);
    }
  }, [optimizing, module, roofInp, trussInp, updateRoof, updateTruss, pushToast, tr]);

  // Cloud Save & Save As
  const performCloudSave = useCallback(
    async (targetName: string, mode: 'update' | 'new' | 'overwrite' = 'update') => {
      if (!member) {
        setAuthOpen(true);
        pushToast(tr('กรุณาเข้าสู่ระบบก่อนบันทึกขึ้นคลาวด์', 'Please sign in to save to cloud'), 'info');
        return;
      }
      setSaveState('saving');
      const nextState: SuiteProjectState = {
        ...history.present,
        roofInp: module === 'roof' ? { ...roofInp, projectName: targetName } : roofInp,
        trussInp: module === 'truss' ? { ...trussInp, projectName: targetName } : trussInp,
      };
      const res = await saveSteelCloudProject({
        user: member,
        id: mode === 'new' ? undefined : cloudProject?.id,
        expectedUpdatedAt: mode === 'update' ? cloudProject?.updatedAt : undefined,
        name: targetName,
        appType: module === 'roof' ? 'steel_roof' : 'steel_truss',
        state: nextState,
        exchangePayload: (module === 'roof' ? flushRoof() : flushTruss()).exchange,
      });
      if (res.reason === 'conflict') {
        setSaveState('dirty');
        setConflictOpen(true);
        return;
      }
      if (res.reason === 'missing') {
        setCloudProject(undefined);
        setSaveAsOpen(true);
      }
      if (res.error) {
        setSaveState('dirty');
        pushToast(res.error, 'error');
        return;
      }
      if (res.project) {
        setCloudProject({ id: res.project.id, updatedAt: res.project.updatedAt });
        // Changes made while the save was on its way are not in it
        setSaveState(presentRef.current === history.present ? 'saved' : 'dirty');
        setSaveAsOpen(false);
        pushToast(tr(`บันทึกโครงการ "${targetName}" เรียบร้อย`, `Saved "${targetName}"`), 'success');
      }
    },
    [member, history.present, module, roofInp, trussInp, cloudProject, flushRoof, flushTruss, pushToast, tr]
  );

  const handleSave = useCallback(() => {
    if (!member) {
      setAuthOpen(true);
      return;
    }
    if (!cloudProject) {
      setSaveAsOpen(true);
      return;
    }
    void performCloudSave(activeProjectName);
  }, [member, cloudProject, activeProjectName, performCloudSave]);

  const handleLoadCloudProject = useCallback(
    (p: SteelCloudProject) => {
      let parsed: ParsedProject;
      try {
        parsed = parseProjectState({ ...p.state, module: p.state?.module || (p.appType === 'steel_truss' ? 'truss' : 'roof') });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'เปิดโครงการไม่สำเร็จ', 'error');
        return;
      }
      commitState(() => parsed.state);
      reportOpenIssues(parsed);
      setCloudProject({ id: p.id, updatedAt: p.updatedAt });
      setSaveState('saved');
      setSelectedId(null);
      pushToast(tr(`เปิดโครงการ "${p.name}" แล้ว`, `Opened "${p.name}"`), 'success');
    },
    [commitState, pushToast, reportOpenIssues, tr]
  );

  // Import / Export handlers
  const handleImportRcColumns = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const parsed = parseRcTopColumnsJSON(raw);
        const nextRoof = roofOnColumns(presentRef.current.roofInp, parsed);
        const { W, L } = nextRoof;
        if (W > ROOF_LIMITS.W.max || L > ROOF_LIMITS.L.max || estimateRoofMembers(nextRoof) > MAX_ROOF_MEMBERS) {
          throw new Error(
            tr(
              `ผังเสา ${W} × ${L} ม. ใหญ่เกินที่คำนวณได้ (สูงสุด ${ROOF_LIMITS.W.max} × ${ROOF_LIMITS.L.max} ม.) หรือระยะจันทัน/แปถี่เกินไป`,
              `Column plan ${W} × ${L} m is too large (max ${ROOF_LIMITS.W.max} × ${ROOF_LIMITS.L.max} m) or rafter/purlin spacing is too fine`
            )
          );
        }
        commitState((s) => ({ ...s, module: 'roof', roofInp: nextRoof }));
        setSelectedId(null);
        const problem = buildRoofModel(nextRoof).issues?.find((i) => i.level === 'error');
        if (problem) {
          pushToast(tr(problem.th, problem.en), 'error');
          return;
        }
        pushToast(
          tr(
            `นำเข้าผังเสา RC-FloorFEM ${parsed.columns.length} ต้น ล็อกพิกัดเรียบร้อย`,
            `Imported ${parsed.columns.length} RC columns with locked coordinates`
          ),
          'success'
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'ไม่สามารถอ่านไฟล์ได้', 'error');
      }
    },
    [commitState, pushToast, tr]
  );

  const handleExportReactions = useCallback(() => {
    const run = module === 'roof' ? flushRoof() : flushTruss();
    const problem = module === 'roof' ? flushRoof().model.issues?.find((i) => i.level === 'error') : undefined;
    if (problem) {
      pushToast(tr(`ยังส่งออกแรงปฏิกิริยาไม่ได้: ${problem.th}`, `Reactions not exported: ${problem.en}`), 'error');
      return;
    }
    const name = module === 'roof' ? 'roof-reactions.v1.json' : 'truss-reactions.v1.json';
    downloadFile(name, JSON.stringify(run.exchange, null, 2), 'application/json;charset=utf-8');
    pushToast(tr(`ส่งออก ${name} พร้อมนำเข้าใน RC-FloorFEM`, `Exported ${name}`), 'success');
  }, [module, flushRoof, flushTruss, pushToast, tr]);

  const handleExportDXF = useCallback(
    (is3D: boolean) => {
      if (module === 'roof') {
        const run = flushRoof();
        const dxf = buildRoofDXF(run.model, run.result, is3D);
        downloadFile(is3D ? 'GO_SteelRoof_3D.dxf' : 'GO_SteelRoof_2D.dxf', dxf, 'application/dxf');
      } else {
        const run = flushTruss();
        const dxf = buildTrussDXF(run.model, run.result, is3D);
        downloadFile(is3D ? 'GO_SteelTruss_3D.dxf' : 'GO_SteelTruss_2D.dxf', dxf, 'application/dxf');
      }
      pushToast(tr(`ส่งออกไฟล์ AutoCAD ${is3D ? '3D' : '2D'} (.DXF) แล้ว`, `Exported ${is3D ? '3D' : '2D'} DXF`), 'success');
    },
    [module, flushRoof, flushTruss, pushToast, tr]
  );

  const handleExportIFC = useCallback(() => {
    const roof = flushRoof();
    const truss = flushTruss();
    const ifc = generateSteelIFC4({
      mode: module,
      roofModel: roof.model,
      roofResult: roof.result,
      trussModel: truss.model,
      trussResult: truss.result,
      projectId: history.present.projectId,
    });
    const filename = module === 'roof' ? 'GO_SteelRoof_IFC4.ifc' : 'GO_SteelTruss_IFC4.ifc';
    downloadFile(filename, ifc, 'application/x-step;charset=utf-8');
    pushToast(tr(`ส่งออกโมเดล openBIM ${filename} แล้ว`, `Exported ${filename}`), 'success');
  }, [module, history.present.projectId, flushRoof, flushTruss, pushToast, tr]);

  const handleExportCSV = useCallback(() => {
    const csv = buildBoqCSV((module === 'roof' ? flushRoof() : flushTruss()).boq);
    downloadFile(
      module === 'roof' ? 'GO_SteelRoof_BOQ.csv' : 'GO_SteelTruss_BOQ.csv',
      csv,
      'text/csv;charset=utf-8'
    );
    pushToast(tr('ส่งออกตาราง BOQ (.CSV) เรียบร้อย', 'Exported BOQ CSV'), 'success');
  }, [module, flushRoof, flushTruss, pushToast, tr]);

  const handleExportProjectJSON = useCallback(() => {
    downloadFile(
      `${activeProjectName.replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_')}.steelroof.json`,
      JSON.stringify(history.present, null, 2),
      'application/json;charset=utf-8'
    );
    pushToast(tr('ดาวน์โหลดไฟล์โครงการ (.json) เรียบร้อย', 'Downloaded project JSON'), 'success');
  }, [activeProjectName, history.present, pushToast, tr]);

  const handleImportProjectJSON = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text();
        const json = JSON.parse(raw) as Partial<SuiteProjectState> | null;
        if (!json || typeof json !== 'object' || (!json.roofInp && !json.trussInp)) {
          throw new Error(tr('ไม่ใช่ไฟล์โครงการ GO SteelRoof', 'Invalid project JSON file'));
        }
        const parsed = parseProjectState(json);
        commitState(() => parsed.state);
        reportOpenIssues(parsed);
        setCloudProject(undefined);
        setSelectedId(null);
        pushToast(tr('เปิดไฟล์โครงการเรียบร้อย', 'Opened project file'), 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'เปิดไฟล์ไม่สำเร็จ', 'error');
      }
    },
    [commitState, pushToast, reportOpenIssues, tr]
  );

  const handlePrintA4 = useCallback(() => {
    if (module === 'roof') flushRoof();
    else flushTruss();
    setActiveTab('report');
    setMobileDrawerOpen(false);
    // The book has to be on screen with its fonts before its page breaks are final
    window.setTimeout(() => void document.fonts.ready.then(() => window.setTimeout(() => window.print(), 250)), 180);
  }, [module, flushRoof, flushTruss]);

  // Keyboard shortcuts (Ctrl+S, Ctrl+Z, Ctrl+Y, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const modKey = e.ctrlKey || e.metaKey;
      if (modKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if (modKey && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        handleUndo();
      } else if (modKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        if (inspectorModalOpen) setInspectorModalOpen(false);
        else if (statusIssuesOpen) setStatusIssuesOpen(false);
        else if (authOpen) setAuthOpen(false);
        else if (cloudOpen) setCloudOpen(false);
        else if (saveAsOpen) setSaveAsOpen(false);
        else if (conflictOpen) setConflictOpen(false);
        else if (newProjectOpen) setNewProjectOpen(false);
        else if (guideOpen) setGuideOpen(false);
        else if (mobileDrawerOpen) setMobileDrawerOpen(false);
        else setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleSave,
    handleUndo,
    handleRedo,
    inspectorModalOpen,
    statusIssuesOpen,
    authOpen,
    cloudOpen,
    saveAsOpen,
    conflictOpen,
    newProjectOpen,
    guideOpen,
    mobileDrawerOpen,
  ]);

  const overrideCount = Object.keys(roofInp.memberOverrides || {}).length;

  // Shared Parameters Form (used in Desktop left sidebar AND Mobile slide-up drawer)
  const renderParamsForm = () =>
    module === 'roof' ? (
      <>
        <div className="sec-heading"><IconSupport /> {tr('1. พิกัดเสา & ข้อมูลโครงการ', '1. Columns & Project')}</div>
        <div style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <label className="btn" style={{ width: '100%' }}>
            <IconImport /> {tr('นำเข้าผังเสา RC-FloorFEM (.json)', 'Import RC Columns (.json)')}
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleImportRcColumns(f);
              }}
            />
          </label>
          {roofInp.importedFromLabel && (
            <div className="list-row" style={{ padding: '5px 8px' }}>
              <span className="with-icon" style={{ fontSize: 10.5, color: 'var(--pass-fg)', fontWeight: 700 }}>
                <IconLock />
                ล็อกพิกัด: {roofInp.importedFromLabel}
              </span>
              <button
                type="button"
                className="btn-sm"
                onClick={() =>
                  updateRoof({
                    planOrigin: undefined,
                    customSupports: undefined,
                    importedFromLabel: undefined,
                  })
                }
              >
                <IconUnlock /> {tr('ปลดล็อก', 'Unlock')}
              </button>
            </div>
          )}
        </div>

        <div className="field-grid">
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('ชื่อโครงการ', 'Project Name')}</label>
            <input
              value={roofInp.projectName || ''}
              onChange={(e) => updateRoof({ projectName: e.target.value })}
            />
          </div>
          <div>
            <label>{tr('รูปทรงหลังคา', 'Roof Shape')}</label>
            <div className="select-icon">
              {createElement(ROOF_SHAPE_ICON[roofInp.roofType])}
              <select
                value={roofInp.roofType}
                onChange={(e) => updateRoof({ roofType: e.target.value as RoofInputs['roofType'] })}
              >
                <option value="hip">ปั้นหยา (Hip)</option>
                <option value="gable">จั่ว (Gable)</option>
                <option value="leanto">เพิงหมาแหงน (Lean-to)</option>
                <option value="manila">มะนิลา (Manila)</option>
                <option value="L">รูปตัว L (L-Shape)</option>
                <option value="T">รูปตัว T (T-Shape)</option>
              </select>
            </div>
          </div>
          <div>
            <label>{tr('วิธีออกแบบ', 'Design Method')}</label>
            <select
              value={roofInp.method}
              onChange={(e) => updateRoof({ method: e.target.value as RoofInputs['method'] })}
            >
              <option value="LRFD">LRFD (AISC 360)</option>
              <option value="ASD">ASD (AISC 360)</option>
            </select>
          </div>
        </div>

        <div className="sec-heading"><IconDimension /> {tr('2. มิติโครงหลังคา 3D', '2. 3D Roof Geometry')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('กว้าง W (ม.)', 'Width W (m)')}</label>
            <NumberInput step="0.5" value={roofInp.W} limits={ROOF_LIMITS.W} onCommit={(v) => updateRoof({ W: v })} />
          </div>
          <div>
            <label>{tr('ยาว L (ม.)', 'Length L (m)')}</label>
            <NumberInput step="0.5" value={roofInp.L} limits={ROOF_LIMITS.L} onCommit={(v) => updateRoof({ L: v })} />
          </div>

          {(roofInp.roofType === 'L' || roofInp.roofType === 'T') && (
            <>
              <div>
                <label>{tr('ปีกกว้าง Wing W (ม.)', 'Wing W (m)')}</label>
                <NumberInput step="0.5" value={roofInp.wingW ?? 4} limits={ROOF_LIMITS.wingW} onCommit={(v) => updateRoof({ wingW: v })} />
              </div>
              <div>
                <label>{tr('ปีกยาว Wing L (ม.)', 'Wing L (m)')}</label>
                <NumberInput step="0.5" value={roofInp.wingL ?? 5} limits={ROOF_LIMITS.wingL} onCommit={(v) => updateRoof({ wingL: v })} />
              </div>
            </>
          )}

          {roofInp.roofType === 'manila' && (
            <div style={{ gridColumn: '1 / -1' }}>
              <label>{tr('สัดส่วนจั่วมะนิลา (%)', 'Manila Gable Ratio (%)')}</label>
              <NumberInput step="5" value={roofInp.manilaRatio ?? 60} limits={ROOF_LIMITS.manilaRatio} onCommit={(v) => updateRoof({ manilaRatio: v })} />
            </div>
          )}

          <div>
            <label>{tr('ความชัน (°)', 'Slope (°)')}</label>
            <NumberInput value={roofInp.slopeDeg} limits={ROOF_LIMITS.slopeDeg} onCommit={(v) => updateRoof({ slopeDeg: v })} />
          </div>
          <div>
            <label>{tr('ชายคา OH (ม.)', 'Overhang (m)')}</label>
            <NumberInput step="0.1" value={roofInp.oh} limits={ROOF_LIMITS.oh} onCommit={(v) => updateRoof({ oh: v })} />
          </div>
          <div>
            <label>{tr('แอดจันทัน (ม.)', 'Rafter Sp (m)')}</label>
            <NumberInput step="0.1" value={roofInp.rafSp} limits={ROOF_LIMITS.rafSp} onCommit={(v) => updateRoof({ rafSp: v })} />
          </div>
          <div>
            <label>{tr('แอดเสา (ม.)', 'Col Sp (m)')}</label>
            <NumberInput step="0.5" value={roofInp.colSp} limits={ROOF_LIMITS.colSp} onCommit={(v) => updateRoof({ colSp: v })} />
          </div>
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={roofInp.enablePurlin}
            onChange={(e) => updateRoof({ enablePurlin: e.target.checked })}
          />
          {tr('แสดงและคำนวณแป 3D (Purlins)', 'Include 3D Purlins')}
        </label>
        {roofInp.enablePurlin && (
          <div className="field-grid">
            <div style={{ gridColumn: '1 / -1' }}>
              <label>{tr('ระยะแอดแป (ม.)', 'Purlin Spacing (m)')}</label>
              <NumberInput step="0.1" value={roofInp.purSp} limits={ROOF_LIMITS.purSp} onCommit={(v) => updateRoof({ purSp: v })} />
            </div>
            <div>
              <label>{tr('Sag rod แปต่อช่วง', 'Purlin sag rods per span')}</label>
              <select value={roofInp.sagRods ?? 0} onChange={(e) => updateRoof({ sagRods: Number(e.target.value) })}>
                <option value={0}>{tr('ไม่มี', 'None')}</option>
                <option value={1}>{tr('1 แถว (กลางช่วง)', '1 row (midspan)')}</option>
                <option value={2}>{tr('2 แถว (ทุก 1/3 ช่วง)', '2 rows (third points)')}</option>
              </select>
            </div>
            <div>
              <label>{tr('ตรวจแปรับลมยก', 'Purlin uplift check')}</label>
              <select
                value={roofInp.purlinUplift ?? 'lb'}
                onChange={(e) => updateRoof({ purlinUplift: e.target.value as 'lb' | 'R' })}
              >
                <option value="lb">{tr('LTB ปีกล่าง (ปลอดภัยกว่า)', 'Bottom flange LTB (safer)')}</option>
                <option value="R">{tr('R-factor (แผ่นยึดสกรู)', 'R-factor (screwed sheeting)')}</option>
              </select>
            </div>
            {((roofInp.sagRods ?? 0) > 0 || roofInp.purlinUplift === 'R') && (
              <div className="support-note" style={{ gridColumn: '1 / -1' }}>
                {roofInp.purlinUplift === 'R'
                  ? tr(
                      'R-factor ใช้ได้เมื่อแผ่นหลังคายิงสกรูทะลุยึดปีกบนของแปตามเงื่อนไข AISI S100 I6.2.1 ห้ามใช้กับแผ่นคลิปล็อกหรือกระเบื้อง',
                      'The R-factor needs through-fastened sheeting that meets AISI S100 I6.2.1. Do not use it for standing-seam sheets or tiles.'
                    )
                  : tr(
                      'หน้างานต้องยึด sag rod ให้ปีกล่างของแปไม่เคลื่อนด้านข้าง ไม่ใช่ยึดเฉพาะปีกบน',
                      'On site the sag rods must hold the bottom flange of the purlin sideways, not only the top flange.'
                    )}
              </div>
            )}
          </div>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={roofInp.diagStrut}
            onChange={(e) => updateRoof({ diagStrut: e.target.checked })}
          />
          {tr('เพิ่มค้ำยันทแยงเสาดั้ง (Diagonal Struts)', 'Add Diagonal Struts')}
        </label>

        <div className="sec-heading"><IconSupport /> {tr('3. จุดรองรับหัวเสา', '3. Column Supports')}</div>
        <SupportPanel
          inp={roofInp}
          model={roofRun.model}
          result={roofRun.result}
          exchange={roofRun.exchange}
          onChange={updateRoof}
        />

        <div className="sec-heading"><IconBolts /> {tr('4. แผ่นเหล็กหัวเสา & โบลต์สมอ', '4. Column-Head Plate & Anchor Rods')}</div>
        <BasePanel roof={roofRun} base={roofInp.base} onChange={(base) => updateRoof({ base })} />

        <div className="sec-heading"><IconLoads /> {tr('5. น้ำหนักบรรทุก & ชั้นคุณภาพเหล็ก', '5. Loads & Steel Grade')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('เกรดเหล็ก', 'Steel Grade')}</label>
            <select
              value={roofInp.steelGrade}
              onChange={(e) => updateRoof({ steelGrade: e.target.value as RoofInputs['steelGrade'] })}
            >
              <option value="SS400">SS400 (Fy 2400)</option>
              <option value="A36">ASTM A36 (Fy 2530)</option>
              <option value="SS490">SS490 (Fy 2800)</option>
              <option value="SM490">SM490 (Fy 3200)</option>
            </select>
          </div>
          <div>
            <label>{tr('รหัสโหลด', 'Load Code')}</label>
            <select
              value={roofInp.loadCode}
              onChange={(e) => updateRoof({ loadCode: e.target.value as RoofInputs['loadCode'] })}
            >
              <option value="thai2566">กฎกระทรวง 2566</option>
              <option value="aisc">ASCE 7 / AISC</option>
              <option value="both">ทั้งสองมาตรฐาน</option>
            </select>
          </div>
          <div>
            <label>DL มุง (kg/m²)</label>
            <NumberInput value={roofInp.dlRoof} limits={ROOF_LIMITS.dlRoof} onCommit={(v) => updateRoof({ dlRoof: v })} />
          </div>
          <div>
            <label>DL ฝ้า (kg/m²)</label>
            <NumberInput value={roofInp.dlCeil} limits={ROOF_LIMITS.dlCeil} onCommit={(v) => updateRoof({ dlCeil: v })} />
          </div>
          <div>
            <label>Lr จร (kg/m²)</label>
            <NumberInput value={roofInp.ll} limits={ROOF_LIMITS.ll} onCommit={(v) => updateRoof({ ll: v })} />
          </div>
          <div>
            <label>WL ลม (kg/m²)</label>
            <NumberInput value={roofInp.wl} limits={ROOF_LIMITS.wl} onCommit={(v) => updateRoof({ wl: v })} />
          </div>
          <div>
            <label>{tr('ความสูงชายคาจากพื้น (ม.)', 'Eave height above ground (m)')}</label>
            <NumberInput step="0.5" value={roofInp.eaveH ?? 4} limits={ROOF_LIMITS.eaveH} onCommit={(v) => updateRoof({ eaveH: v })} />
          </div>
          <div>
            <label>{tr('สภาพพื้นที่รับลม', 'Wind terrain')}</label>
            <select value={roofInp.terrain ?? 'urban'} onChange={(e) => updateRoof({ terrain: e.target.value as 'urban' | 'open' })}>
              <option value="urban">{tr('ในเมือง', 'Urban')}</option>
              <option value="open">{tr('ที่โล่ง / ชายทะเล', 'Open terrain / coast')}</option>
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('การกระจายแรงลม', 'Wind distribution')}</label>
            <select
              value={roofInp.windByFace === false ? 'uniform' : 'face'}
              onChange={(e) => updateRoof({ windByFace: e.target.value === 'face' })}
            >
              <option value="face">{tr('แยกผืนตามทิศลม + ลมเท่ากันทุกผืน', 'By slope and direction + uniform')}</option>
              <option value="uniform">{tr('ลมเท่ากันทุกผืนอย่างเดียว', 'Uniform only')}</option>
            </select>
          </div>
        </div>

        {getLoadWarnings(roofInp).map((w) => (
          <div key={w.field} className="warn-box" role="alert" style={{ marginBottom: 6, fontSize: 11 }}>
            {tr(w.th, w.en)}{' '}
            <button type="button" className="btn btn-sm" onClick={() => updateRoof({ [w.field]: w.min })}>
              {tr(`ใช้ ${w.min}`, `Use ${w.min}`)}
            </button>
          </div>
        ))}
        {roofInp.loadCode !== 'thai2566' && (
          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginBottom: 6 }}>
            {roofInp.loadCode === 'aisc'
              ? tr('WL ใช้เป็นแรงลมระดับกำลัง (strength-level) ตาม ASCE 7', 'WL is taken as strength-level wind per ASCE 7')
              : tr('WL ใช้เป็นแรงลมระดับใช้งานตามกฎกระทรวง ชุด ASCE 7 คูณ 1.6 ให้แล้ว', 'WL is taken as service-level wind; the ASCE 7 set applies 1.6 automatically')}
          </div>
        )}

        <div className="sec-heading"><IconSection /> {tr('6. หน้าตัดเหล็กรูปพรรณ', '6. Steel Sections')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(
            [
              ['eave', tr('อะเส / คานรับหลังคา (Eave)', 'Eave Beam')],
              ['rafter', tr('จันทัน (Rafter)', 'Rafter')],
              ['ridge', tr('อกไก่ (Ridge)', 'Ridge')],
              ['king', tr('เสาดั้ง (King Post)', 'King Post')],
              ['hip', tr('ตะเฆ้สัน (Hip)', 'Hip Rafter')],
              ['valley', tr('ตะเฆ้ราง (Valley)', 'Valley Rafter')],
              ['purlin', tr('แปหลังคา (Purlin)', 'Purlin')],
            ] as const
          ).map(([grp, lbl]) => (
            <div key={grp}>
              <label>{lbl}</label>
              <select
                value={roofInp.sections[grp]}
                onChange={(e) =>
                  updateRoof((prev) => ({
                    ...prev,
                    sections: { ...prev.sections, [grp]: e.target.value },
                  }))
                }
              >
                {SECTIONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.w} kg/m)
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>

        {overrideCount > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 8, width: '100%' }}
            onClick={() => updateRoof({ memberOverrides: {} })}
          >
            {tr(`ล้างการเปลี่ยนหน้าตัดรายชิ้น (${overrideCount})`, `Clear ${overrideCount} member overrides`)}
          </button>
        )}
      </>
    ) : (
      <>
        <div className="sec-heading"><IconTruss /> {tr('1. รูปแบบโครงถัก & โหมด FEM', '1. Truss Geometry')}</div>
        <div className="field-grid">
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('ชื่อโครงการ', 'Project Name')}</label>
            <input
              value={trussInp.projectName || ''}
              onChange={(e) => updateTruss({ projectName: e.target.value })}
            />
          </div>
          <div>
            <label>{tr('รูปแบบโครงถัก', 'Truss Type')}</label>
            <div className="select-icon">
              {createElement(TRUSS_TYPE_ICON[trussInp.type])}
              <select
                value={trussInp.type}
                onChange={(e) => updateTruss({ type: e.target.value as TrussInputs['type'] })}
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
          </div>
          <div>
            <label>{tr('โหมดวิเคราะห์', 'Analysis Mode')}</label>
            <select
              value={trussInp.modelMode}
              onChange={(e) => updateTruss({ modelMode: e.target.value as TrussInputs['modelMode'] })}
            >
              <option value="frame">Frame (มีโมเมนต์คอร์ด)</option>
              <option value="truss">Pin-Jointed Truss</option>
            </select>
          </div>
          <div>
            <label>{tr('จุดรองรับ', 'Support')}</label>
            <select
              value={trussInp.support}
              onChange={(e) => updateTruss({ support: e.target.value as TrussInputs['support'] })}
            >
              <option value="pin-roller">Pin - Roller</option>
              <option value="pin-pin">Pin - Pin</option>
            </select>
          </div>
          <div>
            <label>{tr('วิธีออกแบบ', 'Method')}</label>
            <select
              value={trussInp.method}
              onChange={(e) => updateTruss({ method: e.target.value as TrussInputs['method'] })}
            >
              <option value="LRFD">LRFD</option>
              <option value="ASD">ASD</option>
            </select>
          </div>
          <div>
            <label>Span (ม.)</label>
            <NumberInput step="1" value={trussInp.span} limits={TRUSS_LIMITS.span} onCommit={(v) => updateTruss({ span: v })} />
          </div>
          <div>
            <label>Rise (ม.)</label>
            <NumberInput step="0.2" value={trussInp.rise} limits={TRUSS_LIMITS.rise} onCommit={(v) => updateTruss({ rise: v })} />
          </div>
          <div>
            <label>{tr('จำนวนช่อง Panels', 'Panels')}</label>
            <NumberInput step="2" value={trussInp.panels} limits={TRUSS_LIMITS.panels} onCommit={(v) => updateTruss({ panels: v })} />
          </div>
          <div>
            <label>{tr('ชายคา OH (ม.)', 'Overhang (m)')}</label>
            <NumberInput step="0.1" value={trussInp.oh} limits={TRUSS_LIMITS.oh} onCommit={(v) => updateTruss({ oh: v })} />
          </div>
          <div>
            <label>{tr('ระยะห่างช่วง (ม.)', 'Bay Spacing (m)')}</label>
            <NumberInput step="0.5" value={trussInp.spacing} limits={TRUSS_LIMITS.spacing} onCommit={(v) => updateTruss({ spacing: v })} />
          </div>
          <div>
            <label>{tr('จำนวนโครง (Bays)', 'No. of Trusses')}</label>
            <NumberInput value={trussInp.nBays} limits={TRUSS_LIMITS.nBays} onCommit={(v) => updateTruss({ nBays: v })} />
          </div>
        </div>

        <div className="sec-heading"><IconLoads /> {tr('2. น้ำหนักบรรทุก & ชั้นคุณภาพเหล็ก', '2. Loads & Grade')}</div>
        <div className="field-grid">
          <div>
            <label>{tr('เกรดเหล็ก', 'Steel Grade')}</label>
            <select
              value={trussInp.steelGrade}
              onChange={(e) => updateTruss({ steelGrade: e.target.value as TrussInputs['steelGrade'] })}
            >
              <option value="SS400">SS400</option>
              <option value="A36">ASTM A36</option>
              <option value="SS490">SS490</option>
              <option value="SM490">SM490</option>
            </select>
          </div>
          <div>
            <label>DL มุง (kg/m²)</label>
            <NumberInput value={trussInp.dlRoof} limits={TRUSS_LIMITS.dlRoof} onCommit={(v) => updateTruss({ dlRoof: v })} />
          </div>
          <div>
            <label>DL ฝ้า (kg/m²)</label>
            <NumberInput value={trussInp.dlCeil} limits={TRUSS_LIMITS.dlCeil} onCommit={(v) => updateTruss({ dlCeil: v })} />
          </div>
          <div>
            <label>Lr จร (kg/m²)</label>
            <NumberInput value={trussInp.ll} limits={TRUSS_LIMITS.ll} onCommit={(v) => updateTruss({ ll: v })} />
          </div>
          <div>
            <label>WL ลม (kg/m²)</label>
            <NumberInput value={trussInp.wl} limits={TRUSS_LIMITS.wl} onCommit={(v) => updateTruss({ wl: v })} />
          </div>
          <div>
            <label>{tr('ความสูงชายคาจากพื้น (ม.)', 'Eave height above ground (m)')}</label>
            <NumberInput step="0.5" value={trussInp.eaveH ?? 4} limits={TRUSS_LIMITS.eaveH} onCommit={(v) => updateTruss({ eaveH: v })} />
          </div>
          <div>
            <label>{tr('สภาพพื้นที่รับลม', 'Wind terrain')}</label>
            <select value={trussInp.terrain ?? 'urban'} onChange={(e) => updateTruss({ terrain: e.target.value as 'urban' | 'open' })}>
              <option value="urban">{tr('ในเมือง', 'Urban')}</option>
              <option value="open">{tr('ที่โล่ง / ชายทะเล', 'Open terrain / coast')}</option>
            </select>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label>{tr('การกระจายแรงลม', 'Wind distribution')}</label>
            <select
              value={trussInp.windByFace === false ? 'uniform' : 'face'}
              onChange={(e) => updateTruss({ windByFace: e.target.value === 'face' })}
            >
              <option value="face">{tr('แยกผืนตามทิศลม + ลมเท่ากันทุกผืน', 'By slope and direction + uniform')}</option>
              <option value="uniform">{tr('ลมเท่ากันทุกผืนอย่างเดียว', 'Uniform only')}</option>
            </select>
          </div>
          <div>
            <label>{tr('Point ล่าง (kg)', 'Bottom Pt (kg)')}</label>
            <NumberInput value={trussInp.ptBot} limits={TRUSS_LIMITS.ptBot} onCommit={(v) => updateTruss({ ptBot: v })} />
          </div>
        </div>
        <div style={{ marginBottom: 6 }}>
          <label>{tr('ระยะค้ำข้างคอร์ดล่าง (ม., 0 = ไม่มีค้ำ)', 'Bottom chord brace spacing (m, 0 = none)')}</label>
          <NumberInput step="0.5" value={trussInp.bcBraceM ?? 0} limits={TRUSS_LIMITS.bcBraceM} onCommit={(v) => updateTruss({ bcBraceM: v })} />
          <div className="support-note">
            {tr(
              'ลมยกทำให้คอร์ดล่างรับแรงอัด หน้างานต้องมีค้ำข้างไม่ห่างกว่าค่านี้',
              'Wind uplift puts the bottom chord in compression. Lateral braces on site must not be further apart than this.'
            )}
          </div>
        </div>

        {getLoadWarnings(trussInp).map((w) => (
          <div key={w.field} className="warn-box" role="alert" style={{ marginBottom: 6, fontSize: 11 }}>
            {tr(w.th, w.en)}{' '}
            <button type="button" className="btn btn-sm" onClick={() => updateTruss({ [w.field]: w.min })}>
              {tr(`ใช้ ${w.min}`, `Use ${w.min}`)}
            </button>
          </div>
        ))}

        <div className="sec-heading"><IconBolts /> {tr('3. แผ่นเหล็กหัวเสา & โบลต์สมอ', '3. Column-Head Plate & Anchor Rods')}</div>
        <BasePanel truss={trussRun} base={trussInp.base} onChange={(base) => updateTruss({ base })} />

        <div className="sec-heading"><IconSection /> {tr('4. หน้าตัดเหล็กรูปพรรณโครงถัก', '4. Truss Sections')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(
            [
              ['tc', tr('คอร์ดบน (Top Chord)', 'Top Chord')],
              ['bc', tr('คอร์ดล่าง (Bottom Chord)', 'Bottom Chord')],
              ['vt', tr('แนวดิ่ง (Vertical)', 'Vertical')],
              ['dg', tr('แนวทแยง (Diagonal)', 'Diagonal')],
            ] as const
          ).map(([grp, lbl]) => (
            <div key={grp}>
              <label>{lbl}</label>
              <select
                value={trussInp.sections[grp]}
                onChange={(e) =>
                  updateTruss((prev) => ({
                    ...prev,
                    sections: { ...prev.sections, [grp]: e.target.value },
                  }))
                }
              >
                {SECTIONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.w} kg/m)
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </>
    );

  return (
    <div className="app-shell">
      <TopBar
        projectName={activeProjectName}
        module={module}
        theme={theme}
        member={member}
        canUndo={canUndo}
        canRedo={canRedo}
        saveState={saveState}
        status={statusSummary}
        busy={busy || optimizing}
        onChangeModule={handleChangeModule}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSave={handleSave}
        onSaveAs={() => (member ? setSaveAsOpen(true) : setAuthOpen(true))}
        onNewProject={() => setNewProjectOpen(true)}
        onOpenCloud={() => setCloudOpen(true)}
        onOpenAuth={() => setAuthOpen(true)}
        onAutoOptimize={() => void handleAutoOptimize()}
        onOpenStatusIssues={() => setStatusIssuesOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onExportReactions={handleExportReactions}
        onImportRcColumns={(f) => void handleImportRcColumns(f)}
        onExportDXF={handleExportDXF}
        onExportIFC={handleExportIFC}
        onExportCSV={handleExportCSV}
        onExportProjectJSON={handleExportProjectJSON}
        onImportProjectJSON={(f) => void handleImportProjectJSON(f)}
        onPrintA4={handlePrintA4}
      />

      {/* Desktop View Tabs Strip */}
      {!isMobile && (
        <div className="view-tabs-bar no-print">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: '100%' }}>
            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setParamsCollapsed((v) => !v)}
              title={paramsCollapsed ? tr('แสดงแถบพารามิเตอร์', 'Show parameters') : tr('ซ่อนแถบพารามิเตอร์', 'Hide parameters')}
            >
              {paramsCollapsed ? <IconSidebarShow /> : <IconSidebarHide />}
            </button>
            <nav className="tab-nav">
              <button type="button" className={`cad-tab ${activeTab === '3d' ? 'active' : ''}`} onClick={() => setActiveTab('3d')}>
                <Icon3D /> 1. 3D FEM
              </button>
              <button type="button" className={`cad-tab ${activeTab === '2d' ? 'active' : ''}`} onClick={() => setActiveTab('2d')}>
                <IconPlan /> {tr('2. แปลน 2D & แรงปฏิกิริยา', '2. 2D Plan & Reactions')}
              </button>
              <button type="button" className={`cad-tab ${activeTab === 'report' ? 'active' : ''}`} onClick={() => setActiveTab('report')}>
                <IconReport /> {tr('3. รายการคำนวณ (A4)', '3. Calculation Report (A4)')}
              </button>
              <button type="button" className={`cad-tab ${activeTab === 'boq' ? 'active' : ''}`} onClick={() => setActiveTab('boq')}>
                <IconBoq /> {tr('4. BOQ, Auto-Pass & DXF/IFC', '4. BOQ, Optimize & DXF/IFC')}
              </button>
            </nav>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
            {activeProjectName} · {module === 'roof' ? `${roofRun.model.elems.length} members` : `${trussRun.model.members.length}×${trussInp.nBays} members`}
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <div className={`workspace ${paramsCollapsed && !isMobile ? 'params-collapsed' : ''}`}>
        {/* Desktop Left Parameters Panel */}
        {!isMobile && !paramsCollapsed && (
          <aside className="card card-scroll no-print">{renderParamsForm()}</aside>
        )}

        {/* Center Viewport / Report / BOQ */}
        <main className={`card card-center ${activeTab === 'boq' ? 'padded' : ''}`} aria-busy={busy || optimizing}>
          {(busy || optimizing) && (
            <div className="busy-chip" role="status">
              {optimizing ? tr('กำลังหาหน้าตัดที่เหมาะสม…', 'Finding sections…') : tr('กำลังคำนวณ…', 'Calculating…')}
            </div>
          )}
          {!activeStability.isStable && (
            <div className="warn-box" style={{ margin: 8 }}>
              <IconWarning style={{ verticalAlign: 'middle', marginRight: 6 }} />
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>
                  {tr('ตารางปริมาณเหล็กรูปพรรณ (BOQ ตัดจริงรายท่อน) & CAD/BIM', 'Steel BOQ (cut per piece) & CAD/BIM')}
                </h3>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm" onClick={handleExportCSV}>
                    <IconSpreadsheet /> CSV
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => handleExportDXF(false)}>
                    <IconDrawing /> 2D DXF
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => handleExportDXF(true)}>
                    <IconViewIso /> 3D DXF
                  </button>
                  <button type="button" className="btn btn-sm" onClick={handleExportIFC}>
                    <IconBim /> IFC4 BIM
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={handleExportReactions}>
                    <IconReaction /> RC-FloorFEM JSON
                  </button>
                </div>
              </div>

              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label"><IconDimension /> {tr('ความยาวสุทธิ', 'Net Length')}</div>
                  <div className="kpi-val">{activeBoq.totalNetLengthM.toFixed(1)} ม.</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label"><IconBars /> {tr('จำนวนเหล็ก (6 ม.)', '6m Bars')}</div>
                  <div className="kpi-val">{activeBoq.totalBars6m} เส้น</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label"><IconWeight /> {tr('น้ำหนักที่ต้องซื้อ', 'Weight to buy')}</div>
                  <div className="kpi-val">{activeBoq.totalWeightKg.toFixed(0)} kg</div>
                  <div className="kpi-label">{tr('เศษเหลือ', 'Offcuts')} {activeBoq.wastePct.toFixed(1)}%</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label"><IconMoney /> {tr('งบค่าเหล็กประมาณการ', 'Est. Steel Cost')}</div>
                  <div className="kpi-val">฿{Math.round(activeBoq.totalCostThb).toLocaleString()}</div>
                </div>
              </div>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{tr('หน้าตัดเหล็ก', 'Section')}</th>
                      <th>{tr('กลุ่มใช้งาน', 'Groups')}</th>
                      <th className="num">{tr('ยาวสุทธิ (ม.)', 'Net (m)')}</th>
                      <th className="num">{tr('จำนวนท่อน', 'Pieces')}</th>
                      <th className="num">{tr('จำนวน (เส้น)', 'Bars (6m)')}</th>
                      <th className="num">{tr('เศษ (%)', 'Offcut (%)')}</th>
                      <th className="num">{tr('น้ำหนักซื้อ (kg)', 'Weight to buy (kg)')}</th>
                      <th className="num">{tr('ราคา (บาท)', 'Cost (THB)')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeBoq.rows.map((r) => (
                      <tr key={r.sec.id}>
                        <td><strong>{r.sec.name}</strong></td>
                        <td>{r.groups.join(', ')}</td>
                        <td className="num">{r.netLengthM.toFixed(2)}</td>
                        <td className="num">{r.pieces}</td>
                        <td className="num">{r.bars6m}</td>
                        <td className="num">{r.wastePct.toFixed(1)}</td>
                        <td className="num">{r.weightKg.toFixed(1)}</td>
                        <td className="num">{Math.round(r.estCostThb).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="support-note">
                {tr(
                  'ตัดจากเหล็กเส้นละ 6 ม. ตามความยาวแนวศูนย์กลางของแต่ละท่อน ราคาคิดจากเหล็กที่ซื้อเต็มเส้น ยังไม่รวมแผ่นเหล็ก โบลต์ ลวดเชื่อม และค่าแรง',
                  'Cut from 6 m bars by the centreline length of each piece. The cost is for whole bars, without plates, rods, welding or labour.'
                )}
              </div>
              <details className="cut-plan">
                <summary>{tr('แผนการตัดเหล็กต่อเส้น', 'Cutting plan per bar')}</summary>
                {activeBoq.rows.map((r) => (
                  <div key={r.sec.id} className="support-note">
                    <strong>{r.sec.name}</strong>{r.splices > 0 && ` · ${tr(`ต่อเหล็กกลางช่วง ${r.splices} จุด`, `${r.splices} splices inside a span`)}`}:{' '}
                    {r.plan.map((p) => `${p.count} × [${p.cuts.map((c) => c.toFixed(2)).join(' + ')}]`).join(', ')}
                  </div>
                ))}
              </details>

              {/* Truss Auto-Optimize Recommendation Panel */}
              {module === 'truss' && (
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <strong style={{ fontSize: 13 }}>
                      {tr('คำแนะนำปรับหน้าตัดประหยัดและผ่านเกณฑ์ (Truss Auto-Optimize)', 'Truss Section Optimization Recommendations')}
                    </strong>
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleAutoOptimize()}
                  disabled={optimizing}>
                      <IconAuto /> {tr('ใช้หน้าตัดแนะนำทั้งหมด', 'Apply All Recommended')}
                    </button>
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>{tr('กลุ่ม', 'Group')}</th>
                          <th>{tr('หน้าตัดปัจจุบัน', 'Current')}</th>
                          <th className="num">D/C</th>
                          <th>{tr('หน้าตัดแนะนำ', 'Recommended')}</th>
                          <th className="num">{tr('D/C ใหม่', 'New D/C')}</th>
                          <th className="num">{tr('ส่วนต่าง (kg)', 'Weight Δ')}</th>
                          <th>{tr('สถานะ', 'Status')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trussRun.recs.map((rec) => (
                          <tr key={rec.group}>
                            <td><strong>{rec.group.toUpperCase()}</strong></td>
                            <td>{rec.curSec.id}</td>
                            <td className="num">{rec.worstDC.toFixed(2)}</td>
                            <td><strong>{rec.bestSec.id}</strong></td>
                            <td className="num">{rec.bestDC.toFixed(2)}</td>
                            <td className="num" style={{ color: rec.diffKg < 0 ? 'var(--pass-fg)' : rec.diffKg > 0 ? 'var(--warn-fg)' : undefined }}>
                              {rec.diffKg > 0 ? '+' : ''}{rec.diffKg.toFixed(1)}
                            </td>
                            <td>
                              <span className={rec.status === 'fail' ? 'badge-fail' : rec.status === 'over' ? 'badge-warn' : 'badge-pass'}>
                                {rec.status === 'fail' ? 'UPGRADE' : rec.status === 'over' ? 'SAVE' : 'OPTIMAL'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mobile Selected Member Floating Pill */}
          {isMobile && (activeTab === '3d' || activeTab === '2d') && (selectedRoofElem || selectedTrussMem) && (
            <div className="mobile-sel-pill no-print">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 12 }}>
                  {(selectedRoofElem || selectedTrussMem)!.id} · {(selectedRoofElem || selectedTrussMem)!.secId}
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  D/C {(selectedRoofElem || selectedTrussMem)!.dc.toFixed(2)} · {(selectedRoofElem || selectedTrussMem)!.chk.compact}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setInspectorModalOpen(true)}>
                  <IconInspect /> {tr('ตรวจ AISC', 'Inspect')}
                </button>
                <button type="button" className="btn btn-sm btn-icon" onClick={() => setSelectedId(null)} aria-label={tr('ปิด', 'Close')}>
                  <IconClose />
                </button>
              </div>
            </div>
          )}
        </main>

        {/* Desktop Right Live Inspector Sidebar */}
        {!isMobile && (
          <aside className="card card-scroll workspace-inspector no-print">
            <h3 style={{ margin: '0 0 8px 0', fontSize: 12.5 }}>
              {tr('สรุปผล & ตรวจสอบชิ้นส่วน', 'Summary & Inspector')}
            </h3>
            <div className="kpi-row" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <div className="kpi">
                <div className="kpi-label"><IconSupport /> {tr('เสถียรภาพ', 'Stability')}</div>
                <div
                  className="kpi-val"
                  style={{ fontSize: 12.5, color: activeStability.isStable ? 'var(--pass-fg)' : 'var(--fail-fg)' }}
                >
                  {activeStability.isStable ? (
                    'Stable'
                  ) : (
                    'Unstable'
                  )}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label"><IconRatio /> Max D/C</div>
                <div
                  className="kpi-val"
                  style={{ color: statusSummary.allOk ? 'var(--pass-fg)' : 'var(--fail-fg)' }}
                >
                  {statusSummary.maxDC.toFixed(2)}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label"><IconWeight /> {tr('น้ำหนักเหล็ก', 'Steel Wt')}</div>
                <div className="kpi-val" style={{ fontSize: 13.5 }}>
                  {activeExchange.totals.totalSteelWeightKg.toFixed(0)} kg
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label"><IconReaction /> {tr('แรงหัวเสา SLS', 'SLS Load')}</div>
                <div className="kpi-val" style={{ fontSize: 13.5 }}>
                  {activeExchange.totals.totalServiceDownKgf.toFixed(0)} kg
                </div>
              </div>
            </div>

            {!statusSummary.allOk && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ width: '100%', marginBottom: 10 }}
                onClick={() => void handleAutoOptimize()}
                  disabled={optimizing}
              >
                <IconAuto /> {tr('Auto-Pass ปรับหน้าตัดให้ผ่าน', 'Auto-Pass Optimize')}
              </button>
            )}

            {selectedRoofElem ? (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong>{selectedRoofElem.id} ({selectedRoofElem.group})</strong>
                  <span className={selectedRoofElem.pass ? 'badge-pass' : 'badge-fail'}>
                    D/C {selectedRoofElem.dc.toFixed(2)}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div>{tr('หน้าตัด', 'Section')}: <strong>{selectedRoofElem.secId}</strong></div>
                  <div>Compact: <strong>{selectedRoofElem.chk.compact}</strong> (Mn/Mp {selectedRoofElem.chk.MnLTBReduction.toFixed(2)})</div>
                  <div>Pu = <strong>{selectedRoofElem.forces.Pu.toFixed(0)} kgf</strong> · Mux = <strong>{selectedRoofElem.forces.Mux.toFixed(1)} kg-m</strong></div>
                  <div>{tr('แอ่นตัว', 'Defl')}: <strong>{selectedRoofElem.chk.deflCm.toFixed(2)} / {selectedRoofElem.chk.deflAllowCm.toFixed(2)} ซม.</strong></div>
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{selectedRoofElem.chk.reason}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ width: '100%', marginTop: 8 }}
                  onClick={() => setInspectorModalOpen(true)}
                >
                  <IconInspect /> {tr('รายละเอียด AISC 360 / เปลี่ยนหน้าตัด', 'Full AISC Details / Override')}
                </button>
              </div>
            ) : selectedTrussMem ? (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <strong>{selectedTrussMem.id} ({selectedTrussMem.group})</strong>
                  <span className={selectedTrussMem.pass ? 'badge-pass' : 'badge-fail'}>
                    D/C {selectedTrussMem.dc.toFixed(2)}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div>{tr('หน้าตัด', 'Section')}: <strong>{selectedTrussMem.secId}</strong></div>
                  <div>P = <strong>{selectedTrussMem.P.toFixed(0)} kgf</strong> · M = <strong>{selectedTrussMem.M.toFixed(1)} kg-m</strong></div>
                  <div>KL/r = <strong>{selectedTrussMem.chk.KLr.toFixed(0)}</strong></div>
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{selectedTrussMem.chk.reason}</div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ width: '100%', marginTop: 8 }}
                  onClick={() => setInspectorModalOpen(true)}
                >
                  <IconInspect /> {tr('รายละเอียด AISC 360', 'Full AISC Details')}
                </button>
              </div>
            ) : (
              <div className="inspector-empty">
                <IconPick size={24} />
                {tr(
                  'คลิกที่ชิ้นส่วนเหล็กในมุมมอง 3D หรือ 2D เพื่อตรวจค่า AISC 360-22 (LTB, Compactness, Deflection) หรือเปลี่ยนหน้าตัดรายชิ้น',
                  'Click any steel member in 3D or 2D to inspect AISC 360-22 checks or override its section.'
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Desktop Bottom StatusBar */}
      {!isMobile && (
        <footer className="statusbar no-print">
          <div className="statusbar-group">
            <span><strong>GO SteelRoof &amp; Truss</strong> {APP_VERSION}</span>
            <span>AISC 360-22 ({module === 'roof' ? roofInp.method : trussInp.method})</span>
            <span>
              {module === 'roof'
                ? `${roofRun.model.nodes.length} nodes · ${roofRun.model.elems.length} members · ${roofRun.model.supports.length} supports`
                : `${trussRun.model.nodes.length} nodes · ${trussRun.model.members.length} members × ${trussInp.nBays} bays`}
            </span>
          </div>
          <div className="statusbar-group">
            <span className="with-icon">
              {saveState === 'saved' ? <IconCloud /> : saveState === 'saving' ? <IconCloudUpload /> : <IconSave />}
              {saveState === 'saved'
                ? tr('บันทึกบนคลาวด์แล้ว', 'Saved to cloud')
                : saveState === 'saving'
                ? tr('กำลังบันทึก...', 'Saving...')
                : saveState === 'dirty'
                ? tr('มีการแก้ไข (ยังไม่บันทึกคลาวด์)', 'Unsaved changes (local autosaved)')
                : tr('บันทึกอัตโนมัติในเครื่อง', 'Autosaved locally')}
            </span>
          </div>
        </footer>
      )}

      {/* Mobile Parameter Slide-up Sheet */}
      {isMobile && mobileDrawerOpen && (
        <div className="mobile-drawer-backdrop no-print" onClick={() => setMobileDrawerOpen(false)}>
          <div className="mobile-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <IconParams />
                <strong>{module === 'roof' ? tr('ตั้งค่าโครงหลังคา 3D', '3D Roof Parameters') : tr('ตั้งค่าโครงถัก Truss', 'Truss Parameters')}</strong>
              </div>
              <button type="button" className="btn btn-sm btn-icon" onClick={() => setMobileDrawerOpen(false)} aria-label={tr('ปิด', 'Close')}>
                <IconClose />
              </button>
            </div>
            <div className="mobile-drawer-body">{renderParamsForm()}</div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      {isMobile && (
        <BottomNav
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          drawerOpen={mobileDrawerOpen}
          onToggleDrawer={() => setMobileDrawerOpen((v) => !v)}
        />
      )}

      {/* Suite Modals */}
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => {
          setMember(u);
          pushToast(tr(`ยินดีต้อนรับ ${u.fullName || u.email}`, `Welcome ${u.fullName || u.email}`), 'success');
        }}
      />

      <CloudProjectsModal
        open={cloudOpen}
        user={member}
        onClose={() => setCloudOpen(false)}
        onLoadProject={handleLoadCloudProject}
        onSaveCurrent={() => {
          setCloudOpen(false);
          handleSave();
        }}
        onDeleted={(id) => {
          if (cloudProject?.id !== id) return;
          setCloudProject(undefined);
          setSaveState('local');
        }}
        onLogout={() => {
          setMember(null);
          setCloudProject(undefined);
          setSaveState('local');
          pushToast(tr('ออกจากระบบแล้ว', 'Signed out'), 'info');
        }}
      />

      <SaveProjectDialog
        open={saveAsOpen}
        initialName={activeProjectName}
        saving={saveState === 'saving'}
        onSave={(name) => void performCloudSave(name, 'new')}
        onClose={() => setSaveAsOpen(false)}
      />

      <SaveConflictDialog
        open={conflictOpen}
        name={activeProjectName}
        onClose={() => setConflictOpen(false)}
        onOverwrite={() => {
          setConflictOpen(false);
          void performCloudSave(activeProjectName, 'overwrite');
        }}
        onSaveAsNew={() => {
          setConflictOpen(false);
          setSaveAsOpen(true);
        }}
      />

      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        onCreate={(opts) => {
          commitState((s) => ({
            ...s,
            projectId: newProjectId(),
            module: opts.module,
            roofInp:
              opts.module === 'roof'
                ? {
                    ...INITIAL_ROOF,
                    projectName: opts.projectName,
                    engineer: opts.engineer,
                    licenseNo: opts.licenseNo,
                    roofType: opts.roofType,
                    W: opts.W,
                    L: opts.L,
                  }
                : s.roofInp,
            trussInp:
              opts.module === 'truss'
                ? {
                    ...INITIAL_TRUSS,
                    projectName: opts.projectName,
                    engineer: opts.engineer,
                    licenseNo: opts.licenseNo,
                    type: opts.trussType,
                    span: opts.span,
                  }
                : s.trussInp,
          }));
          setCloudProject(undefined);
          setSelectedId(null);
          setActiveTab('3d');
          pushToast(tr(`สร้างโครงการ "${opts.projectName}" แล้ว`, `Created "${opts.projectName}"`), 'success');
        }}
      />

      <StatusIssuesModal
        open={statusIssuesOpen}
        module={module}
        roofElems={roofRun.result.elemResults}
        trussMems={trussRun.result.memberResults}
        stabilityWarnings={activeWarnings}
        onClose={() => setStatusIssuesOpen(false)}
        onSelectMember={(id) => {
          setSelectedId(id);
          setActiveTab('3d');
          setInspectorModalOpen(true);
        }}
        onAutoOptimize={() => void handleAutoOptimize()}
      />

      <MemberInspectorModal
        open={inspectorModalOpen}
        roofElem={selectedRoofElem}
        trussMem={selectedTrussMem}
        onOverrideRoofSection={(id, secId) => {
          const key = roofRun.model.elems.find((e) => e.id === id)?.key;
          if (!key) return;
          updateRoof((prev) => ({
            ...prev,
            memberOverrides: { ...(prev.memberOverrides || {}), [key]: secId },
          }));
          pushToast(tr(`เปลี่ยนหน้าตัด ${id} → ${secId}`, `Overrode ${id} -> ${secId}`), 'info');
        }}
        onClose={() => setInspectorModalOpen(false)}
      />

      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
