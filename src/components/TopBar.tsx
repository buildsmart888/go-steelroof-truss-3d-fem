import React, { useRef } from 'react';
import { useIsMobile } from '../hooks/useIsMobile';
import { LOCALE_META, useI18n, type Locale } from '../i18n/I18nContext';
import type { SuiteMemberUser } from '../services/authService';
import type { SaveState } from '../types/steel';
import type { InstallState } from '../pwa';
import { APP_VERSION, APP_VERSION_FULL } from '../version';
import { Menu, MenuItem, MenuSection } from './Menu';
import {
  FLAG_ICON,
  Icon3D,
  IconAuto,
  IconBim,
  IconCheck,
  IconCloud,
  IconCloudUpload,
  IconDrawing,
  IconExport,
  IconFolder,
  IconGuide,
  IconInstall,
  IconNews,
  IconStart,
  IconLock,
  IconMoon,
  IconMore,
  IconNewFile,
  IconPass,
  IconPrint,
  IconRatio,
  IconReaction,
  IconRedo,
  IconRoof,
  IconSave,
  IconSaveAs,
  IconSheets,
  IconSketchUp,
  IconSpreadsheet,
  IconSun,
  IconSupport,
  IconTruss,
  IconUndo,
  IconUser,
  IconWarning,
} from './icons';

export interface TopBarStatus {
  allOk: boolean;
  failCount: number;
  maxDC: number;
  isStable: boolean;
}

