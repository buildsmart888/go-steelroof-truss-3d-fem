import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { RoofModel } from '../engine/fem3dSolver';
import type {
  RoofAnalysisResult,
  RoofMemberGroup,
  TrussAnalysisResult,
  TrussMemberGroup,
  TrussModel,
} from '../types/steel';

const ROOF_COLORS: Record<RoofMemberGroup, number> = {
  eave: 0x2563eb,
  rafter: 0x059669,
  king: 0xd97706,
  ridge: 0x7c3aed,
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

function dcToColor(dc: number): number {
  if (dc > 1.0) return 0xe11d48; // crimson fail
  if (dc > 0.85) return 0xf59e0b; // amber warning
  if (dc > 0.5) return 0x10b981; // emerald good
  return 0x3b82f6; // blue low utilization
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [colorMode, setColorMode] = useState<'type' | 'dc'>('type');
  const [showDeformed, setShowDeformed] = useState(false);

  const camStateRef = useRef({
    theta: Math.PI / 4,
    phi: Math.PI / 3.1,
    radius: 18,
    target: new THREE.Vector3(4, 1.5, 6),
  });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);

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
  };

  const setView = (preset: 'iso' | 'top' | 'front' | 'side') => {
    const c = camStateRef.current;
    if (preset === 'iso') {
      c.theta = Math.PI / 4;
      c.phi = Math.PI / 3.1;
    } else if (preset === 'top') {
      c.theta = 0;
      c.phi = 0.04;
    } else if (preset === 'front') {
      c.theta = Math.PI / 2;
      c.phi = Math.PI / 2 - 0.04;
    } else if (preset === 'side') {
      c.theta = 0;
      c.phi = Math.PI / 2 - 0.04;
    }
    applyCamera();
  };

  // Init Three.js once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, (el.clientWidth || 800) / (el.clientHeight || 500), 0.1, 300);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(el.clientWidth || 800, el.clientHeight || 500);
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const amb = new THREE.AmbientLight(0xffffff, 0.72);
    const dir = new THREE.DirectionalLight(0xffffff, 0.7);
    dir.position.set(16, 28, 18);
    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.3);
    dir2.position.set(-14, 10, -12);
    scene.add(amb, dir, dir2);

    const group = new THREE.Group();
    scene.add(group);

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    groupRef.current = group;

    let dragging = false;
    let panMode = false;
    let moved = false;
    let prevX = 0;
    let prevY = 0;

    const dom = renderer.domElement;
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
        c.phi = Math.max(0.05, Math.min(Math.PI - 0.1, c.phi - dy * 0.008));
      }
      applyCamera();
    };
    const onUp = (e: MouseEvent) => {
      if (!moved && dragging && groupRef.current && cameraRef.current) {
        const rect = dom.getBoundingClientRect();
        const mouse = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(mouse, cameraRef.current);
        const hits = raycaster.intersectObjects(groupRef.current.children, true);
        const hit = hits.find((h) => h.object.userData?.memberId);
        onSelectMember(hit ? (hit.object.userData.memberId as string) : null);
      }
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camStateRef.current.radius = Math.max(
        3,
        Math.min(80, camStateRef.current.radius * (e.deltaY > 0 ? 1.1 : 0.91))
      );
      applyCamera();
    };
    const onContext = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onContext);

    const onResize = () => {
      if (!el) return;
      const w = el.clientWidth || 800;
      const h = el.clientHeight || 500;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      dom.removeEventListener('mousedown', onDown);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContext);
      window.removeEventListener('resize', onResize);
      renderer.dispose();
    };
  }, []);

  // Rebuild geometry whenever model, results, theme, colorMode, or selection changes
  useEffect(() => {
    const scene = sceneRef.current;
    const group = groupRef.current;
    if (!scene || !group) return;

    scene.background = new THREE.Color(theme === 'dark' ? 0x020617 : 0xf8fafc);

    // Clear previous meshes
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
    }

    // Ground grid
    const grid = new THREE.GridHelper(
      36,
      36,
      theme === 'dark' ? 0x334155 : 0x94a3b8,
      theme === 'dark' ? 0x1e293b : 0xe2e8f0
    );
    grid.position.y = -0.02;
    group.add(grid);

    const addBar = (
      p1: THREE.Vector3,
      p2: THREE.Vector3,
      wM: number,
      hM: number,
      colorHex: number,
      memberId?: string,
      isSelected = false
    ) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      if (len < 1e-4) return;
      const geom = new THREE.BoxGeometry(Math.max(0.04, wM), Math.max(0.05, hM), len);
      const mat = new THREE.MeshStandardMaterial({
        color: isSelected ? 0xfacc15 : colorHex,
        roughness: 0.45,
        metalness: 0.25,
      });
      const mesh = new THREE.Mesh(geom, mat);
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      mesh.position.copy(mid);
      mesh.lookAt(p2);
      if (memberId) mesh.userData.memberId = memberId;
      group.add(mesh);
    };

    const addSupportCone = (x: number, y: number, z: number) => {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.34, 4),
        new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5 })
      );
      cone.position.set(x, y - 0.17, z);
      group.add(cone);
    };

    if (mode === 'roof' && roofModel && roofResult) {
      const { nodes, supports, inp } = roofModel;
      const sls = roofResult.dispByCase['SLS'];
      const deflScale = 45;

      // Map structural (x, y, z-up) -> Three.js (x, z-up -> y, y -> z)
      const toV3 = (nid: number, deformed: boolean) => {
        const nd = nodes[nid];
        if (!deformed || !sls) return new THREE.Vector3(nd.x, nd.z, nd.y);
        return new THREE.Vector3(
          nd.x + sls[nid * 6] * deflScale,
          nd.z + sls[nid * 6 + 2] * deflScale,
          nd.y + sls[nid * 6 + 1] * deflScale
        );
      };

      roofResult.elemResults.forEach((e) => {
        const col = colorMode === 'dc' ? dcToColor(e.dc) : ROOF_COLORS[e.group];
        const bM = Math.max(0.04, e.sec.b / 1000);
        const dM = Math.max(0.05, e.sec.d / 1000);
        addBar(toV3(e.n1, showDeformed), toV3(e.n2, showDeformed), bM, dM, col, e.id, e.id === selectedId);
      });

      supports.forEach((s) => addSupportCone(s.x, s.z, s.y));

      camStateRef.current.target.set(inp.W / 2, 1.4, inp.L / 2);
      grid.position.set(inp.W / 2, -0.02, inp.L / 2);
      applyCamera();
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
          const col = colorMode === 'dc' ? dcToColor(m.dc) : TRUSS_COLORS[m.group];
          addBar(
            p1,
            p2,
            Math.max(0.045, m.sec.b / 1000),
            Math.max(0.055, m.sec.d / 1000),
            col,
            m.id,
            m.id === selectedId
          );
        });

        const supL = nodes[trussModel.supLeftId];
        const supR = nodes[trussModel.supRightId];
        addSupportCone(supL.x, supL.z, zOff);
        addSupportCone(supR.x, supR.z, zOff);
      }

      // Longitudinal purlin tie lines across bays along top chord nodes
      if (inp.nBays > 1) {
        const lineMat = new THREE.LineBasicMaterial({ color: 0x94a3b8 });
        trussModel.topIds.forEach((nid) => {
          const nd = nodes[nid];
          const pts = [
            new THREE.Vector3(nd.x, nd.z, 0),
            new THREE.Vector3(nd.x, nd.z, (inp.nBays - 1) * inp.spacing),
          ];
          group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
        });
      }

      const midZ = ((inp.nBays - 1) * inp.spacing) / 2;
      camStateRef.current.target.set(inp.span / 2, inp.rise / 2 + 0.4, midZ);
      grid.position.set(inp.span / 2, -0.02, midZ);
      applyCamera();
    }
  }, [mode, roofModel, roofResult, trussModel, trussResult, theme, colorMode, showDeformed, selectedId]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 480 }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: 480 }} />

      <div className="viewport-toolbar">
        <button className="btn-sm" onClick={() => setView('iso')}>Iso</button>
        <button className="btn-sm" onClick={() => setView('top')}>Top</button>
        <button className="btn-sm" onClick={() => setView('front')}>Front</button>
        <button className="btn-sm" onClick={() => setView('side')}>Side</button>
        <span className="toolbar-sep" />
        <button
          className={`btn-sm ${colorMode === 'type' ? 'active' : ''}`}
          onClick={() => setColorMode('type')}
        >
          สีตามกลุ่มเหล็ก
        </button>
        <button
          className={`btn-sm ${colorMode === 'dc' ? 'active' : ''}`}
          onClick={() => setColorMode('dc')}
        >
          สีตาม D/C Ratio
        </button>
        <button
          className={`btn-sm ${showDeformed ? 'active' : ''}`}
          onClick={() => setShowDeformed((v) => !v)}
        >
          {showDeformed ? 'ซ่อนการแอ่นตัว' : 'แสดงการแอ่นตัว (SLS)'}
        </button>
      </div>

      <div className="viewport-hint">
        ลากซ้าย: หมุน 3D · ลากขวา/Shift: เลื่อน · สกรอลล์: ซูม · คลิกชิ้นส่วน: ตรวจสอบผล
      </div>
    </div>
  );
}
