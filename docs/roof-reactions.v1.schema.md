# `roof-reactions.v1.json` — Exchange Contract (GO SteelRoof ↔ RC-FloorFEM)

Standard JSON contract for transferring column-head / eave support reactions from **GO SteelRoof & SteelTruss 3D FEM** into **RC-FloorFEM ACI 318-25** (top-storey point loads on beams/columns).

## Coordinate & Sign Convention
- **Units:** Length in meters (`m`), Force in kilograms-force (`kgf`).
- **Coordinates:** `(x, y)` in meters. After an `rc-columns.v1` import they are the coordinates of the RC model, else they start at the roof plan origin `(0, 0)`.
- **Level:** `z` is the level of the column head: the `elevationM` of the imported storey plus the support height in the roof model.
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

## What RC-FloorFEM does with it
- `DL` goes to its dead load and `Lr` to its live load, on the column within 0.10 m (or within the column face), else on the beam within 0.15 m. A support with neither is listed and left out.
- Uplift, horizontal force and the wind part of the downward force are shown as warnings only, since RC-FloorFEM has no wind case.
- A roof drawn in its own coordinates (and a truss file, which always starts at `0, 0`) is shifted, and turned 90° if needed, onto the most columns. The user confirms the positions.

---

# `rc-columns.v1.json`: columns from RC-FloorFEM

```json
{
  "schema": "buildsmart.rc-columns.v1",
  "exportedAt": "2026-12-29T09:00:00.000Z",
  "sourceApp": "rc-floorfem-aci318-25",
  "projectName": "House",
  "storeyId": "ST_2F",
  "storeyName": "2F",
  "elevationM": 3.2,
  "units": { "length": "m" },
  "planBounds": { "minX": 0, "minY": 0, "maxX": 11.5, "maxY": 10 },
  "columns": [{ "id": "C_0_0", "label": "C2", "x": 0, "y": 0, "sizeX": 0.25, "sizeY": 0.25 }]
}
```

`elevationM` is the level of the column heads. At least two columns are needed.

Both repositories keep the same real pair of files in `src/engine/__tests__/fixtures/` and test against them. When the
contract changes, update both copies.