interface TopBarProps {
  projectName: string;
  module: 'roof' | 'truss';
  theme: 'dark' | 'light';
  member: SuiteMemberUser | null;
  canUndo: boolean;
  canRedo: boolean;
  saveState: SaveState;
  /** Null while the present model waits for its analysis */
  status: TopBarStatus | null;
  onAnalyse: () => void;
  /** A new result is being calculated, so `status` is the previous one */
  busy: boolean;
  onChangeModule: (mod: 'roof' | 'truss') => void;
  onToggleTheme: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onNewProject: () => void;
  onOpenCloud: () => void;
  onOpenAuth: () => void;
  onOpenPassword: () => void;
  onAutoOptimize: () => void;
  onOpenStatusIssues: () => void;
  onOpenGuide: () => void;
  onOpenStart: () => void;
  onOpenNews: () => void;
  installState: InstallState;
  onInstall: () => void;
  onExportReactions: () => void;
  onImportRcColumns: (file: File) => void;
  onExportDXF: (is3D: boolean) => void;
  onExportIFC: () => void;
  onExportCSV: () => void;
  onExportSKP: () => void;
  onExportExcel: () => void;
  onPrintSheets: () => void;
  onExportProjectJSON: () => void;
  onImportProjectJSON: (file: File) => void;
  onPrintA4: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  projectName,
  module,
  theme,
  member,
  canUndo,
  canRedo,
  saveState,
  status,
  onAnalyse,
  busy,
  onChangeModule,
  onToggleTheme,
  onUndo,
  onRedo,
  onSave,
  onSaveAs,
  onNewProject,
  onOpenCloud,
  onOpenAuth,
  onOpenPassword,
  onAutoOptimize,
  onOpenStatusIssues,
  onOpenGuide,
  onOpenStart,
  onOpenNews,
  installState,
  onInstall,
  onExportReactions,
  onImportRcColumns,
  onExportDXF,
  onExportIFC,
  onExportCSV,
  onExportSKP,
  onExportExcel,
  onPrintSheets,
  onExportProjectJSON,
  onImportProjectJSON,
  onPrintA4,
}) => {
  const isMobile = useIsMobile();
  const { locale, setLocale, tr } = useI18n();
  const prjFileRef = useRef<HTMLInputElement>(null);
  const rcColFileRef = useRef<HTMLInputElement>(null);

  const memberName = member ? member.fullName.split(' ')[0] || member.email : '';

  const statusBadge = !status ? (
    <button id="btnStatusIssues" type="button" className="status-badge wait" aria-busy={busy} disabled={busy} onClick={onAnalyse} title={tr('แบบล่าสุดยังไม่ได้วิเคราะห์ คลิกเพื่อวิเคราะห์', 'The latest model is not analysed yet. Click to analyse', 'ແບບຫຼ້າສຸດຍັງບໍ່ໄດ້ວິເຄາະ ຄລິກເພື່ອວິເຄາະ')}>
      <IconRatio />
      <span>{tr('รอวิเคราะห์', 'Not analysed', 'ລໍຖ້າວິເຄາະ')}</span>
    </button>
  ) : (
    <button
      id="btnStatusIssues"
      type="button"
      aria-busy={busy}
      className={`status-badge ${busy ? 'busy' : ''} ${status.allOk && status.isStable ? 'pass' : 'fail'}`}
      onClick={onOpenStatusIssues}
      title={tr('คลิกเพื่อดูรายการชิ้นส่วนที่ไม่ผ่านทั้งหมด', 'Click to view all status issues', 'ຄລິກເພື່ອເບິ່ງລາຍການທີ່ບໍ່ຜ່ານ')}
    >
      {status.allOk && status.isStable ? <IconPass /> : <IconWarning />}
      <span className="tabular">
        {!status.isStable
          ? tr('ไม่เสถียร', 'Unstable', 'ບໍ່ສະຖຽນ')
          : status.allOk
          ? `${tr('ผ่าน', 'Pass', 'ຜ່ານ')} · ${status.maxDC.toFixed(2)}`
          : tr(`ไม่ผ่าน ${status.failCount}`, `${status.failCount} fail`, `ບໍ່ຜ່ານ ${status.failCount}`)}
      </span>
    </button>
  );

  const saveButton = (
    <button
      id="btnSaveProject"
      type="button"
      className={isMobile ? 'btn btn-icon' : 'btn btn-sm'}
      disabled={saveState === 'saving'}
      onClick={onSave}
      title={tr('บันทึกโครงการ (Ctrl+S)', 'Save project (Ctrl+S)', 'ບັນທຶກໂຄງການ (Ctrl+S)')}
    >
      <IconSave />
      {!isMobile && <span className="tb-label">{tr('บันทึก', 'Save', 'ບັນທຶກ')}</span>}
      {saveState === 'saved' ? <IconCheck className="save-ok" /> : <span className="save-dot" />}
    </button>
  );

  const projectItems = (
    <>
      <MenuSection title={projectName || tr('โครงการยังไม่ตั้งชื่อ', 'Untitled project', 'ໂຄງການຍັງບໍ່ມີຊື່')}>
        <MenuItem icon={<IconNewFile />} onSelect={onNewProject}>
          {tr('สร้างโครงการใหม่...', 'New project...', 'ສ້າງໂຄງການໃໝ່...')}
        </MenuItem>
        <MenuItem icon={<IconCloud />} onSelect={member ? onOpenCloud : onOpenAuth}>
          {tr('เปิดโครงการบนคลาวด์', 'Open cloud project', 'ເປີດໂຄງການເທິງຄລາວ')}
        </MenuItem>
        <MenuItem icon={<IconCloudUpload />} hint="Ctrl+S" onSelect={onSave}>
          {tr('บันทึกขึ้นคลาวด์', 'Save to cloud', 'ບັນທຶກຂຶ້ນຄລາວ')}
        </MenuItem>
        <MenuItem icon={<IconSaveAs />} onSelect={onSaveAs}>
          {tr('บันทึกเป็นโครงการใหม่...', 'Save as new project...', 'ບັນທຶກເປັນໂຄງການໃໝ່...')}
        </MenuItem>
      </MenuSection>
      <MenuSection title={tr('เชื่อมโยงกับ RC-FloorFEM', 'RC-FloorFEM Suite Exchange', 'ເຊື່ອມຕໍ່ RC-FloorFEM')}>
        <MenuItem icon={<IconSupport />} onSelect={() => rcColFileRef.current?.click()}>
          {tr('นำเข้าผังเสา RC (rc-columns.v1.json)', 'Import RC columns (.json)', 'ນຳເຂົ້າຜັງເສົາ RC (.json)')}
        </MenuItem>
        <MenuItem icon={<IconReaction />} onSelect={onExportReactions}>
          {tr('ส่งออกแรงหัวเสา (roof-reactions.v1.json)', 'Export roof reactions (.json)', 'ສົ່ງອອກແຮງຫົວເສົາ (.json)')}
        </MenuItem>
      </MenuSection>
      <MenuSection title={tr('ไฟล์ในเครื่อง', 'Local files', 'ໄຟລ໌ໃນເຄື່ອງ')}>
        <MenuItem icon={<IconExport />} onSelect={onExportProjectJSON}>
          {tr('ดาวน์โหลดไฟล์โครงการ (.json)', 'Download project (.json)', 'ດາວໂຫຼດໂຄງການ (.json)')}
        </MenuItem>
        <MenuItem icon={<IconFolder />} onSelect={() => prjFileRef.current?.click()}>
          {tr('เปิดไฟล์โครงการ (.json)', 'Open project (.json)', 'ເປີດໄຟລ໌ໂຄງການ (.json)')}
        </MenuItem>
      </MenuSection>
    </>
  );

  const exportItems = (
    <>
      <MenuSection title={tr('ส่งออกเชื่อม RC-FloorFEM', 'RC-FloorFEM Sync', 'ເຊື່ອມ RC-FloorFEM')}>
        <MenuItem icon={<IconReaction />} tag="v1" onSelect={onExportReactions}>
          {tr('แรงหัวเสา roof-reactions.v1.json', 'Roof Reactions (.json)', 'ແຮງຫົວເສົາ (.json)')}
        </MenuItem>
      </MenuSection>
      <MenuSection title={tr('CAD / BIM & รายการคำนวณ', 'CAD / BIM & Deliverables', 'CAD / BIM & ລາຍງານ')}>
        <MenuItem icon={<IconPrint />} onSelect={onPrintA4}>
          {tr('พิมพ์ / PDF รายการคำนวณ (A4)', 'Print / PDF Report (A4)', 'ພິມລາຍການຄຳນວນ (A4)')}
        </MenuItem>
        <MenuItem icon={<IconSheets />} onSelect={onPrintSheets}>
          {tr('พิมพ์ / PDF แบบก่อสร้าง (A3)', 'Print / PDF Drawings (A3)', 'ພິມແບບກໍ່ສ້າງ (A3)')}
        </MenuItem>
        <MenuItem icon={<IconSpreadsheet />} onSelect={onExportExcel}>
          {tr('BOQ Excel มีสูตร (.xlsx)', 'BOQ Excel with formulas (.xlsx)', 'BOQ Excel (.xlsx)')}
        </MenuItem>
        <MenuItem icon={<IconSketchUp />} tag="3D" onSelect={onExportSKP}>
          {tr('SketchUp แยก tag และกลุ่ม (.skp)', 'SketchUp with tags & groups (.skp)', 'SketchUp ແຍກ tag (.skp)')}
        </MenuItem>
        <MenuItem icon={<IconDrawing />} onSelect={() => onExportDXF(false)}>
          {tr('AutoCAD 2D แปลนโครงสร้าง (.DXF)', 'AutoCAD 2D Plan (.DXF)', 'AutoCAD 2D (.DXF)')}
        </MenuItem>
        <MenuItem icon={<Icon3D />} onSelect={() => onExportDXF(true)}>
          {tr('AutoCAD 3D Wireframe (.DXF)', 'AutoCAD 3D Wireframe (.DXF)', 'AutoCAD 3D (.DXF)')}
        </MenuItem>
        <MenuItem icon={<IconBim />} tag="BIM" onSelect={onExportIFC}>
          {tr('openBIM IFC4 3D (.ifc)', 'openBIM IFC4 (.ifc)', 'openBIM IFC4 (.ifc)')}
        </MenuItem>
        <MenuItem icon={<IconSpreadsheet />} onSelect={onExportCSV}>
          {tr('ตาราง BOQ ปริมาณเหล็ก (.CSV)', 'Steel BOQ Table (.CSV)', 'ຕາຕະລາງ BOQ (.CSV)')}
        </MenuItem>
      </MenuSection>
    </>
  );

  const accountItems = (
    <>
      <MenuSection title={member ? member.email : tr('สมาชิก BuildSmart Suite', 'BuildSmart Suite Member', 'ສະມາຊິກ')}>
        <MenuItem icon={member ? <IconCloud /> : <IconUser />} onSelect={member ? onOpenCloud : onOpenAuth}>
          {member
            ? tr('จัดการโครงการบนคลาวด์ / บัญชี', 'Cloud Projects & Account', 'ຈັດການໂຄງການ / ບັນຊີ')
            : tr('เข้าสู่ระบบ / สมัครสมาชิก (Open Beta ฟรี)', 'Sign in / Register (Free Beta)', 'ເຂົ້າສູ່ລະບົບ / ສະໝັກ')}
        </MenuItem>
        {member && <MenuItem icon={<IconLock />} onSelect={onOpenPassword}>{tr('เปลี่ยนรหัสผ่าน', 'Change password', 'ປ່ຽນລະຫັດຜ່ານ')}</MenuItem>}
      </MenuSection>
      <MenuSection title={tr('ภาษา / Language', 'Language', 'ພາສາ')}>
        {(Object.keys(LOCALE_META) as Locale[]).map((code) => (
          <MenuItem key={code} kind="radio" checked={locale === code} onSelect={() => setLocale(code)}>
            <span className="with-icon">{React.createElement(FLAG_ICON[code])} {LOCALE_META[code].label}</span>
          </MenuItem>
        ))}
      </MenuSection>
      <MenuSection title={tr('การแสดงผล', 'Appearance', 'ການສະແດງຜົນ')}>
        <MenuItem icon={theme === 'dark' ? <IconSun /> : <IconMoon />} onSelect={onToggleTheme}>
          {theme === 'dark'
            ? tr('ใช้ธีมสว่าง (Light CAD)', 'Use Light Theme', 'ໃຊ້ທີມສະຫວ່າງ')
            : tr('ใช้ธีมมืด (Dark CAD)', 'Use Dark Theme', 'ໃຊ້ທີມມືດ')}
        </MenuItem>
      </MenuSection>
      <MenuSection title={tr('ช่วยเหลือ', 'Help', 'ຊ່ວຍເຫຼືອ')}>
        <MenuItem icon={<IconStart />} onSelect={onOpenStart}>{tr('เริ่มใช้งานเร็วและตัวอย่าง', 'Quick start and samples', 'ເລີ່ມໃຊ້ງານໄວ ແລະ ຕົວຢ່າງ')}</MenuItem>
        <MenuItem icon={<IconGuide />} onSelect={onOpenGuide}>{tr('คู่มือและคีย์ลัด', 'Guide and shortcuts', 'ຄູ່ມື ແລະ ຄີລັດ')}</MenuItem>
        <MenuItem icon={<IconNews />} onSelect={onOpenNews}>{tr('มีอะไรใหม่', "What's new", 'ມີຫຍັງໃໝ່')}</MenuItem>
        {installState !== 'none' && <MenuItem icon={<IconInstall />} onSelect={onInstall}>{tr('ติดตั้งเป็นแอปในเครื่อง', 'Install as an app', 'ຕິດຕັ້ງເປັນແອັບໃນເຄື່ອງ')}</MenuItem>}
      </MenuSection>
    </>
  );

  const hiddenInputs = (
    <>
      <input
        ref={prjFileRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportProjectJSON(f);
          e.target.value = '';
        }}
      />
      <input
        ref={rcColFileRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onImportRcColumns(f);
          e.target.value = '';
        }}
      />
    </>
  );

  if (isMobile) {
    return (
      <header className="topbar no-print">
        <div className="brand-mark" title={APP_VERSION_FULL}>
          GO
        </div>
        <strong className="topbar-project">{projectName}</strong>
        {statusBadge}
        {saveButton}
        {hiddenInputs}
        <Menu
          id="btnMobileMenu"
          align="right"
          hideCaret
          triggerClassName="btn btn-icon"
          ariaLabel={tr('คำสั่งทั้งหมด', 'All commands', 'ຄຳສັ່ງທັງໝົດ')}
          label={<IconMore />}
        >
          <MenuSection title={tr('สลับโมดูล', 'Switch Module', 'ສະຫຼັບໂມດູນ')}>
            <MenuItem kind="radio" checked={module === 'roof'} onSelect={() => onChangeModule('roof')}>
              <span className="with-icon"><IconRoof /> {tr('โครงหลังคา 3D Space Frame', '3D Steel Roof Frame', 'ໂຄງຫຼັງຄາ 3D')}</span>
            </MenuItem>
            <MenuItem kind="radio" checked={module === 'truss'} onSelect={() => onChangeModule('truss')}>
              <span className="with-icon"><IconTruss /> {tr('โครงถัก 2D/3D Truss Studio', '2D/3D Steel Truss Studio', 'ໂຄງຖັກ Truss')}</span>
            </MenuItem>
          </MenuSection>
          <MenuSection title={tr('ออกแบบอัตโนมัติ & ย้อนกลับ', 'Auto-Design & History', 'ອອກແບບອັດຕະໂນມັດ')}>
            <MenuItem icon={<IconAuto />} onSelect={onAutoOptimize}>
              {tr('Auto-Pass ปรับหน้าตัดให้ผ่านอัตโนมัติ', 'Auto-Pass Optimize Sections', 'ປັບໜ້າຕັດອັດຕະໂນມັດ')}
            </MenuItem>
            <MenuItem icon={<IconUndo />} disabled={!canUndo} keepOpen onSelect={onUndo}>
              {tr('ย้อนกลับ (Undo)', 'Undo', 'ຍ້ອນກັບ')}
            </MenuItem>
            <MenuItem icon={<IconRedo />} disabled={!canRedo} keepOpen onSelect={onRedo}>
              {tr('ทำซ้ำ (Redo)', 'Redo', 'ເຮັດຊ້ຳ')}
            </MenuItem>
          </MenuSection>
          {projectItems}
          {exportItems}
          {accountItems}
        </Menu>
      </header>
    );
  }

  return (
    <header className="topbar no-print">
      {/* Zone 1: Brand + Module Switch + Project + Save + Undo/Redo */}
      <div className="topbar-zone">
        <div className="brand" title={APP_VERSION_FULL}>
          <div className="brand-mark">GO</div>
          <h1 className="brand-title">
            GO SteelRoof <span>3D FEM</span>
          </h1>
          <span className="brand-tag">{APP_VERSION}</span>
        </div>

        <div className="mod-switch" role="group" aria-label={tr('เลือกโมดูล', 'Module switcher', 'ເລືອກໂມດູນ')}>
          <button
            type="button"
            className={`mod-btn ${module === 'roof' ? 'active' : ''}`}
            onClick={() => onChangeModule('roof')}
          >
            <IconRoof /> {tr('โครงหลังคา', 'Roof', 'ຫຼັງຄາ')}
          </button>
          <button
            type="button"
            className={`mod-btn ${module === 'truss' ? 'active' : ''}`}
            onClick={() => onChangeModule('truss')}
          >
            <IconTruss /> {tr('โครงถัก', 'Truss', 'ໂຄງຖັກ')}
          </button>
        </div>

        <Menu
          id="btnProjectMenu"
          ariaLabel={tr('โครงการ', 'Project', 'ໂຄງການ')}
          label={
            <>
              <IconFolder />
              <span className="tb-label">{tr('โครงการ', 'Project', 'ໂຄງການ')}</span>
            </>
          }
        >
          {projectItems}
        </Menu>
        {saveButton}
        {hiddenInputs}
        <button
          type="button"
          className="btn btn-sm btn-icon"
          disabled={!canUndo}
          onClick={onUndo}
          title={tr('ย้อนกลับ (Ctrl+Z)', 'Undo (Ctrl+Z)', 'ຍ້ອນກັບ')}
        >
          <IconUndo />
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          disabled={!canRedo}
          onClick={onRedo}
          title={tr('ทำซ้ำ (Ctrl+Y)', 'Redo (Ctrl+Y)', 'ເຮັດຊ້ຳ')}
        >
          <IconRedo />
        </button>
      </div>

      {/* Zone 2: Workflow Steps + Pass/Fail Badge */}
      <div className="topbar-zone">
        <div className="workflow">
          <button
            id="btnAutoOptimize"
            type="button"
            className={`btn btn-sm ${status && !status.allOk ? 'btn-primary' : ''}`}
            onClick={onAutoOptimize}
            disabled={busy}
            title={tr('ปรับขนาดหน้าตัดเหล็กอัตโนมัติให้ผ่านเกณฑ์ AISC 360-22', 'Auto-optimize steel sections to pass AISC 360-22', 'ປັບໜ້າຕັດອັດຕະໂນມັດ')}
          >
            <IconAuto /> {tr('ออกแบบอัตโนมัติ', 'Auto-Pass', 'ອອກແບບອັດຕະໂນມັດ')}
          </button>
        </div>
        {statusBadge}
      </div>

      {/* Zone 3: Export + Help + Account */}
      <div className="topbar-zone topbar-zone-end">
        <Menu
          id="btnExportMenu"
          align="right"
          ariaLabel={tr('ส่งออก', 'Export', 'ສົ່ງອອກ')}
          label={
            <>
              <IconExport />
              <span className="tb-label">{tr('ส่งออก', 'Export', 'ສົ່ງອອກ')}</span>
            </>
          }
        >
          {exportItems}
        </Menu>

        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={onOpenGuide}
          title={tr('คู่มือ & คีย์ลัด', 'Guide & Shortcuts', 'ຄູ່ມື')}
        >
          <IconGuide />
        </button>

        <Menu
          id="btnAccountMenu"
          align="right"
          ariaLabel={tr('บัญชีและการตั้งค่า', 'Account & Settings', 'ບັນຊີ')}
          label={
            <>
              <IconUser />
              <span className="tb-label">{memberName || tr('บัญชี', 'Account', 'ບັນຊີ')}</span>
            </>
          }
        >
          {accountItems}
        </Menu>
      </div>
    </header>
  );
};
