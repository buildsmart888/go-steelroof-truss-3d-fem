# GO SteelRoof & SteelTruss 3D FEM

3D Space Frame & 2D Truss Structural Analysis, AISC 360-22 & Thai Ministerial Regulation B.E. 2566 Design, and **RC-FloorFEM ACI 318-25** Exchange (`buildsmart.roof-reactions.v1`).

## Engineering Upgrades (Audited from Single-HTML Prototype)
- **AISC 360-22 Flexural Strength (`src/engine/aisc360.ts`)**: Full flange/wall compactness classification (`Compact` / `Non-compact` / `Slender`), Lateral-Torsional Buckling (LTB) from actual unbraced length $L_b$, conservative AISI S100 effective-section reduction for G450 cold-formed purlins, and AISC G6 shear area ($0.5 A_g$) for circular pipes.
- **3D Space Frame FEM (`src/engine/fem3dSolver.ts`)**:
  - Wind pressure/suction applied **normal to sloped roof members** (capturing real horizontal wind thrust).
  - True **relative midspan deflection** (Hermite end-rotation + exact $\frac{5 w L^4}{384 E I}$ uniform-load sag).
  - Explicit **Stability & Mechanism Detector** (`StabilityReport`) instead of silently masking singular DOFs.
- **2D Truss & Frame Solver (`src/engine/truss2dSolver.ts`)**: Fixed-End Moments ($\pm w L^2 / 12$) on top chords in `frame` mode + normal wind loads + stability reporting.
- **RC-FloorFEM Ecosystem Integration**:
  - `docs/roof-reactions.v1.schema.md` & `src/types/roofReactions.ts` — Standard JSON contract for exporting column-head reactions ($F_x, F_y, F_{z,\text{down}}$) into RC-FloorFEM.
  - `supabase/migration_shared_suite.sql` — Backwards-compatible migration to share Supabase Auth & Cloud Projects (`app_type`) with `rc-floorfem-aci318-25`.

## Quick Start
```bash
npm install
npm test
npm run dev
npm run build
```
