import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Icon3D, IconAuto, IconBars, IconBim, IconBoq, IconClose, IconCloud, IconCloudUpload, IconDimension, IconDrawing, IconInspect, IconMoney, IconParams, IconPick,
  IconPlan, IconRatio, IconReaction, IconReport, IconSave, IconSheets, IconSidebarHide, IconSidebarShow, IconSketch, IconSketchUp, IconSpreadsheet, IconSupport, IconViewIso,
  IconWarning, IconWeight,
} from './components/icons';
import { BottomNav, type ActiveTab } from './components/BottomNav';
import ParamsForm from './components/ParamsForm';
import PlanCanvas2D from './components/PlanCanvas2D';
import RoofSketch from './components/RoofSketch';
import StepPanel, { type ExportActions } from './components/StepPanel';
import {
  CloudProjectsModal,
  GuideModal,
  MemberInspectorModal,
  NewProjectModal,
  SaveConflictDialog,
  SaveProjectDialog,
  StatusIssuesModal,
} from './components/SuiteModals';
import { ToastStack } from './components/Toast';
import { TopBar } from './components/TopBar';
import WorkflowBar, { STEP_NAME } from './components/WorkflowBar';
import { runInBackground } from './engine/analysisClient';
import { buildBoqCSV } from './engine/boqEngine';
import { buildRoofDXF, buildTrussDXF } from './engine/dxfExporter';
import { buildRoofModel } from './engine/fem3dSolver';
import { generateSteelIFC4 } from './engine/ifcExporter';
import { parseRcTopColumnsJSON, roofOnColumns } from './engine/rcColumnsImport';
import { getLoadWarnings } from './engine/loadLimits';
import { reshapeRoof } from './engine/roofSketch';
import {
  estimateRoofMembers,
  INITIAL_ROOF,
  INITIAL_TRUSS,
  MAX_ROOF_MEMBERS,
  newProjectId,
  parseProjectState,
  ROOF_LIMITS,
  type ParsedProject,
} from './engine/projectSchema';
import { generateSkp } from './engine/skpExporter';
import { GROUP_INFO, recGroup, roofPieces, trussParts, trussPieces } from './engine/steelPieces';
import { isInputStep, loadSteps, modelStamp, saveSteps, stepAfter, STEPS, stepStates, type DoneSteps, type StepId } from './engine/workflow';
import { designRoofBase, designTrussBase, proposeBase } from './engine/baseConnection';
import { useAnalysis } from './hooks/useAnalysis';
import { useIsMobile } from './hooks/useIsMobile';
import { AuthModal, PasswordModal } from './components/AccountModals';
import { downloadFile } from './components/download';
import { authLinkProblem } from './services/passwordPolicy';
import { useI18n } from './i18n/I18nContext';
import {
  getCurrentMember,
  onMemberAuthChange,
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
import { firstWindow, RELEASE_NOTES, SEEN_RELEASE_KEY, SEEN_START_KEY } from './data/releaseNotes';
import type { Starter } from './data/starters';
import { useInstalledApp } from './pwa';
import { QuickStartModal, WhatsNewModal } from './components/StartModals';
import { sectionName } from './i18n/text';
import { APP_VERSION, ENGINE_REV } from './version';

// Loaded with the view that needs them: three.js, the calculation book with its equations, and the drawings
const Viewport3D = lazy(() => import('./components/Viewport3D'));
const ReportA4 = lazy(() => import('./components/ReportA4'));
const DrawingSheets = lazy(() => import('./components/DrawingSheets'));

const AUTOSAVE_KEY = 'go_steelroof_autosave_v098';
const MAX_HISTORY = 40;

const DEFAULT_STATE: SuiteProjectState = {
  version: APP_VERSION,
  engineRev: ENGINE_REV,
  module: 'roof',
  // Unnamed until the user names it: the example's name would end up on the drawings
  roofInp: { ...INITIAL_ROOF, projectName: '' },
  trussInp: { ...INITIAL_TRUSS, projectName: '' },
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

/** View that goes with each work step */
const stepTab = (s: StepId, module: 'roof' | 'truss'): ActiveTab => {
  const plan = module === 'roof' ? 'sketch' : '2d';
  const tabs: Record<StepId, ActiveTab> = {
    outline: plan, shape: '3d', material: '3d', support: plan, section: '3d', load: '3d', analyse: '3d', design: '3d', report: 'report', drawing: 'sheets', export: 'boq',
  };
  return tabs[s];
};
const stepsKey = (s: SuiteProjectState) => `${s.projectId ?? 'local'}:${s.module}`;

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

  // Guided work: the step on screen and the steps already carried out, with the model they were carried out on
  const [stepsDone, setStepsDone] = useState<DoneSteps>(() => loadSteps(stepsKey(boot.state)));
  const [step, setStep] = useState<StepId>(() => STEPS.find((s) => !(s in loadSteps(stepsKey(boot.state)))) ?? 'analyse');
  const [showAll, setShowAll] = useState(() => localStorage.getItem('go_steelroof_all_settings') === '1');
  const [tab, setActiveTab] = useState<ActiveTab>(() => stepTab(step, boot.state.module));
  // Trusses have no roof plan to draw on
  const activeTab: ActiveTab = tab === 'sketch' && module === 'truss' ? '2d' : tab;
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
  // An email link that no longer works opens the sign-in form with the reason
  const [linkProblem] = useState(() => authLinkProblem(window.location.hash));
  const [authOpen, setAuthOpen] = useState(linkProblem !== null);
  const [passwordMode, setPasswordMode] = useState<'change' | 'reset' | null>(null);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [statusIssuesOpen, setStatusIssuesOpen] = useState(false);
  const [inspectorModalOpen, setInspectorModalOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [first] = useState(() => linkProblem !== null || window.location.hash.includes('access_token') ? null : firstWindow({
    hasWork: localStorage.getItem(AUTOSAVE_KEY) !== null,
    seenStart: localStorage.getItem(SEEN_START_KEY),
    seenRelease: localStorage.getItem(SEEN_RELEASE_KEY),
  }));
  const [startOpen, setStartOpen] = useState(first === 'start');
  const [newsOpen, setNewsOpen] = useState(first === 'news');
  useEffect(() => {
    // Whoever is greeted now has no older version to hear news about
    if (startOpen) localStorage.setItem(SEEN_START_KEY, '1');
    if (startOpen || newsOpen) localStorage.setItem(SEEN_RELEASE_KEY, RELEASE_NOTES[0].id);
  }, [startOpen, newsOpen]);
  const app = useInstalledApp();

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

  /** Whole new roof from the drawing board; settings changed elsewhere meanwhile are kept */
  const updateRoofTo = useCallback(({ W, L, wingW, wingL, roofType, outline, customSupports, supportOverrides, floorEdits }: RoofInputs) => updateRoof({ W, L, wingW, wingL, roofType, outline, customSupports, supportOverrides, floorEdits }), [updateRoof]);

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
    if (linkProblem) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return onMemberAuthChange((u, event) => {
      setMember(u);
      if (event === 'recovery' && u) {
        setAuthOpen(false);
        setPasswordMode('reset');
      }
    });
  }, [linkProblem]);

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

  const trussList = useMemo(() => trussParts(trussRun.result), [trussRun]);
  const statusSummary = useMemo(() => {
    const res = module === 'roof' ? roofRun.result : trussRun.result;
    const members: Array<{ pass: boolean }> =
      module === 'roof' ? roofRun.result.elemResults : trussList;
    const modelErrors = module === 'roof' ? (roofRun.model.issues ?? []).filter((i) => i.level === 'error').length : 0;
    const trussDeflFail = module === 'truss' && !trussRun.result.deflPass ? 1 : 0;
    return {
      allOk: res.allPass,
      failCount: members.filter((m) => !m.pass).length + trussDeflFail + modelErrors,
      maxDC: res.maxDC,
      isStable: res.stability.isStable,
    };
  }, [module, roofRun, trussRun, trussList]);

  const activeWarnings = useMemo(() => {
    const list = activeStability.warnings.map((w, i) => tr(w, activeStability.warningsEn[i]));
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
    () => (module === 'truss' && selectedId ? trussList.find((m) => m.id === selectedId) ?? null : null),
    [module, selectedId, trussList]
  );

  // ── Work steps ──
  const activeInp = module === 'roof' ? roofInp : trussInp;
  const stepKey = stepsKey(history.present);
  const markDone = useCallback(
    (ids: StepId[], inp: RoofInputs | TrussInputs) => {
      const stamp = modelStamp(inp);
      setStepsDone((prev) => {
        const next = { ...prev, ...Object.fromEntries(ids.map((id) => [id, stamp])) };
        saveSteps(stepKey, next);
        return next;
      });
    },
    [stepKey]
  );
  const stamp = useMemo(() => modelStamp(activeInp), [activeInp]);
  const basePass = useMemo(
    () => (module === 'roof' ? designRoofBase(roofRun.model, roofRun.result) : designTrussBase(trussRun.model, trussRun.result)).pass,
    [module, roofRun, trussRun]
  );
  const states = useMemo(
    () =>
      stepStates(stepsDone, stamp, {
        load: getLoadWarnings(activeInp).length > 0,
        support: module === 'roof' && (roofRun.model.issues ?? []).some((i) => i.level === 'error'),
        analyse: !statusSummary.isStable,
        design: !statusSummary.allOk || !basePass,
      }),
    [stepsDone, stamp, activeInp, module, roofRun, statusSummary, basePass]
  );
  const openStep = useCallback(
    (s: StepId) => {
      setStep(s);
      setActiveTab(stepTab(s, module));
      setParamsCollapsed(false);
      // On a phone the drawing board, report and drawings are the step; the others are worked in the sheet
      setMobileDrawerOpen(!['outline', 'report', 'drawing'].includes(s) && !(s === 'support' && module === 'roof'));
    },
    [module]
  );

  const loadedKey = useRef(stepKey);
  useEffect(() => {
    // Another project or the other module: take up its own steps
    if (loadedKey.current === stepKey) return;
    const otherProject = loadedKey.current.split(':')[0] !== stepKey.split(':')[0];
    loadedKey.current = stepKey;
    const own = loadSteps(stepKey);
    setStepsDone(own);
    if (otherProject) {
      const first = STEPS.find((s) => !(s in own)) ?? 'analyse';
      setStep(first);
      setActiveTab(stepTab(first, module));
    }
  }, [stepKey, module]);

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
        markDone(['analyse', 'design'], { ...roofInp, sections: opt.nextSections });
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
        updateTruss(() => opt.next);
        markDone(['analyse', 'design'], opt.next);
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
      pushToast(err instanceof Error ? err.message : tr('ออกแบบอัตโนมัติไม่สำเร็จ', 'Auto-Pass failed'), 'error');
    } finally {
      setOptimizing(false);
    }
  }, [optimizing, module, roofInp, trussInp, updateRoof, updateTruss, markDone, pushToast, tr]);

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
        pushToast(err instanceof Error ? err.message : tr('เปิดโครงการไม่สำเร็จ', 'Could not open the project'), 'error');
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
        pushToast(err instanceof Error ? err.message : tr('อ่านไฟล์ไม่ได้', 'Could not read the file'), 'error');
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

  const fileBase = (activeInp.projectName || (module === 'roof' ? 'GO_SteelRoof' : 'GO_SteelTruss')).replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_');
  const handleExportSKP = useCallback(async () => {
    try {
      const [roof, truss] = [flushRoof(), flushTruss()];
      const { bytes, tags, pieces } = await generateSkp({ mode: module, roofModel: roof.model, roofResult: roof.result, trussModel: truss.model, trussResult: truss.result });
      downloadFile(`${fileBase}.skp`, bytes as BlobPart, 'application/vnd.sketchup.skp');
      pushToast(tr(`ส่งออก SketchUp แล้ว ${pieces} ท่อน ${tags.length} tag`, `Exported SketchUp model: ${pieces} pieces, ${tags.length} tags`), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('ส่งออก SketchUp ไม่สำเร็จ', 'SketchUp export failed'), 'error');
    }
  }, [module, fileBase, flushRoof, flushTruss, pushToast, tr]);

  const handleExportExcel = useCallback(async () => {
    try {
      const run = module === 'roof' ? flushRoof() : flushTruss();
      const pieces = module === 'roof' ? roofPieces(flushRoof().model, flushRoof().result) : trussPieces(flushTruss().model, flushTruss().result);
      const { buildBoqWorkbook } = await import('./engine/boqExcel');
      downloadFile(`${fileBase}_BOQ.xlsx`, (await buildBoqWorkbook(run.boq, pieces, activeProjectName)) as BlobPart, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      pushToast(tr('ส่งออก BOQ Excel แล้ว', 'Exported BOQ workbook'), 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : tr('ส่งออก Excel ไม่สำเร็จ', 'Excel export failed'), 'error');
    }
  }, [module, fileBase, activeProjectName, flushRoof, flushTruss, pushToast, tr]);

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
        pushToast(err instanceof Error ? err.message : tr('เปิดไฟล์ไม่สำเร็จ', 'Could not open the file'), 'error');
      }
    },
    [commitState, pushToast, reportOpenIssues, tr]
  );

  const printView = useCallback((view: 'report' | 'sheets') => {
    if (module === 'roof') flushRoof();
    else flushTruss();
    setActiveTab(view);
    setMobileDrawerOpen(false);
    // The book has to be on screen with its fonts before its page breaks are final
    const page = view === 'report' ? '.a4-pages' : '.draw-sheet';
    const started = Date.now();
    const whenReady = () => {
      if (document.querySelector(page)) void document.fonts.ready.then(() => window.setTimeout(() => window.print(), 250));
      else if (Date.now() - started < 15000) window.setTimeout(whenReady, 100);
    };
    window.setTimeout(whenReady, 180);
  }, [module, flushRoof, flushTruss]);
  const handlePrintA4 = useCallback(() => printView('report'), [printView]);
  const handlePrintSheets = useCallback(() => printView('sheets'), [printView]);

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
        else if (passwordMode) setPasswordMode(null);
        else if (cloudOpen) setCloudOpen(false);
        else if (saveAsOpen) setSaveAsOpen(false);
        else if (conflictOpen) setConflictOpen(false);
        else if (newProjectOpen) setNewProjectOpen(false);
        else if (guideOpen) setGuideOpen(false);
        else if (startOpen) setStartOpen(false);
        else if (newsOpen) setNewsOpen(false);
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
    passwordMode,
    cloudOpen,
    saveAsOpen,
    conflictOpen,
    newProjectOpen,
    guideOpen,
    startOpen,
    newsOpen,
    mobileDrawerOpen,
  ]);

  const openStarter = (s: Starter) => {
    commitState((prev) => ({
      ...prev,
      projectId: newProjectId(),
      book: undefined,
      module: s.module,
      ...(s.module === 'roof' ? { roofInp: s.make() } : { trussInp: s.make() }),
    }));
    setCloudProject(undefined);
    setSelectedId(null);
    setStartOpen(false);
    pushToast(tr(`เปิดตัวอย่าง "${tr(...s.name)}" แล้ว กดย้อนกลับถ้าต้องการงานเดิม`, `Opened "${tr(...s.name)}". Undo brings your work back`, `ເປີດຕົວຢ່າງ "${tr(...s.name)}" ແລ້ວ ກົດຍ້ອນກັບຖ້າຕ້ອງການງານເກົ່າ`), 'success');
  };

  const exportActions: ExportActions = {
    skp: () => void handleExportSKP(),
    excel: () => void handleExportExcel(),
    csv: handleExportCSV,
    dxf: handleExportDXF,
    ifc: handleExportIFC,
    reactions: handleExportReactions,
    printReport: handlePrintA4,
    printSheets: handlePrintSheets,
    projectFile: handleExportProjectJSON,
  };

  /** The one button of the step bar: carry out this step, or go on to the next */
  const stepAction = (() => {
    const [done, after] = [states[step] === 'done', stepAfter(step)];
    if (step === 'analyse' && !done) {
      return {
        label: tr('วิเคราะห์', 'Analyse', 'ວິເຄາະ'), icon: <IconRatio />, disabled: optimizing,
        onClick: () => {
          const { result } = module === 'roof' ? flushRoof() : flushTruss();
          markDone(['analyse'], activeInp);
          pushToast(
            result.stability.isStable
              ? tr(`วิเคราะห์เสร็จ โครงมั่นคง D/C สูงสุด ${result.maxDC.toFixed(2)}`, `Analysed: stable, max D/C ${result.maxDC.toFixed(2)}`, `ວິເຄາະແລ້ວ D/C ສູງສຸດ ${result.maxDC.toFixed(2)}`)
              : result.stability.warnings.map((w, i) => tr(w, result.stability.warningsEn[i])).join(' | '),
            result.stability.isStable ? 'success' : 'error'
          );
        },
      };
    }
    if (step === 'design' && !done) {
      return {
        label: tr('ออกแบบ', 'Design', 'ອອກແບບ'), icon: <IconAuto />, disabled: optimizing || busy,
        // Sections that already pass are the engineer's choice and stay
        onClick: () => {
          if (!statusSummary.allOk) return void handleAutoOptimize();
          markDone(['analyse', 'design'], activeInp);
          if (basePass) return;
          const run = module === 'roof' ? roofRun : trussRun;
          const fit = proposeBase(run);
          if (fit && !fit.enlarged) (module === 'roof' ? updateRoof : updateTruss)({ base: fit.base });
          else {
            setMobileDrawerOpen(true);
            pushToast(tr('หน้าตัดผ่านแล้ว แต่แผ่นหัวเสายังไม่ผ่าน ดูทางแก้ในแถบซ้าย', 'Sections pass but the column-head plate does not. See the options in the left panel.', 'ໜ້າຕັດຜ່ານແລ້ວ ແຕ່ແຜ່ນຫົວເສົາຍັງບໍ່ຜ່ານ'), 'warn');
          }
        },
      };
    }
    if (!after) return { label: tr('ส่งออก SketchUp', 'Export SketchUp', 'ສົ່ງອອກ SketchUp'), icon: <IconSketchUp />, onClick: () => { markDone([step], activeInp); void handleExportSKP(); } };
    return {
      label: `${tr('ถัดไป', 'Next', 'ຕໍ່ໄປ')}: ${tr(...STEP_NAME[after])}`,
      onClick: () => {
        if (step !== 'analyse' && step !== 'design') markDone([step], activeInp);
        openStep(after);
      },
    };
  })();

  const leftPanel = (
    showAll || isInputStep(step) ? (
      <ParamsForm
        module={module} step={showAll ? null : step} roofInp={roofInp} trussInp={trussInp} roofRun={roofRun} trussRun={trussRun}
        updateRoof={updateRoof} updateTruss={updateTruss} onImportRcColumns={(f) => void handleImportRcColumns(f)}
      />
    ) : (
      <StepPanel
        step={step as 'analyse' | 'design' | 'report' | 'drawing' | 'export'}
        roof={module === 'roof' ? roofRun : undefined} truss={module === 'truss' ? trussRun : undefined} inp={activeInp}
        ready={states[step] !== 'todo' && states[step] !== 'stale'} busy={busy || optimizing}
        onInput={(patch) => (module === 'roof' ? updateRoof(patch) : updateTruss(patch))}
        onBase={(base) => (module === 'roof' ? updateRoof({ base }) : updateTruss({ base }))}
        onAuto={() => void handleAutoOptimize()} onAcceptDesign={() => markDone(['analyse', 'design'], activeInp)}
        onTab={(t) => { setActiveTab(t); setMobileDrawerOpen(false); }} onSelect={setSelectedId} exports={exportActions}
      />
    )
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
        onOpenPassword={() => setPasswordMode('change')}
        onAutoOptimize={() => void handleAutoOptimize()}
        onOpenStatusIssues={() => setStatusIssuesOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onOpenStart={() => setStartOpen(true)}
        onOpenNews={() => setNewsOpen(true)}
        installState={app.installState}
        onInstall={() => (app.installState === 'ios'
          ? pushToast(tr('ใน Safari กดปุ่มแชร์ แล้วเลือก "เพิ่มไปยังหน้าจอโฮม"', 'In Safari press Share, then "Add to Home Screen"', 'ໃນ Safari ກົດປຸ່ມແບ່ງປັນ ແລ້ວເລືອກ "Add to Home Screen"'), 'warn')
          : void app.install())}
        onExportReactions={handleExportReactions}
        onImportRcColumns={(f) => void handleImportRcColumns(f)}
        onExportDXF={handleExportDXF}
        onExportIFC={handleExportIFC}
        onExportCSV={handleExportCSV}
        onExportSKP={exportActions.skp}
        onExportExcel={exportActions.excel}
        onPrintSheets={handlePrintSheets}
        onExportProjectJSON={handleExportProjectJSON}
        onImportProjectJSON={(f) => void handleImportProjectJSON(f)}
        onPrintA4={handlePrintA4}
      />

      <WorkflowBar
        step={step}
        states={states}
        showAll={showAll}
        onStep={openStep}
        onShowAll={() => setShowAll((v) => {
          localStorage.setItem('go_steelroof_all_settings', v ? '0' : '1');
          return !v;
        })}
        action={stepAction}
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
              {([
                ...(module === 'roof' ? [['sketch', <IconSketch />, tr('วาดผัง', 'Draw plan', 'ແຕ້ມຜັງ')]] : []),
                ['3d', <Icon3D />, '3D FEM'],
                ['2d', <IconPlan />, tr('แปลน 2D & แรงปฏิกิริยา', '2D Plan & Reactions', 'ແປນ 2D & ແຮງ')],
                ['report', <IconReport />, tr('รายการคำนวณ', 'Calculation Report', 'ລາຍການຄຳນວນ')],
                ['sheets', <IconSheets />, tr('แบบก่อสร้าง', 'Drawings', 'ແບບກໍ່ສ້າງ')],
                ['boq', <IconBoq />, tr('BOQ & ส่งออก', 'BOQ & Export', 'BOQ & ສົ່ງອອກ')],
              ] as Array<[ActiveTab, ReactNode, string]>).map(([id, icon, name]) => (
                <button key={id} type="button" className={`cad-tab ${activeTab === id ? 'active' : ''}`} onClick={() => setActiveTab(id)}>
                  {icon} {name}
                </button>
              ))}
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
          <aside className="card card-scroll no-print">{leftPanel}</aside>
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
              {activeStability.warnings.map((w, i) => tr(w, activeStability.warningsEn[i])).join(' | ')}
            </div>
          )}

          <Suspense fallback={<div className="view-loading" role="status">{tr('กำลังเปิด…', 'Opening…', 'ກຳລັງເປີດ…')}</div>}>
          {activeTab === 'sketch' && (
            <RoofSketch
              inp={roofInp}
              model={roofRun.model}
              onChange={updateRoofTo}
              onUnlock={() => updateRoof({ planOrigin: undefined, customSupports: undefined, importedFromLabel: undefined })}
            />
          )}

          {activeTab === 'sheets' && (
            <DrawingSheets
              mode={module}
              roofModel={roofRun.model}
              roofResult={roofRun.result}
              trussModel={trussRun.model}
              trussResult={trussRun.result}
              boq={activeBoq}
              onPrint={handlePrintSheets}
              onSaveDxf={(dxf) => downloadFile(`${fileBase}_A3.dxf`, dxf, 'application/dxf')}
              onSaveSheet={(no, svg) => downloadFile(`${fileBase}_${no}.svg`, svg, 'image/svg+xml;charset=utf-8')}
            />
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
              showLoads={step === 'load'}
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
              setup={history.present.book}
              onSetup={(book) => commitState((s) => ({ ...s, book }))}
              onNotify={pushToast}
            />
          )}
          </Suspense>

          {activeTab === 'boq' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 14 }}>
                  {tr('ตารางปริมาณเหล็กรูปพรรณ (BOQ ตัดจริงรายท่อน) & CAD/BIM', 'Steel BOQ (cut per piece) & CAD/BIM')}
                </h3>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={exportActions.excel}>
                    <IconSpreadsheet /> Excel
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={exportActions.skp}>
                    <IconSketchUp /> SketchUp
                  </button>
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
                  <button type="button" className="btn btn-sm" onClick={handleExportReactions}>
                    <IconReaction /> RC-FloorFEM JSON
                  </button>
                </div>
              </div>

              <div className="kpi-row">
                <div className="kpi">
                  <div className="kpi-label"><IconDimension /> {tr('ความยาวสุทธิ', 'Net Length')}</div>
                  <div className="kpi-val">{activeBoq.totalNetLengthM.toFixed(1)} {tr('ม.', 'm')}</div>
                </div>
                <div className="kpi">
                  <div className="kpi-label"><IconBars /> {tr('จำนวนเหล็ก (6 ม.)', '6m Bars')}</div>
                  <div className="kpi-val">{activeBoq.totalBars6m} {tr('เส้น', 'bars')}</div>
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
                        <td><strong>{sectionName(tr, r.sec)}</strong></td>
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
                    <strong>{sectionName(tr, r.sec)}</strong>{r.splices > 0 && ` · ${tr(`ต่อเหล็กกลางช่วง ${r.splices} จุด`, `${r.splices} splices inside a span`)}`}:{' '}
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
                          <tr key={recGroup(rec)}>
                            <td><strong>{tr(GROUP_INFO[recGroup(rec)].th, GROUP_INFO[recGroup(rec)].en)}</strong></td>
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
                  {selectedRoofElem?.id ?? selectedTrussMem!.label} · {(selectedRoofElem || selectedTrussMem)!.secId}
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                  D/C {(selectedRoofElem || selectedTrussMem)!.dc.toFixed(2)} · {selectedRoofElem ? selectedRoofElem.chk.compact : tr(GROUP_INFO[selectedTrussMem!.group].th, GROUP_INFO[selectedTrussMem!.group].en)}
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
                  <div>{tr('แอ่นตัว', 'Defl')}: <strong>{selectedRoofElem.chk.deflCm.toFixed(2)} / {selectedRoofElem.chk.deflAllowCm.toFixed(2)} {tr('ซม.', 'cm')}</strong></div>
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{tr(selectedRoofElem.chk.reason, selectedRoofElem.chk.reasonEn)}</div>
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
                  <strong>{selectedTrussMem.label} · {tr(GROUP_INFO[selectedTrussMem.group].th, GROUP_INFO[selectedTrussMem.group].en)}</strong>
                  <span className={selectedTrussMem.pass ? 'badge-pass' : 'badge-fail'}>
                    D/C {selectedTrussMem.dc.toFixed(2)}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div>{tr('หน้าตัด', 'Section')}: <strong>{selectedTrussMem.secId}</strong></div>
                  <div>P = <strong>{selectedTrussMem.P.toFixed(0)} kgf</strong> · M = <strong>{selectedTrussMem.M.toFixed(1)} kg-m</strong></div>
                  {selectedTrussMem.chk && <div>KL/r = <strong>{selectedTrussMem.chk.KLr.toFixed(0)}</strong></div>}
                  <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{tr(selectedTrussMem.reason, selectedTrussMem.reasonEn)}</div>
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
                <strong>{showAll ? tr('ตั้งค่าทุกหัวข้อ', 'All settings', 'ຕັ້ງຄ່າທຸກຫົວຂໍ້') : tr(...STEP_NAME[step])}</strong>
              </div>
              <button type="button" className="btn btn-sm btn-icon" onClick={() => setMobileDrawerOpen(false)} aria-label={tr('ปิด', 'Close')}>
                <IconClose />
              </button>
            </div>
            <div className="mobile-drawer-body">{leftPanel}</div>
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
        problem={linkProblem}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => {
          setMember(u);
          pushToast(tr(`ยินดีต้อนรับ ${u.fullName || u.email}`, `Welcome ${u.fullName || u.email}`), 'success');
        }}
      />

      <PasswordModal user={member} mode={passwordMode} onClose={() => setPasswordMode(null)} onDone={(text) => pushToast(text, 'success')} />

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
            book: undefined,
            module: opts.module,
            roofInp:
              opts.module === 'roof'
                ? reshapeRoof({
                    ...INITIAL_ROOF,
                    projectName: opts.projectName,
                    engineer: opts.engineer,
                    licenseNo: opts.licenseNo,
                    W: opts.W,
                    L: opts.L,
                  }, { roofType: opts.roofType })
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
        trussMems={trussList}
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
      <QuickStartModal
        open={startOpen}
        onClose={() => setStartOpen(false)}
        onPick={openStarter}
        onNewProject={() => {
          setStartOpen(false);
          setNewProjectOpen(true);
        }}
        onOpenGuide={() => {
          setStartOpen(false);
          setGuideOpen(true);
        }}
      />
      <WhatsNewModal open={newsOpen} onClose={() => setNewsOpen(false)} />

      <ToastStack
        update={app.updateReady ? { apply: app.update, later: app.updateLater } : undefined}
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
