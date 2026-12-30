/**
 * The only place icons are defined. General icons come from CoreUI Icons Free 3.x
 * (https://coreui.io/icons, CC BY 4.0). Structural ones that CoreUI has no equivalent for are drawn here
 * on the same 512 grid with the same 32-unit line, so at the default 16 px every line is exactly 1 px.
 * Use 16, 24 or 32 px: other sizes blur the lines.
 */
import React from 'react';
import {
  cifGb,
  cifLa,
  cifTh,
  cil3d,
  cilAccountLogout,
  cilBolt,
  cilBook,
  cilBuilding,
  cilCalculator,
  cilCheckAlt,
  cilCheckCircle,
  cilClone,
  cilCloud,
  cilCloudUpload,
  cilCode,
  cilColorPalette,
  cilDataTransferDown,
  cilDataTransferUp,
  cilDescription,
  cilEqualizer,
  cilEnvelopeClosed,
  cilFile,
  cilFindInPage,
  cilFolderOpen,
  cilFullscreen,
  cilGift,
  cilInfo,
  cilLayers,
  cilLinkAlt,
  cilLightbulb,
  cilLockLocked,
  cilLockUnlocked,
  cilMap,
  cilMoney,
  cilMoon,
  cilNoteAdd,
  cilNotes,
  cilOptions,
  cilPencil,
  cilPrint,
  cilSave,
  cilSettings,
  cilSidebarClose,
  cilSidebarOpen,
  cilScreenSmartphone,
  cilSpeedometer,
  cilSpreadsheet,
  cilSun,
  cilTag,
  cilTouchApp,
  cilTrash,
  cilUser,
  cilUserPlus,
  cilVector,
  cilWarning,
  cilX,
  cilXCircle,
  cilZoomIn,
  cilZoomOut,
} from '@coreui/icons';
import type { RoofType, TrussType } from '../types/steel';

export interface IconProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}
export type IconComponent = React.FC<IconProps>;

/** Icons are always decorative: a button that shows only an icon carries its own title and aria-label */
const base = ({ size = 16, className, style }: IconProps) => ({
  width: size,
  height: size,
  className: className ? `icon ${className}` : 'icon',
  style,
  'aria-hidden': true,
  focusable: false,
});

/** CoreUI stores ["width height", body] */
const core = ([box, body]: string[]): IconComponent =>
  function CoreIcon(props) {
    return <svg {...base(props)} viewBox={`0 0 ${box}`} fill="currentColor" dangerouslySetInnerHTML={{ __html: body }} />;
  };

const drawn = (body: React.ReactNode, strokeWidth = 32): IconComponent =>
  function DrawnIcon(props) {
    return (
      <svg {...base(props)} viewBox="0 0 512 512" fill="none" stroke="currentColor" strokeWidth={strokeWidth}>
        {body}
      </svg>
    );
  };

/* ---------- General (CoreUI) ---------- */
export const IconWarning = core(cilWarning);
export const IconPass = core(cilCheckCircle);
export const IconFail = core(cilXCircle);
export const IconInfo = core(cilInfo);
export const IconCheck = core(cilCheckAlt);
export const IconClose = core(cilX);
export const IconSave = core(cilSave);
export const IconSaveAs = core(cilClone);
export const IconCloud = core(cilCloud);
export const IconCloudUpload = core(cilCloudUpload);
export const IconImport = core(cilDataTransferUp);
export const IconExport = core(cilDataTransferDown);
export const IconNewFile = core(cilNoteAdd);
export const IconFolder = core(cilFolderOpen);
export const IconReport = core(cilDescription);
export const IconSummary = core(cilNotes);
/** Google asks that its sign in button shows its mark in its own colours */
export const IconGoogle: IconComponent = (props) => (
  <svg {...base(props)} viewBox="0 0 24 24">
    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64z" />
    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.09A12 12 0 0 0 12 24z" />
    <path fill="#FBBC05" d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38z" />
    <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.09C6.23 6.87 8.88 4.76 12 4.76z" />
  </svg>
);
export const IconWord = core(cilFile);
export const IconMail = core(cilEnvelopeClosed);
export const IconNews = core(cilGift);
export const IconStart = core(cilLightbulb);
export const IconInstall = core(cilScreenSmartphone);
export const IconPrint = core(cilPrint);
export const IconCode = core(cilCode);
export const IconSpreadsheet = core(cilSpreadsheet);
export const IconBoq = core(cilCalculator);
export const IconDrawing = core(cilVector);
export const IconBim = core(cilBuilding);
export const IconLink = core(cilLinkAlt);
export const IconLock = core(cilLockLocked);
export const IconUnlock = core(cilLockUnlocked);
export const IconAuto = core(cilBolt);
export const IconParams = core(cilEqualizer);
export const IconSettings = core(cilSettings);
export const IconMore = core(cilOptions);
export const IconSidebarHide = core(cilSidebarClose);
export const IconSidebarShow = core(cilSidebarOpen);
export const IconUser = core(cilUser);
export const IconUserAdd = core(cilUserPlus);
export const IconSignOut = core(cilAccountLogout);
export const IconDelete = core(cilTrash);
export const IconEdit = core(cilPencil);
export const IconGuide = core(cilBook);
export const IconSun = core(cilSun);
export const IconMoon = core(cilMoon);
export const IconPlan = core(cilMap);
export const Icon3D = core(cil3d);
export const IconPalette = core(cilColorPalette);
export const IconRatio = core(cilSpeedometer);
export const IconLabel = core(cilTag);
export const IconZoomIn = core(cilZoomIn);
export const IconZoomOut = core(cilZoomOut);
export const IconFit = core(cilFullscreen);
export const IconInspect = core(cilFindInPage);
export const IconPick = core(cilTouchApp);
export const IconMoney = core(cilMoney);
export const IconLoads = core(cilLayers);

