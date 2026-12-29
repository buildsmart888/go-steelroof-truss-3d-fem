import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { RoofModel } from '../engine/fem3dSolver';
import { barAxes, sectionOutline, type V3 } from '../engine/sectionOutline';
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
  IconDeflection,
  IconHiddenLine,
  IconPalette,
  IconRatio,
  IconSection,
  IconShaded,
  IconSupport,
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

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
      else mesh.material.dispose();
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
}: Viewport3DProps) {
  const isMobile = useIsMobile();
  const { tr } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode3D>('shaded');
  const [colorMode, setColorMode] = useState<ColorMode3D>('group');
  const [showDeformed, setShowDeformed] = useState(false);
  const [showSupports, setShowSupports] = useState(true);

  const camStateRef = useRef({
    theta: Math.PI / 4,
    phi: Math.PI / 3.0,
    radius: 19,
    target: new THREE.Vector3(4, 1.4, 6),
  });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);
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
    c.target.set(boundsInfo.cx, boundsInfo.cy, boundsInfo.cz);
    c.radius = boundsInfo.radius;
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
    scene.add(group);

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

    const addSupportPedestal = (x: number, y: number, z: number, slides = false) => {
      const cone = new THREE.Mesh(
        slides ? new THREE.SphereGeometry(0.15, 20, 14) : new THREE.ConeGeometry(0.17, 0.32, 4),
        new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.45 })
      );
      cone.position.set(x, y - 0.16, z);
      group.add(cone);

      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.04, 0.32),
        new THREE.MeshStandardMaterial({ color: isDark ? 0x64748b : 0x334155, roughness: 0.6 })
      );
      plate.position.set(x, y - 0.34, z);
      group.add(plate);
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
        supports.forEach((s) => addSupportPedestal(s.x, s.z, s.y, s.type !== undefined && s.type !== 'pin'));
      }
    } else if (mode === 'truss' && trussModel && trussResult) {
      const { nodes, inp } = trussModel;
      const sls = trussResult.dispByCase['SLS'];
      const dpn = inp.modelMode === 'frame' ? 3 : 2;
      const deflScale = 35;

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

        if (showSupports) {
          const supL = nodes[trussModel.supLeftId];
          const supR = nodes[trussModel.supRightId];
          addSupportPedestal(supL.x, supL.z, zOff);
          addSupportPedestal(supR.x, supR.z, zOff);
        }
      }

      if (inp.nBays > 1) {
        const lineMat = new THREE.LineBasicMaterial({ color: isDark ? 0x64748b : 0x94a3b8 });
        trussModel.topIds.forEach((nid) => {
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
