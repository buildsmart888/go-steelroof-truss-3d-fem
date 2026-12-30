import { chordPoints } from '../engine/truss2dSolver';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { RoofModel } from '../engine/fem3dSolver';
import { arrowPoints, LOAD_COLOR, roofCladding, trussCladding, type LoadKind } from '../engine/loadCladding';
import { designRoofBase } from '../engine/baseConnection';
import { PAD_MM, rodPositions, roofPlateDetail, trussSupportDetails, type PlateDetail } from '../engine/supportDetail';
import { forceArrows, memberTags, roofColumnForces, trussColumnForces } from '../engine/viewMarks';
import { barAxes, sectionOutline, type V3 } from '../engine/sectionOutline';
import { anySection } from '../engine/sections';
import { GROUP_INFO, roofPieces, trussPieces } from '../engine/steelPieces';
import { systemBars } from '../engine/trussSystem';
import { useIsMobile } from '../hooks/useIsMobile';
import { useI18n } from '../i18n/I18nContext';
import type {
  ColorMode3D,
  RoofAnalysisResult,
  RoofMemberGroup,
  SteelSection,
  TrussAnalysisResult,
  TrussMemberGroup,
  TrussModel,
  ViewMode3D,
} from '../types/steel';
import {
  IconColumnForce,
  IconDeflection,
  IconHiddenLine,
  IconLoads,
  IconPalette,
  IconRatio,
  IconSection,
  IconShaded,
  IconSupport,
  IconTag,
  IconViewFront,
  IconViewIso,
  IconViewSide,
  IconViewTop,
  IconWireframe,
} from './icons';

const ROOF_COLORS: Record<RoofMemberGroup, number> = {
  eave: 0x2563eb,
  rafter: 0x059669,
  king: 0xd97706,
  ridge: 0x7c3aed,
  bridge: 0xf472b6,
  hip: 0xe11d48,
  valley: 0x0891b2,
  purlin: 0x64748b,
  strut: 0x9333ea,
};

const TRUSS_COLORS: Record<TrussMemberGroup, number> = {
  tc: 0x2563eb,
  bc: 0x059669,
  vt: 0xd97706,
  dg: 0xe11d48,
};

const SECTION_PALETTE = [
  0x2563eb, 0x059669, 0xd97706, 0x7c3aed, 0xe11d48, 0x0891b2, 0x4f46e5, 0x16a34a, 0xca8a04, 0x9333ea,
];

const LOAD_NAME: Record<LoadKind, [th: string, en: string]> = {
  dead: ['คงที่ DL', 'Dead DL'], live: ['จร Lr', 'Live Lr'], press: ['ลมกด', 'Wind pressure'], lift: ['ลมยก', 'Wind uplift'],
};

const FORCE_LOOK = { down: 0x1d4ed8, up: 0xe11d48, side: 0xd97706 } as const;
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
const TAGS_KEY = 'go_steelroof_3d_tags';

function dcToColor(dc: number): number {
  if (dc > 1.0) return 0xe11d48;
  if (dc > 0.85) return 0xf59e0b;
  if (dc > 0.5) return 0x10b981;
  return 0x3b82f6;
}

function sectionColor(secId: string, secIndexMap: Map<string, number>): number {
  if (!secIndexMap.has(secId)) {
    secIndexMap.set(secId, secIndexMap.size);
  }
  return SECTION_PALETTE[secIndexMap.get(secId)! % SECTION_PALETTE.length];
}

/** A value on a small tag that always faces the viewer */
function valueTag(text: string, color: string, height: number): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = '600 44px "IBM Plex Sans Thai", "Sarabun", system-ui, sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 40;
  canvas.height = 72;
  ctx.font = font;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = color;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(3, 3, canvas.width - 6, canvas.height - 6, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false }));
  tag.scale.set((height * canvas.width) / canvas.height, height, 1);
  tag.renderOrder = 10;
  return tag;
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => {
        (m as THREE.SpriteMaterial).map?.dispose();
        m.dispose();
      });
    }
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
  });
}

interface Viewport3DProps {
  mode: 'roof' | 'truss';
  roofModel?: RoofModel;
  roofResult?: RoofAnalysisResult;
  trussModel?: TrussModel;
  trussResult?: TrussAnalysisResult;
  theme: 'light' | 'dark';
  selectedId: string | null;
  onSelectMember: (id: string | null) => void;
  /** Opens with the loads on the roof, for the step where they are typed in */
  showLoads?: boolean;
}

