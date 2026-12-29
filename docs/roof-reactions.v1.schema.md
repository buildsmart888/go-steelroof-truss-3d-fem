# `roof-reactions.v1.json` — Exchange Contract (GO SteelRoof ↔ RC-FloorFEM)

Standard JSON contract for transferring column-head / eave support reactions from **GO SteelRoof & SteelTruss 3D FEM** into **RC-FloorFEM ACI 318-25** (top-storey point loads on beams/columns).

## Coordinate & Sign Convention
- **Units:** Length in meters (`m`), Force in kilograms-force (`kgf`).
- **Coordinates:** Plan coordinates `(x, y)` in meters relative to roof plan origin `(0, 0)`.
- **Force Direction (Applied Load on Supporting RC Structure):**
  - `fzDownKgf > 0` = **Downward gravity/pressure load** acting ON the RC column/beam (compression).
  - `fzDownKgf < 0` = **Upward wind uplift** pulling UP on the RC column/beam (tension/anchorage).
  - `fxKgf`, `fyKgf` = **Horizontal thrust** acting ON the RC column/beam along global `+X` / `+Y`.
  - *(Note: Reaction of support on roof is `R`; action of roof on RC structure is `-R`. This contract explicitly stores `actionOnSupport` so RC-FloorFEM can apply `fzDownKgf` directly as a downward point load without sign confusion.)*

- **`restraint`** (optional): horizontal restraint assumed at the column head: `pin`, `rollerX` (free in X), `rollerY`, `rollerXY` or `spring`. Missing means `pin`. The vertical direction is always held.
- `x`, `y` are the real column positions, also when the roof model moved the head by a few centimetres onto a beam line.

## Schema (`v1`)
```json
{
  "schema": "buildsmart.roof-reactions.v1",
  "exportedAt": "2026-12-25T10:00:00.000Z",
  "sourceApp": "go-steelroof-truss-3d-fem",
  "sourceVersion": "0.1.0",
  "module": "roof",
  "projectName": "Hip Roof 8x12m",
  "designStandard": {
    "method": "LRFD",
    "loadCode": "thai2566",
    "steelGrade": "SS400"
  },
  "units": {
    "length": "m",
    "force": "kgf"
  },
  "planBounds": {
    "minX": 0,
    "minY": 0,
    "maxX": 8.0,
    "maxY": 12.0
  },
  "supports": [
    {
      "id": "S1",
      "label": "C1",
      "x": 0.0,
      "y": 0.0,
      "z": 0.0,
      "restraint": "pin",
      "unfactored": {
        "DL": { "fxKgf": 12.5, "fyKgf": -8.2, "fzDownKgf": 640.0 },
        "Lr": { "fxKgf": 4.1, "fyKgf": -2.7, "fzDownKgf": 280.0 },
        "Wp": { "fxKgf": 95.0, "fyKgf": 0.0, "fzDownKgf": 180.0 },
        "Wm": { "fxKgf": -70.0, "fyKgf": 0.0, "fzDownKgf": -410.0 }
      },
      "envelope": {
        "serviceDownKgf": 920.0,
        "maxFactoredDownKgf": 1372.0,
        "maxFactoredUpliftKgf": -80.0,
        "maxHorizontalKgf": 152.0
      }
    }
  ],
  "totals": {
    "totalSteelWeightKg": 1280.5,
    "totalServiceDownKgf": 11040.0,
    "supportCount": 12
  }
}
```

`unfactored.windCases` (optional): the same action for each directional wind case (`X+d`, `X+u`, `X−d`, …), present
when the project uses wind by roof slope. Values are at the input wind pressure `wl`, unfactored. `d` is the case with the
largest pressure and `u` the case with the largest suction. The `envelope` already includes these cases.