const flag = ([box, body]: string[]): IconComponent =>
  function FlagIcon({ size = 18 }) {
    return (
      <svg
        {...base({ size })}
        height={Math.round((size * 2) / 3)}
        className="icon icon-flag"
        viewBox={`0 0 ${box}`}
        preserveAspectRatio="xMidYMid slice"
        dangerouslySetInnerHTML={{ __html: body }}
      />
    );
  };
export const FLAG_ICON = { th: flag(cifTh), en: flag(cifGb), lo: flag(cifLa) };

/* ---------- Structural (drawn for this app) ---------- */
export const IconUndo = drawn(<path d="M176 96 64 208l112 112M64 208h256a112 112 0 0 1 0 224H176" />);
export const IconRedo = drawn(<path d="m336 96 112 112-112 112M448 208H192a112 112 0 0 0 0 224h144" />);
export const IconCaretDown = drawn(<path d="m96 176 160 160 160-160" />, 44);
export const IconCaretRight = drawn(<path d="m176 96 160 160-160 160" />);

const CUBE = 'M256 40 440 144v216L256 472 72 360V144z';
export const IconViewIso = drawn(<path d={`${CUBE}M72 144l184 108 184-108M256 252v220`} />);
export const IconViewTop = drawn(
  <>
    <path d="M256 40 440 144 256 252 72 144z" fill="currentColor" />
    <path d={`${CUBE}M256 252v220`} />
  </>
);
export const IconViewFront = drawn(
  <>
    <path d="m72 144 184 108v220L72 360z" fill="currentColor" />
    <path d={`${CUBE}M440 144 256 252`} />
  </>
);
export const IconViewSide = drawn(
  <>
    <path d="M440 144 256 252v220l184-112z" fill="currentColor" />
    <path d={`${CUBE}m0 0 184 108`} />
  </>
);
export const IconShaded = drawn(
  <g fill="currentColor" stroke="none">
    <path d="m256 24 190 108-190 108L66 132z" />
    <path d="m56 164 184 106v218L56 380zM456 164 272 270v218l184-108z" />
  </g>
);
export const IconHiddenLine = drawn(
  <>
    <path d={`${CUBE}M72 144l184 108 184-108M256 252v220`} />
    <path d="M256 72v160M96 344l136-80M416 344l-136-80" strokeWidth={20} strokeDasharray="28 24" />
  </>
);
export const IconWireframe = drawn(<path d={`${CUBE}M72 144l368 216M440 144 72 360M256 40v432`} />);