export default function Viewport3D({
  mode,
  roofModel,
  roofResult,
  trussModel,
  trussResult,
  theme,
  selectedId,
  onSelectMember,
  showLoads = false,
}: Viewport3DProps) {
  const isMobile = useIsMobile();
  const { tr } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode3D>('shaded');
  const [colorMode, setColorMode] = useState<ColorMode3D>('group');
  const [showDeformed, setShowDeformed] = useState(false);
  const [showSupports, setShowSupports] = useState(true);
  /** Load case drawn over the roof, 'all' for the four basic ones on top of each other, or null */
  const [loadCase, setLoadCase] = useState<string | null>(showLoads ? 'all' : null);
  useEffect(() => setLoadCase(showLoads ? 'all' : null), [showLoads]);
  /** Name and section on one member of every kind */
  const [showTags, setShowTags] = useState(() => localStorage.getItem(TAGS_KEY) !== '0');
  /** Load case whose column forces are drawn, or null */
  const [forceCase, setForceCase] = useState<string | null>(null);
  const forceCases = (mode === 'roof' ? roofResult : trussResult)?.displayCases ?? [];
  const cladding = useMemo(
    () => (mode === 'roof' ? roofModel && roofCladding(roofModel) : trussModel && trussCladding(trussModel)),
    [mode, roofModel, trussModel]
  );

  const camStateRef = useRef({
    theta: Math.PI / 4,
    phi: Math.PI / 3.0,
    radius: 19,
    target: new THREE.Vector3(4, 1.4, 6),
  });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);
  const loadsRef = useRef<THREE.Group | null>(null);
  const marksRef = useRef<THREE.Group | null>(null);
  /** The view was moved back to fit the stacked load layers */
  const stackedRef = useRef(false);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const onSelectRef = useRef(onSelectMember);
  /** Draws one frame soon. Nothing is drawn while nothing changes, which spares the battery. */
  const redrawRef = useRef<() => void>(() => undefined);
  /** Parts of each member with the material they take when picked or not */
  const paintRef = useRef(new Map<string, Array<{ part: THREE.Mesh | THREE.Line; look: (picked: boolean) => THREE.Material }>>());
  const pickedRef = useRef(selectedId);
  onSelectRef.current = onSelectMember;

  // Compute model bounding key so camera re-frames only on geometry/mode change
  const boundsInfo = useMemo(() => {
    if (mode === 'roof' && roofModel) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let maxZ = 0;
      for (const n of roofModel.nodes) {
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
        if (n.z > maxZ) maxZ = n.z;
      }
      const cx = (minX + maxX) / 2;
      const cz = (minY + maxY) / 2;
      const cy = maxZ * 0.42;
      const diag = Math.hypot(maxX - minX, maxY - minY, maxZ);
      const radius = Math.max(8, diag * (isMobile ? 1.42 : 1.15));
      return { key: `roof:${roofModel.inp.roofType}:${minX.toFixed(1)}:${maxX.toFixed(1)}:${minY.toFixed(1)}:${maxY.toFixed(1)}`, cx, cy, cz, radius, gridSize: Math.max(20, Math.ceil(diag * 1.6)) };
    }
    if (mode === 'truss' && trussModel) {
      const { inp } = trussModel;
      const depth = Math.max(0, (inp.nBays - 1) * inp.spacing);
      const cx = inp.span / 2;
      const cy = inp.rise * 0.45 + 0.3;
      const cz = depth / 2;
      const diag = Math.hypot(inp.span, depth, inp.rise + inp.edgeH);
      const radius = Math.max(9, diag * (isMobile ? 1.4 : 1.12));
      return { key: `truss:${inp.type}:${inp.span}:${inp.nBays}:${inp.spacing}`, cx, cy, cz, radius, gridSize: Math.max(20, Math.ceil(diag * 1.6)) };
    }
    return { key: 'empty', cx: 4, cy: 1.4, cz: 6, radius: 18, gridSize: 30 };
  }, [mode, roofModel, trussModel, isMobile]);

  const lastBoundsKeyRef = useRef('');

  const applyCamera = () => {
    const cam = cameraRef.current;
    if (!cam) return;
    const { theta, phi, radius, target } = camStateRef.current;
    cam.position.set(
      target.x + radius * Math.sin(phi) * Math.cos(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.sin(theta)
    );
    cam.lookAt(target);
    redrawRef.current();
  };

  const setView = (preset: 'iso' | 'top' | 'front' | 'side') => {
    const c = camStateRef.current;
    c.target.set(boundsInfo.cx, boundsInfo.cy + (stackedRef.current ? boundsInfo.radius * 0.08 : 0), boundsInfo.cz);
    c.radius = boundsInfo.radius * (stackedRef.current ? 1.2 : 1);
    if (preset === 'iso') {
      c.theta = Math.PI / 4;
      c.phi = Math.PI / 3.0;
    } else if (preset === 'top') {
      c.theta = 0.001;
      c.phi = 0.04;
    } else if (preset === 'front') {
      c.theta = Math.PI / 2;
      c.phi = Math.PI / 2 - 0.05;
    } else if (preset === 'side') {
      c.theta = 0;
      c.phi = Math.PI / 2 - 0.05;
    }
    applyCamera();
  };

  // Init Three.js once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    const initW = el.clientWidth || 640;
    const initH = el.clientHeight || 420;
    const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.1, 400);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(initW, initH);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const amb = new THREE.AmbientLight(0xffffff, 0.78);
    const dir = new THREE.DirectionalLight(0xffffff, 0.68);
    dir.position.set(18, 32, 20);
    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.28);
    dir2.position.set(-16, 12, -14);
    scene.add(amb, dir, dir2);

    const group = new THREE.Group();
    const loads = new THREE.Group();
    const marks = new THREE.Group();
    scene.add(group, loads, marks);
    loadsRef.current = loads;
    marksRef.current = marks;

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    groupRef.current = group;

    const dom = renderer.domElement;
    dom.style.touchAction = 'none';

    const pickAtClient = (clientX: number, clientY: number) => {
      if (!groupRef.current || !cameraRef.current) return;
      const rect = dom.getBoundingClientRect();
      const mouse = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(mouse, cameraRef.current);
      const hits = raycaster.intersectObjects(groupRef.current.children, true);
      const hit = hits.find((h) => h.object.userData?.memberId);
      onSelectRef.current(hit ? (hit.object.userData.memberId as string) : null);
    };

    // Mouse controls
    let dragging = false;
    let panMode = false;
    let moved = false;
    let prevX = 0;
    let prevY = 0;

    const onDown = (e: MouseEvent) => {
      dragging = true;
      moved = false;
      panMode = e.button === 2 || e.shiftKey;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      if (Math.hypot(dx, dy) > 3) moved = true;
      prevX = e.clientX;
      prevY = e.clientY;
      const c = camStateRef.current;
      if (panMode) {
        const panScale = c.radius * 0.0016;
        c.target.x -= dx * Math.sin(c.theta) * panScale;
        c.target.z += dx * Math.cos(c.theta) * panScale;
        c.target.y += dy * panScale;
      } else {
        c.theta -= dx * 0.008;
        c.phi = Math.max(0.05, Math.min(Math.PI - 0.12, c.phi - dy * 0.008));
      }
      applyCamera();
    };
    const onUp = (e: MouseEvent) => {
      if (!moved && dragging) pickAtClient(e.clientX, e.clientY);
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camStateRef.current.radius = Math.max(
        2.5,
        Math.min(120, camStateRef.current.radius * (e.deltaY > 0 ? 1.1 : 0.91))
      );
      applyCamera();
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    // Touch controls (1-finger orbit, 2-finger pinch zoom & pan, tap to select)
    let touchMoved = false;
    let touchStartX = 0;
    let touchStartY = 0;
    let lastTouchDist = 0;
    let lastMidX = 0;
    let lastMidY = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchMoved = false;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        prevX = touchStartX;
        prevY = touchStartY;
      } else if (e.touches.length === 2) {
        touchMoved = true;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        lastTouchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        lastMidX = (t0.clientX + t1.clientX) / 2;
        lastMidY = (t0.clientY + t1.clientY) / 2;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
      const c = camStateRef.current;
      if (e.touches.length === 1) {
        const x = e.touches[0].clientX;
        const y = e.touches[0].clientY;
        const dx = x - prevX;
        const dy = y - prevY;
        if (Math.hypot(x - touchStartX, y - touchStartY) > 6) touchMoved = true;
        prevX = x;
        prevY = y;
        c.theta -= dx * 0.01;
        c.phi = Math.max(0.05, Math.min(Math.PI - 0.12, c.phi - dy * 0.01));
        applyCamera();
      } else if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const midX = (t0.clientX + t1.clientX) / 2;
        const midY = (t0.clientY + t1.clientY) / 2;
        if (lastTouchDist > 10 && dist > 10) {
          c.radius = Math.max(2.5, Math.min(120, c.radius * (lastTouchDist / dist)));
        }
        const dx = midX - lastMidX;
        const dy = midY - lastMidY;
        const panScale = c.radius * 0.0016;
        c.target.x -= dx * Math.sin(c.theta) * panScale;
        c.target.z += dx * Math.cos(c.theta) * panScale;
        c.target.y += dy * panScale;
        lastTouchDist = dist;
        lastMidX = midX;
        lastMidY = midY;
        applyCamera();
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!touchMoved && e.changedTouches.length === 1) {
        const t = e.changedTouches[0];
        pickAtClient(t.clientX, t.clientY);
      }
    };

    dom.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);
    dom.addEventListener('touchstart', onTouchStart, { passive: true });
    dom.addEventListener('touchmove', onTouchMove, { passive: false });
    dom.addEventListener('touchend', onTouchEnd, { passive: true });

    const onResize = () => {
      const w = el.clientWidth || 640;
      const h = el.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      // Resizing clears the canvas, so this frame cannot wait
      renderer.render(scene, camera);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(el);

    let rafId = 0;
    const redraw = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        renderer.render(scene, camera);
      });
    };
    redrawRef.current = redraw;
    redraw();

    return () => {
      cancelAnimationFrame(rafId);
      redrawRef.current = () => undefined;
      ro.disconnect();
      dom.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContext);
      dom.removeEventListener('touchstart', onTouchStart);
      dom.removeEventListener('touchmove', onTouchMove);
      dom.removeEventListener('touchend', onTouchEnd);
      disposeObject3D(group);
      disposeObject3D(loads);
      disposeObject3D(marks);
      renderer.dispose();
    };
  }, []);

  // Rebuild geometry whenever model, results, theme, viewMode or colorMode changes
  useEffect(() => {
    const scene = sceneRef.current;
    const group = groupRef.current;
    if (!scene || !group) return;

    const isDark = theme === 'dark';
    scene.background = new THREE.Color(
      viewMode === 'hidden'
        ? isDark
          ? 0x0b1220
          : 0xffffff
        : isDark
        ? 0x020617
        : 0xf8fafc
    );

    disposeObject3D(group);
    paintRef.current.clear();
    const paintable = (id: string, part: THREE.Mesh | THREE.Line, look: (picked: boolean) => THREE.Material) => {
      const list = paintRef.current.get(id);
      if (list) list.push({ part, look });
      else paintRef.current.set(id, [{ part, look }]);
      part.material = look(id === pickedRef.current);
    };
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }

    // Ground grid
    const grid = new THREE.GridHelper(
      boundsInfo.gridSize,
      Math.min(48, Math.round(boundsInfo.gridSize)),
      isDark ? 0x334155 : 0x94a3b8,
      isDark ? 0x1e293b : 0xe2e8f0
    );
    grid.position.set(boundsInfo.cx, -0.02, boundsInfo.cz);
    group.add(grid);

    const edgeInk = isDark ? 0x94a3b8 : 0x0f172a;
    const hiddenFill = isDark ? 0x1e293b : 0xf8fafc;
    const secIndexMap = new Map<string, number>();

    // Bars of one section share a 1 m long shape, bars of one look share a material
    const shapes = new Map<string, { solid: THREE.ExtrudeGeometry; edges: THREE.EdgesGeometry }>();
    const shapeOf = (sec: SteelSection) => {
      const found = shapes.get(sec.id);
      if (found) return found;
      const parts = sectionOutline(sec).map(({ outer, hole }) => {
        const shape = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
        if (hole) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
        return shape;
      });
      const solid = new THREE.ExtrudeGeometry(parts, { depth: 1, bevelEnabled: false, steps: 1 });
      const made = { solid, edges: new THREE.EdgesGeometry(solid, 35) };
      shapes.set(sec.id, made);
      return made;
    };
    const fills = new Map<string, THREE.Material>();
    const fillOf = (color: number, isSelected: boolean, isPurlin: boolean) => {
      const key = `${color}|${isSelected}|${isPurlin}`;
      const found = fills.get(key);
      if (found) return found;
      const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
      const made =
        viewMode === 'hidden'
          ? new THREE.MeshBasicMaterial({ color: isSelected ? 0xfef08a : hiddenFill, ...offset })
          : new THREE.MeshStandardMaterial({
              color: isSelected ? 0xfacc15 : color,
              roughness: isPurlin ? 0.6 : 0.42,
              metalness: isPurlin ? 0.15 : 0.25,
              ...offset,
            });
      fills.set(key, made);
      return made;
    };
    const inks = new Map<string, THREE.LineBasicMaterial>();
    const inkOf = (isSelected: boolean, isPurlin: boolean) => {
      const key = `${isSelected}|${isPurlin}`;
      const found = inks.get(key);
      if (found) return found;
      const made = new THREE.LineBasicMaterial({
        color: isSelected ? 0xca8a04 : viewMode === 'hidden' ? edgeInk : isDark ? 0x020617 : 0x1e293b,
        transparent: viewMode === 'shaded',
        opacity: viewMode === 'shaded' ? (isPurlin ? 0.22 : 0.36) : 0.9,
      });
      inks.set(key, made);
      return made;
    };

    const wires = new Map<number, THREE.LineBasicMaterial>();
    const wireOf = (color: number) => {
      const found = wires.get(color) ?? new THREE.LineBasicMaterial({ color });
      wires.set(color, found);
      return found;
    };

    interface BarLook {
      sec: SteelSection;
      color: number;
      id: string;
      isPurlin?: boolean;
      /** Roof normal the depth stands on, in scene axes */
      up?: V3;
      /** Side an open section faces, in scene axes */
      open?: V3;
      /** Shift along the depth (m): purlins lie on the rafters, not inside them */
      lift?: number;
    }
    const addBar = (p1: THREE.Vector3, p2: THREE.Vector3, { sec, color, id, isPurlin = false, up, open, lift = 0 }: BarLook) => {
      const len = p1.distanceTo(p2);
      if (len < 1e-4) return;
      const { x, y, z, flip } = barAxes(p1.toArray(), p2.toArray(), up, open);
      const shift = new THREE.Vector3(...y).multiplyScalar(lift);
      const from = (flip ? p2 : p1).clone().add(shift);
      const place = (o: THREE.Object3D) => {
        o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z)));
        o.position.copy(from);
        group.add(o);
      };

      if (viewMode === 'wireframe') {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p1, p2]));
        paintable(id, line, (picked) => wireOf(picked ? 0xfacc15 : color));
        line.userData.memberId = id;
        group.add(line);

        // Invisible thicker pick proxy so clicking wireframe members works effortlessly
        const hitGeom = new THREE.BoxGeometry(Math.max(0.08, sec.b / 1000), Math.max(0.08, sec.d / 1000), len);
        hitGeom.translate(0, 0, len / 2);
        const hitMesh = new THREE.Mesh(hitGeom, new THREE.MeshBasicMaterial({ visible: false }));
        hitMesh.userData.memberId = id;
        place(hitMesh);
        return;
      }

      const { solid, edges } = shapeOf(sec);
      const mesh = new THREE.Mesh(solid);
      paintable(id, mesh, (picked) => fillOf(color, picked, isPurlin));
      mesh.scale.z = len;
      mesh.userData.memberId = id;
      place(mesh);

      // Crisp Revit-style edge outlines on Shaded & Hidden Line views
      const outline = new THREE.LineSegments(edges);
      paintable(id, outline, (picked) => inkOf(picked, isPurlin));
      outline.scale.z = len;
      place(outline);
    };

    // Column head, grout, plate, rods and nuts at their real sizes; the band on the column tells fixed from sliding
    const mat = (color: number, opacity = 1) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...(opacity < 1 && { transparent: true, opacity, depthWrite: false }) });
    const looks = { concrete: mat(isDark ? 0x94a3b8 : 0xcbd5e1, 0.5), grout: mat(0xa8a29e), plate: mat(isDark ? 0x94a3b8 : 0x334155), rod: mat(0x0f172a), nut: mat(0xf59e0b), pad: mat(0x22d3ee), fixed: mat(0xe11d48), slides: mat(0x0891b2) };
    const addSupport = (x: number, y: number, z: number, d: PlateDetail, footCm: number, slides: boolean) => {
      const g = d.inp;
      const top = y - footCm / 200;
      const add = (geo: THREE.BufferGeometry, look: THREE.Material, dx: number, atY: number, dz: number) => {
        const m = new THREE.Mesh(geo, look);
        m.position.set(x + dx, atY, z + dz);
        group.add(m);
      };
      const [t, pad, grout] = [g.plateT / 1000, d.slides ? PAD_MM / 1000 : 0, 0.02];
      const [colB, colN] = [g.colB / 100, g.colN / 100];
      const head = top - t - pad - grout;
      const stub = Math.max(0.45, g.hef / 100 + 0.1);
      add(new THREE.BoxGeometry(d.plateN / 100, t, g.plateB / 100), looks.plate, 0, top - t / 2, 0);
      if (pad) add(new THREE.BoxGeometry(d.plateN / 100 + 0.01, pad, g.plateB / 100 + 0.01), looks.pad, 0, top - t - pad / 2, 0);
      add(new THREE.BoxGeometry(d.plateN / 100 + 0.02, grout, g.plateB / 100 + 0.02), looks.grout, 0, head + grout / 2, 0);
      add(new THREE.BoxGeometry(colN, stub, colB), looks.concrete, 0, head - stub / 2, 0);
      add(new THREE.BoxGeometry(colN + 0.012, 0.035, colB + 0.012), slides ? looks.slides : looks.fixed, 0, head - 0.05, 0);
      const r = g.boltD / 2000;
      rodPositions(g).forEach(({ u, v }) => {
        const len = g.hef / 100 + (top - head) + 0.035;
        add(new THREE.CylinderGeometry(r, r, len, 10), looks.rod, v / 100, top + 0.035 - len / 2, u / 100);
        add(new THREE.CylinderGeometry(1.75 * r, 1.75 * r, 1.6 * r, 6), looks.nut, v / 100, top + 0.004 + 0.8 * r, u / 100);
        add(new THREE.CylinderGeometry(1.75 * r, 1.75 * r, 1.6 * r, 6), looks.nut, v / 100, head - g.hef / 100, u / 100);
      });
    };

    if (mode === 'roof' && roofModel && roofResult) {
      const { nodes, supports } = roofModel;
      const sls = roofResult.dispByCase['SLS'];
      const deflScale = 45;

      const toV3 = (nid: number, deformed: boolean) => {
        const nd = nodes[nid];
        if (!deformed || !sls) return new THREE.Vector3(nd.x, nd.z, nd.y);
        return new THREE.Vector3(
          nd.x + sls[nid * 6] * deflScale,
          nd.z + sls[nid * 6 + 2] * deflScale,
          nd.y + sls[nid * 6 + 1] * deflScale
        );
      };

      const rafterDepth = (roofResult.elemResults.find((e) => e.group === 'rafter')?.sec.d ?? 0) / 1000;

      roofResult.elemResults.forEach((e) => {
        const col =
          colorMode === 'dc'
            ? dcToColor(e.dc)
            : colorMode === 'section'
            ? sectionColor(e.secId, secIndexMap)
            : ROOF_COLORS[e.group];
        const n = e.group === 'purlin' ? e.roofNormal : undefined;
        addBar(toV3(e.n1, showDeformed), toV3(e.n2, showDeformed), {
          sec: e.sec, color: col, id: e.id, isPurlin: e.group === 'purlin',
          ...(n && {
            up: [n[0], n[2], n[1]] as V3,
            // Purlins open up the slope, so rain and dust do not collect in them
            open: [-n[0], 0, -n[1]] as V3,
            lift: (rafterDepth + e.sec.d / 1000) / 2,
          }),
        });
      });

      if (showSupports) {
        const base = designRoofBase(roofModel, roofResult);
        const detail = roofPlateDetail(base);
        supports.forEach((s) => addSupport(s.x, s.z, s.y, detail, base.foot.d / 10, s.type !== undefined && s.type !== 'pin'));
      }
    } else if (mode === 'truss' && trussModel && trussResult) {
      const { nodes, inp } = trussModel;
      const sls = trussResult.dispByCase['SLS'];
      const dpn = inp.modelMode === 'frame' ? 3 : 2;
      const deflScale = 35;

      const ends = showSupports ? trussSupportDetails(trussModel, trussResult) : [];
      for (let bay = 0; bay < inp.nBays; bay++) {
        const zOff = bay * inp.spacing;
        trussResult.memberResults.forEach((m) => {
          const a = nodes[m.n1];
          const b = nodes[m.n2];
          const p1 = new THREE.Vector3(
            a.x + (showDeformed && sls ? sls[m.n1 * dpn] * deflScale : 0),
            a.z + (showDeformed && sls ? sls[m.n1 * dpn + 1] * deflScale : 0),
            zOff
          );
          const p2 = new THREE.Vector3(
            b.x + (showDeformed && sls ? sls[m.n2 * dpn] * deflScale : 0),
            b.z + (showDeformed && sls ? sls[m.n2 * dpn + 1] * deflScale : 0),
            zOff
          );
          const col =
            colorMode === 'dc'
              ? dcToColor(m.dc)
              : colorMode === 'section'
              ? sectionColor(m.secId, secIndexMap)
              : TRUSS_COLORS[m.group];
          addBar(p1, p2, { sec: m.sec, color: col, id: m.id });
        });

        ends.forEach((d) => {
          const at = nodes[d.side === 'L' ? trussModel.supLeftId : trussModel.supRightId];
          addSupport(at.x, at.z, zOff, d, d.design.foot.d / 10, d.slides);
        });
      }

      const paint = (dc: number, secId: string, color: string) =>
        colorMode === 'dc' ? dcToColor(dc) : colorMode === 'section' ? sectionColor(secId, secIndexMap) : Number(`0x${color.slice(1)}`);
      const { secondary, system } = trussResult;
      if (secondary) {
        const { nodes: pts, inp: own } = secondary.model;
        secondary.lines.forEach((line) => {
          const at = (nid: number, bay: number) => new THREE.Vector3(line.x, line.z - own.edgeH + pts[nid].z, bay * inp.spacing + pts[nid].x);
          for (let bay = 0; bay < inp.nBays - 1; bay++) {
            line.result.memberResults.forEach((m) =>
              addBar(at(m.n1, bay), at(m.n2, bay), { sec: m.sec, color: paint(m.dc, m.secId, GROUP_INFO[`s${m.group}`].color), id: m.id }));
          }
        });
      }
      if (system) {
        const axes = (v?: V3) => v && ([v[0], v[2], v[1]] as V3);
        systemBars(trussModel).forEach((b) => {
          const item = system.items.find((i) => i.group === b.group);
          const sec = item?.sec ?? anySection(inp.sections.tc);
          if (!item || !sec) return;
          addBar(new THREE.Vector3(...axes(b.from)!), new THREE.Vector3(...axes(b.to)!), {
            sec, color: paint(item.dc, sec.id, GROUP_INFO[b.group].color), id: `SYS-${b.group}`, isPurlin: b.group === 'purlin' || b.group === 'sag',
            up: axes(b.up), open: axes(b.open), lift: b.lift,
          });
        });
      }

      if (inp.nBays > 1 && !system?.items.some((i) => i.group === 'purlin')) {
        const lineMat = new THREE.LineBasicMaterial({ color: isDark ? 0x64748b : 0x94a3b8 });
        chordPoints(trussModel, 'top').forEach((nid) => {
          const nd = nodes[nid];
          const pts = [
            new THREE.Vector3(nd.x, nd.z, 0),
            new THREE.Vector3(nd.x, nd.z, (inp.nBays - 1) * inp.spacing),
          ];
          group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
        });
      }
    }

    // Re-frame camera cleanly when geometry/mode bounds change
    if (lastBoundsKeyRef.current !== boundsInfo.key) {
      lastBoundsKeyRef.current = boundsInfo.key;
      camStateRef.current.target.set(boundsInfo.cx, boundsInfo.cy, boundsInfo.cz);
      camStateRef.current.radius = boundsInfo.radius;
      stackedRef.current = false;
    }
    applyCamera();
  }, [
    mode,
    roofModel,
    roofResult,
    trussModel,
    trussResult,
    theme,
    viewMode,
    colorMode,
    showDeformed,
    showSupports,
    boundsInfo,
  ]);

  // The loads lie over the model in a group of their own, so changing the case leaves the model as it is
  useEffect(() => {
    const loads = loadsRef.current;
    if (!loads) return;
    disposeObject3D(loads);
    loads.clear();
    if ((loadCase === 'all') !== stackedRef.current) {
      stackedRef.current = loadCase === 'all';
      const cam = camStateRef.current;
      cam.radius *= stackedRef.current ? 1.2 : 1 / 1.2;
      cam.target.y += boundsInfo.radius * (stackedRef.current ? 0.08 : -0.08);
      applyCamera();
    }
    if (loadCase && cladding) {
      const { faces, cases, load } = cladding;
      const size = boundsInfo.radius;
      const [longest, tag] = [Math.max(0.7, Math.min(1.8, size * 0.055)), size * (isMobile ? 0.034 : 0.026)];
      const step = Math.max(0.9, size * (loadCase === 'all' ? 0.13 : 0.095));
      const views = loadCase === 'all' ? cases.slice(0, 4) : cases.filter((c) => c.id === loadCase);
      const most = Math.max(1, ...views.flatMap((c) => faces.map((f) => Math.abs(load(c, f).value))));
      const up = new THREE.Vector3(0, 1, 0);
      views.forEach((view, layer) => {
        // Raised off the steel straight up, so that the skins of neighbouring slopes still meet
        const lift = 0.45 + layer * (longest + 0.25);
        const place = (p: V3) => new THREE.Vector3(p[0], p[2] + lift, p[1]);
        faces.forEach((f, k) => {
          const l = load(view, f);
          if (Math.abs(l.value) < 0.05) return;
          const color = LOAD_COLOR[l.kind];
          const corners = f.pieces.flatMap((p) => p.slice(2).flatMap((_, i) => [p[0], p[i + 1], p[i + 2]].map(place)));
          const skin = new THREE.BufferGeometry().setFromPoints(corners);
          const sheet = new THREE.Mesh(skin, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false }));
          sheet.renderOrder = 2 + layer;
          loads.add(sheet, new THREE.LineSegments(new THREE.EdgesGeometry(skin), new THREE.LineBasicMaterial({ color })));

          const len = longest * Math.max(0.3, Math.abs(l.value) / most);
          const dir = new THREE.Vector3(l.dir[0], l.dir[2], l.dir[1]);
          const pushes = l.kind !== 'lift';
          const turn = new THREE.Quaternion().setFromUnitVectors(up, dir);
          const heads = arrowPoints(f, step).map(place).map((p) => ({ tail: pushes ? p.clone().addScaledVector(dir, -len) : p, tip: pushes ? p : p.clone().addScaledVector(dir, len) }));
          const head = Math.min(0.3, len * 0.4);
          loads.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(heads.flatMap((h) => [h.tail, h.tip])), new THREE.LineBasicMaterial({ color })));
          const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(head * 0.32, head, 10), new THREE.MeshBasicMaterial({ color }), heads.length);
          heads.forEach((h, i) => cones.setMatrixAt(i, new THREE.Matrix4().compose(h.tip.clone().addScaledVector(dir, -head / 2), turn, new THREE.Vector3(1, 1, 1))));
          loads.add(cones);

          // One value is enough where the whole roof carries the same
          const same = faces.every((g) => Math.abs(load(view, g).value - l.value) < 0.05);
          if (same && k !== 0) return;
          const text = valueTag(`${loadCase === 'all' ? `${{ dead: 'DL', live: 'Lr', press: 'W+', lift: 'W−' }[l.kind]} ` : ''}${Math.abs(l.value).toFixed(Math.abs(l.value) < 10 ? 1 : 0)} kg/m²`, color, tag);
          text.position.copy(place(f.label)).y += len * 0.6;
          loads.add(text);
        });
      });
    }
    redrawRef.current();
  }, [loadCase, cladding, boundsInfo, isMobile]);

  // Tags and column forces, also apart from the model
  useEffect(() => {
    const marks = marksRef.current;
    if (!marks) return;
    disposeObject3D(marks);
    marks.clear();
    const size = boundsInfo.radius;
    const high = size * (isMobile ? 0.034 : 0.026);
    // The same size on screen however near the member is
    const fixed = (tag: THREE.Sprite) => {
      tag.material.sizeAttenuation = false;
      tag.scale.multiplyScalar((isMobile ? 0.026 : 0.021) / high);
      return tag;
    };
    const line = (a: THREE.Vector3, b: THREE.Vector3, color: number) => {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color, depthTest: false }));
      l.renderOrder = 9;
      marks.add(l);
    };
    const roof = mode === 'roof' && roofModel && roofResult;
    if (showTags && (roof || (trussModel && trussResult))) {
      const pieces = roof ? roofPieces(roofModel, roofResult) : trussPieces(trussModel!, trussResult!);
      memberTags(pieces).forEach((t, i) => {
        const at = new THREE.Vector3(t.at[0], t.at[2], t.at[1]);
        const color = roof ? ROOF_COLORS[t.group as RoofMemberGroup] : (TRUSS_COLORS[t.group as TrussMemberGroup] ?? parseInt(GROUP_INFO[t.group].color.slice(1), 16));
        const tag = fixed(valueTag(`${t.mark}  ${tr(GROUP_INFO[t.group].th, GROUP_INFO[t.group].en)}  ${t.sec.id}`, hex(color), high));
        tag.position.copy(at).y += size * (0.04 + 0.045 * (i % 3));
        line(at, tag.position.clone(), color);
        marks.add(tag);
      });
    }
    if (forceCase && (roof || (trussModel && trussResult))) {
      const id = forceCases.some((c) => c.id === forceCase) ? forceCase : 'SLS';
      const arrows = forceArrows(roof ? roofColumnForces(roofModel, roofResult, id) : trussColumnForces(trussModel!, trussResult!, id));
      const longest = Math.max(0.9, Math.min(2.6, size * 0.13));
      const thick = size * 0.0032;
      arrows.forEach((a) => {
        const len = longest * Math.max(0.12, a.size);
        const dir = new THREE.Vector3(a.dir[0], a.dir[2], a.dir[1]);
        const head = new THREE.Vector3(a.at[0], a.at[2] - 0.1, a.at[1]);
        // Uplift ends at the plate, everything else starts there
        const [from, to] = a.kind === 'up' ? [head.clone().addScaledVector(dir, -len), head] : [head, head.clone().addScaledVector(dir, len)];
        const tip = Math.min(len * 0.45, longest * 0.2);
        const look = new THREE.MeshBasicMaterial({ color: FORCE_LOOK[a.kind], depthTest: false });
        const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(thick, thick, Math.max(0.01, len - tip), 8), look);
        shaft.position.copy(from).addScaledVector(dir, (len - tip) / 2);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(thick * 3, tip, 12), look);
        cone.position.copy(to).addScaledVector(dir, -tip / 2);
        [shaft, cone].forEach((m) => {
          m.quaternion.copy(turn);
          m.renderOrder = 8;
          marks.add(m);
        });
        if (a.repeat) return;
        const text = fixed(valueTag(`${a.kind === 'side' ? '' : `${a.name}  `}${Math.round(a.value).toLocaleString('en-US')} kg`, hex(FORCE_LOOK[a.kind]), high));
        text.position.copy(a.kind === 'up' ? from : to).addScaledVector(a.kind === 'up' ? dir.clone().negate() : dir, high * 0.8);
        marks.add(text);
      });
    }
    redrawRef.current();
    // The cases belong to the result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showTags, forceCase, mode, roofModel, roofResult, trussModel, trussResult, boundsInfo, isMobile, tr]);

  // Picking a member only changes its colours; the model is not built again
  useEffect(() => {
    const old = pickedRef.current;
    pickedRef.current = selectedId;
    [old, selectedId].forEach((id) => {
      if (id) paintRef.current.get(id)?.forEach(({ part, look }) => (part.material = look(id === selectedId)));
    });
    redrawRef.current();
  }, [selectedId]);

  return (
    <div className="viewport-stage">
      <div ref={containerRef} className="viewport-canvas" />

      <div className="viewport-toolbar">
        <button type="button" className="btn-sm btn-view" onClick={() => setView('iso')} title={tr('มุมมองไอโซเมตริก', 'Isometric view')} aria-label={tr('มุมมองไอโซเมตริก', 'Isometric view')}><IconViewIso /></button>
        <button type="button" className="btn-sm btn-view" onClick={() => setView('top')} title={tr('มุมมองด้านบน', 'Top view')} aria-label={tr('มุมมองด้านบน', 'Top view')}><IconViewTop /></button>
        {!isMobile && (
          <>
            <button type="button" className="btn-sm btn-view" onClick={() => setView('front')} title={tr('มุมมองด้านหน้า', 'Front view')} aria-label={tr('มุมมองด้านหน้า', 'Front view')}><IconViewFront /></button>
            <button type="button" className="btn-sm btn-view" onClick={() => setView('side')} title={tr('มุมมองด้านข้าง', 'Side view')} aria-label={tr('มุมมองด้านข้าง', 'Side view')}><IconViewSide /></button>
          </>
        )}
        <span className="toolbar-sep" />
        <button
          type="button"
          className={`btn-sm ${viewMode === 'shaded' ? 'active' : ''}`}
          onClick={() => setViewMode('shaded')}
        >
          <IconShaded /> {tr('ทึบ', 'Shaded')}
        </button>
        <button
          type="button"
          className={`btn-sm ${viewMode === 'hidden' ? 'active' : ''}`}
          onClick={() => setViewMode('hidden')}
        >
          <IconHiddenLine /> {tr('ลายเส้น', 'Hidden')}
        </button>
        <button
          type="button"
          className={`btn-sm ${viewMode === 'wireframe' ? 'active' : ''}`}
          onClick={() => setViewMode('wireframe')}
        >
          <IconWireframe /> {tr('เส้นลวด', 'Wire')}
        </button>
        <span className="toolbar-sep" />
        <button
          type="button"
          className={`btn-sm ${colorMode === 'group' ? 'active' : ''}`}
          onClick={() => setColorMode('group')}
        >
          <IconPalette /> {tr('กลุ่ม', 'Group')}
        </button>
        {!isMobile && (
          <button
            type="button"
            className={`btn-sm ${colorMode === 'section' ? 'active' : ''}`}
            onClick={() => setColorMode('section')}
          >
            <IconSection /> {tr('หน้าตัด', 'Sec')}
          </button>
        )}
        <button
          type="button"
          className={`btn-sm ${colorMode === 'dc' ? 'active' : ''}`}
          onClick={() => setColorMode('dc')}
        >
          <IconRatio /> D/C
        </button>
        <button
          type="button"
          className={`btn-sm ${showDeformed ? 'active' : ''}`}
          onClick={() => setShowDeformed((v) => !v)}
        >
          <IconDeflection /> {tr('แอ่นตัว', 'SLS')}
        </button>
        <button
          type="button"
          className={`btn-sm ${loadCase ? 'active' : ''}`}
          aria-pressed={!!loadCase}
          title={tr('แสดงแรงกระทำบนผิวหลังคา', 'Show the loads on the roof')}
          onClick={() => setLoadCase((v) => (v ? null : 'all'))}
        >
          <IconLoads /> {tr('แรง', 'Loads')}
        </button>
        <button
          type="button"
          className={`btn-sm ${forceCase ? 'active' : ''}`}
          aria-pressed={!!forceCase}
          title={tr('แสดงแรงลงหัวเสา ลูกศรยาวตามค่าแรง', 'Show the forces on the columns, arrows as long as the force', 'ສະແດງແຮງລົງຫົວເສົາ ລູກສອນຍາວຕາມຄ່າແຮງ')}
          onClick={() => setForceCase((v) => (v ? null : 'SLS'))}
        >
          <IconColumnForce /> {tr('แรงลงเสา', 'Column forces', 'ແຮງລົງເສົາ')}
        </button>
        <button
          type="button"
          className={`btn-sm ${showTags ? 'active' : ''}`}
          aria-pressed={showTags}
          title={tr('แสดงป้ายชื่อกลุ่มและหน้าตัด', 'Show group and section tags', 'ສະແດງປ້າຍຊື່ກຸ່ມ ແລະ ໜ້າຕັດ')}
          onClick={() => {
            localStorage.setItem(TAGS_KEY, showTags ? '0' : '1');
            setShowTags(!showTags);
          }}
        >
          <IconTag /> {tr('ป้าย', 'Tags', 'ປ້າຍ')}
        </button>
        {!isMobile && (
          <button
            type="button"
            className={`btn-sm ${showSupports ? 'active' : ''}`}
            onClick={() => setShowSupports((v) => !v)}
          >
            <IconSupport /> {tr('หัวเสา', 'Supports')}
          </button>
        )}
      </div>

      {loadCase && cladding && (
        <div className="viewport-loads">
          <select aria-label={tr('กรณีน้ำหนักที่แสดง', 'Load case shown')} value={cladding.cases.some((c) => c.id === loadCase) ? loadCase : 'all'} onChange={(e) => setLoadCase(e.target.value)}>
            <option value="all">{tr('ทุกแรงหลัก ซ้อนเป็นชั้น', 'All basic loads, in layers')}</option>
            {cladding.cases.map((c) => <option key={c.id} value={c.id}>{tr(c.th, c.en)}</option>)}
          </select>
          <div>
            {(Object.keys(LOAD_NAME) as LoadKind[]).map((k) => (
              <span key={k}><i style={{ background: LOAD_COLOR[k] }} /> {tr(...LOAD_NAME[k])}</span>
            ))}
          </div>
        </div>
      )}

      {forceCase && (
        <div className="viewport-loads viewport-forces">
          <select aria-label={tr('กรณีของแรงลงหัวเสา', 'Case of the column forces', 'ກໍລະນີຂອງແຮງລົງຫົວເສົາ')} value={forceCases.some((c) => c.id === forceCase) ? forceCase : 'SLS'} onChange={(e) => setForceCase(e.target.value)}>
            {forceCases.map((c) => <option key={c.id} value={c.id}>{c.id}: {c.name}</option>)}
          </select>
          <div>
            <span><i style={{ background: hex(FORCE_LOOK.down) }} /> {tr('กดลง', 'Down', 'ກົດລົງ')}</span>
            <span><i style={{ background: hex(FORCE_LOOK.up) }} /> {tr('ยกขึ้น', 'Uplift', 'ຍົກຂຶ້ນ')}</span>
            <span><i style={{ background: hex(FORCE_LOOK.side) }} /> {tr('แรงราบ', 'Horizontal', 'ແຮງລາບ')}</span>
          </div>
        </div>
      )}

      {colorMode === 'dc' && (
        <div className="viewport-legend">
          <span><i style={{ background: '#3b82f6' }} /> &le;0.5</span>
          <span><i style={{ background: '#10b981' }} /> &le;0.85</span>
          <span><i style={{ background: '#f59e0b' }} /> &le;1.0</span>
          <span><i style={{ background: '#e11d48' }} /> &gt;1.0</span>
        </div>
      )}

      {!isMobile && (
        <div className="viewport-hint">
          {tr(
            'ลากซ้าย: หมุน 3D · ลากขวา/Shift: เลื่อน · สกรอลล์: ซูม · คลิกชิ้นส่วน: ตรวจ AISC 360',
            'Left-drag: Orbit · Right-drag/Shift: Pan · Scroll: Zoom · Click member: Inspect'
          )}
        </div>
      )}
    </div>
  );
}