export const IconRoof = drawn(<path d="M24 272 256 80l232 192M96 216v232M416 216v232M96 320h320M256 80v240" />);
export const IconTruss = drawn(<path d="M32 384 256 128l224 256zM256 128v256M144 256l112 128 112-128" />);
export const IconSection = drawn(<path d="M96 64h320v72H288v240h128v72H96v-72h128V136H96z" />);
/** Two chords with a braced bay between them */
export const IconBracing = drawn(<path d="M96 80v352M416 80v352M96 112l320 288M416 112L96 400" />);
export const IconPurlin = drawn(<path d="M368 160V80H144v352h224v-80" />);
export const IconSupport = drawn(
  <>
    <path d="M256 160 128 368h256zM64 432h384" />
    <circle cx="256" cy="112" r="48" />
  </>
);
export const IconBolts = drawn(<path d="M56 200h400v56H56zM136 256v200M376 256v200M104 144h64v56h-64zM344 144h64v56h-64zM136 96v48M376 96v48" />);
export const IconReaction = drawn(<path d="M80 64h352M256 464V136M144 248l112-112 112 112" />);
export const IconColumnForce = drawn(<path d="M256 48v240M160 200l96 96 96-96M112 336h288M176 336v128M336 336v128" />);
export const IconSwap = drawn(<path d="M96 176h304M320 96l80 80-80 80M416 336H112M192 256l-80 80 80 80" />);
export const IconTag = drawn(
  <>
    <path d="M64 80h176l216 216-160 160L80 240z" />
    <circle cx="160" cy="160" r="24" />
  </>
);
export const IconDeflection = drawn(
  <>
    <path d="M48 176c80 256 336 256 416 0M48 112v128M464 112v128" />
    <path d="M80 176h352" strokeDasharray="48 32" />
  </>
);
export const IconDimension = drawn(<path d="M48 128v256M464 128v256M64 256h384M144 176l-80 80 80 80M368 176l80 80-80 80" />);
export const IconGrid = drawn(<path d="M64 64h384v384H64zM192 64v384M320 64v384M64 192h384M64 320h384" />);
export const IconWeight = drawn(
  <>
    <path d="M144 176h224l80 272H64z" />
    <circle cx="256" cy="112" r="64" />
  </>
);
export const IconSketch = drawn(<path d="M64 448V160h224v96h160v192zM40 136h48v48H40zM264 136h48v48h-48zM424 232h48v48h-48z" />);
export const IconMaterial = drawn(<path d="M80 80h352v56H288v240h144v56H80v-56h144V136H80z" />);
export const IconSheets = drawn(<path d="M32 96h448v320H32zM352 96v320M352 336h128M80 336l96-160 112 160zM80 376h208" />);
export const IconDrawBody = drawn(<path d="M80 128h352v256H80zM56 104h48v48H56zM408 360h48v48h-48z" />);
export const IconDrawWing = drawn(<path d="M64 64h192v384H64zM256 256h192v192H256" />);
export const IconPorch = drawn(<path d="M32 144h448M144 144v192h224V144M144 336l112-112 112 112" />);
export const IconSlope = drawn(<path d="M48 400h416L48 176zM336 112l96 48-64 88" />);
export const IconGable = drawn(<path d="M64 432V224L256 80l192 144v208z" />);
export const IconAddColumn = drawn(<path d="M80 80h160v160H80zM352 288v160M272 368h160" />);
export const IconAddBeam = drawn(<path d="M48 112v160M48 192h288M336 112v160M400 304v160M320 384h160" />);
export const IconAddPost = drawn(<path d="M32 208 192 96l160 112zM192 96v112M400 288v160M320 368h160" />);
export const IconSketchUp = drawn(<path d="M72 192 256 96l184 96v160L256 448 72 352zM72 192l184 96 184-96M256 288v160M164 144l184 96" />);
export const IconBars = drawn(<path d="M48 112h416v64H48zM48 224h416v64H48zM48 336h416v64H48z" />);

/** Plan views of the roof shapes: outline, ridges, hips and valleys */
export const ROOF_SHAPE_ICON: Record<RoofType, IconComponent> = {
  gable: drawn(<path d="M48 112h416v256H48zM48 240h416" />),
  hip: drawn(<path d="M48 112h416v256H48zM176 240h160M48 112l128 128L48 368M464 112 336 240l128 128" />),
  leanto: drawn(<path d="M48 112h416v256H48zM256 160v160M192 256l64 64 64-64" />),
  manila: drawn(
    <path d="M48 112h416v256H48zM144 240h224M144 192v96M368 192v96M48 112l96 80M48 368l96-80M464 112l-96 80M464 368l-96-80" />
  ),
  L: drawn(<path d="M48 64h416v192H240v192H48zM464 160H144v288M48 64l192 192" />),
  T: drawn(<path d="M48 64h416v176H344v208H168V240H48zM48 152h416M256 152v296M168 240l88-88 88 88" />),
  free: drawn(<path d="M48 96h176v136h96V96h144v320H48zM30 78h36v36H30zM446 78h36v36h-36zM446 398h36v36h-36zM30 398h36v36H30zM206 214h36v36h-36z" />),
};

/** Elevations of the eight truss types, with the web layout that buildTrussModel generates */
export const TRUSS_TYPE_ICON: Record<TrussType, IconComponent> = {
  pratt: drawn(<path d="M32 384 256 128l224 256zM256 128v256M144 256v128M368 256v128M144 256l112 128 112-128" />, 24),
  howe: drawn(<path d="M32 384 256 128l224 256zM256 128v256M144 256v128M368 256v128M144 384 256 128l112 256" />, 24),
  warren: drawn(<path d="M32 384 256 128l224 256zM107 298l75 86 74-256 74 256 75-86" />, 24),
  fink: drawn(<path d="M32 384 256 128l224 256zM144 256l48 128 64-256 64 256 48-128" />, 24),
  'flat-pratt': drawn(
    <path d="M32 160h448v224H32zM144 160v224M256 160v224M368 160v224M32 160l112 224M144 160l112 224 112-224M480 160 368 384" />,
    24
  ),
  mono: drawn(<path d="M32 384h448V128zM181 299v85M331 213v171M181 384l150-171M331 384l149-256" />, 24),
  arch: drawn(<path d="M32 384h448C400 64 112 64 32 384zM256 144v240M144 200v184M368 200v184M144 200l112 184 112-184" />, 24),
  scissors: drawn(<path d="M32 400 256 112l224 288-224-112zM256 112v176M144 256v88M368 256v88" />, 24),
};
