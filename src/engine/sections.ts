import type { RoofMemberGroup, SteelGrade, SteelGradeId, SteelSection, TrussMemberGroup } from '../types/steel';

export const STEEL_GRADES: Record<SteelGradeId, SteelGrade> = {
  SS400: { name: 'SS400', Fy: 2400, Fu: 4000, E: 2.04e6 },
  A36: { name: 'ASTM A36', Fy: 2530, Fu: 4080, E: 2.04e6 },
  SS490: { name: 'SS490', Fy: 2800, Fu: 4900, E: 2.04e6 },
  SM490: { name: 'SM490', Fy: 3200, Fu: 5000, E: 2.04e6 },
};

export const SECTIONS: SteelSection[] = [
  // Galvanized High-Tensile Cold-Formed Purlins (G450)
  { id: 'GC-75x40x12x1.0', name: 'แปกัลวาไนซ์ C75×40×12×1.0 (G450)', type: 'C', d: 75, b: 40, c: 12, t: 1.0, A: 1.72, Ix: 15.2, Iy: 3.12, Sx: 4.05, Sy: 1.15, Zx: 4.78, Zy: 1.82, rx: 2.97, ry: 1.35, w: 1.35, priceKg: 48, FyOvr: 4500, isColdFormed: true },
  { id: 'GC-100x40x12x1.0', name: 'แปกัลวาไนซ์ C100×40×12×1.0 (G450)', type: 'C', d: 100, b: 40, c: 12, t: 1.0, A: 1.97, Ix: 30.1, Iy: 3.41, Sx: 6.02, Sy: 1.22, Zx: 7.12, Zy: 1.95, rx: 3.91, ry: 1.32, w: 1.55, priceKg: 48, FyOvr: 4500, isColdFormed: true },
  { id: 'GC-100x50x15x1.2', name: 'แปกัลวาไนซ์ C100×50×15×1.2 (G450)', type: 'C', d: 100, b: 50, c: 15, t: 1.2, A: 2.66, Ix: 41.8, Iy: 7.65, Sx: 8.36, Sy: 2.24, Zx: 9.75, Zy: 3.55, rx: 3.96, ry: 1.70, w: 2.09, priceKg: 48, FyOvr: 4500, isColdFormed: true },
  { id: 'GC-125x50x15x1.5', name: 'แปกัลวาไนซ์ C125×50×15×1.5 (G450)', type: 'C', d: 125, b: 50, c: 15, t: 1.5, A: 3.68, Ix: 86.2, Iy: 9.85, Sx: 13.8, Sy: 2.84, Zx: 16.2, Zy: 4.48, rx: 4.84, ry: 1.64, w: 2.89, priceKg: 48, FyOvr: 4500, isColdFormed: true },
  { id: 'GZ-100x50x15x1.2', name: 'แปกัลวาไนซ์ Z100×50×15×1.2 (G450)', type: 'Z', d: 100, b: 50, c: 15, t: 1.2, A: 2.66, Ix: 41.8, Iy: 8.10, Sx: 8.36, Sy: 2.38, Zx: 9.80, Zy: 3.65, rx: 3.96, ry: 1.75, w: 2.09, priceKg: 49, FyOvr: 4500, isColdFormed: true },

  // Light Lip Channels (C)
  { id: 'C-75x45x15x2.3', name: 'C-75×45×15×2.3', type: 'C', d: 75, b: 45, c: 15, t: 2.3, A: 4.14, Ix: 37.1, Iy: 11.4, Sx: 9.90, Sy: 3.62, Zx: 11.7, Zy: 5.50, rx: 2.99, ry: 1.66, w: 3.25, priceKg: 34 },
  { id: 'C-100x50x20x2.3', name: 'C-100×50×20×2.3', type: 'C', d: 100, b: 50, c: 20, t: 2.3, A: 5.17, Ix: 80.7, Iy: 19.0, Sx: 16.1, Sy: 5.81, Zx: 19.0, Zy: 8.80, rx: 3.95, ry: 1.92, w: 4.06, priceKg: 34 },
  { id: 'C-100x50x20x3.2', name: 'C-100×50×20×3.2', type: 'C', d: 100, b: 50, c: 20, t: 3.2, A: 7.01, Ix: 107.0, Iy: 24.5, Sx: 21.3, Sy: 7.50, Zx: 25.4, Zy: 11.4, rx: 3.90, ry: 1.87, w: 5.50, priceKg: 34 },
  { id: 'C-125x50x20x3.2', name: 'C-125×50×20×3.2', type: 'C', d: 125, b: 50, c: 20, t: 3.2, A: 7.81, Ix: 181.0, Iy: 26.6, Sx: 29.0, Sy: 7.86, Zx: 34.8, Zy: 12.1, rx: 4.82, ry: 1.85, w: 6.13, priceKg: 34 },
  { id: 'C-150x50x20x3.2', name: 'C-150×50×20×3.2', type: 'C', d: 150, b: 50, c: 20, t: 3.2, A: 8.61, Ix: 280.0, Iy: 28.3, Sx: 37.4, Sy: 8.15, Zx: 45.2, Zy: 12.6, rx: 5.71, ry: 1.81, w: 6.76, priceKg: 34 },
  { id: 'C-150x65x20x3.2', name: 'C-150×65×20×3.2', type: 'C', d: 150, b: 65, c: 20, t: 3.2, A: 9.57, Ix: 332.0, Iy: 53.8, Sx: 44.3, Sy: 12.2, Zx: 52.3, Zy: 18.8, rx: 5.89, ry: 2.37, w: 7.51, priceKg: 34 },

  // Double Lip Channels (2C Boxed)
  { id: '2C-100x50x3.2', name: '2C-100×50×20×3.2', type: '2C', d: 100, b: 100, c: 20, t: 3.2, A: 14.02, Ix: 214.0, Iy: 196.0, Sx: 42.6, Sy: 39.2, Zx: 50.8, Zy: 44.5, rx: 3.90, ry: 3.74, w: 11.00, priceKg: 36 },
  { id: '2C-125x50x3.2', name: '2C-125×50×20×3.2', type: '2C', d: 125, b: 100, c: 20, t: 3.2, A: 15.62, Ix: 362.0, Iy: 224.0, Sx: 58.0, Sy: 44.8, Zx: 69.6, Zy: 50.6, rx: 4.82, ry: 3.79, w: 12.26, priceKg: 36 },
  { id: '2C-150x50x3.2', name: '2C-150×50×20×3.2', type: '2C', d: 150, b: 100, c: 20, t: 3.2, A: 17.22, Ix: 560.0, Iy: 254.0, Sx: 74.8, Sy: 50.8, Zx: 90.4, Zy: 57.5, rx: 5.71, ry: 3.84, w: 13.52, priceKg: 36 },

  // Hollow Square & Rectangular Steel Boxes (BOX)
  { id: 'BOX-25x25x1.6', name: 'BOX 25×25×1.6', type: 'BOX', d: 25, b: 25, t: 1.6, A: 1.44, Ix: 1.29, Iy: 1.29, Sx: 1.03, Sy: 1.03, Zx: 1.26, Zy: 1.26, rx: 0.95, ry: 0.95, w: 1.13, priceKg: 34 },
  { id: 'BOX-50x50x2.3', name: 'BOX 50×50×2.3', type: 'BOX', d: 50, b: 50, t: 2.3, A: 4.29, Ix: 16.0, Iy: 16.0, Sx: 6.40, Sy: 6.40, Zx: 7.62, Zy: 7.62, rx: 1.93, ry: 1.93, w: 3.37, priceKg: 33 },
  { id: 'BOX-50x50x3.2', name: 'BOX 50×50×3.2', type: 'BOX', d: 50, b: 50, t: 3.2, A: 5.78, Ix: 20.8, Iy: 20.8, Sx: 8.32, Sy: 8.32, Zx: 10.1, Zy: 10.1, rx: 1.90, ry: 1.90, w: 4.54, priceKg: 33 },
  { id: 'BOX-75x38x2.3', name: 'BOX 75×38×2.3', type: 'BOX', d: 75, b: 38, t: 2.3, A: 4.94, Ix: 36.1, Iy: 12.1, Sx: 9.63, Sy: 6.37, Zx: 11.9, Zy: 7.50, rx: 2.70, ry: 1.56, w: 3.88, priceKg: 33 },
  { id: 'BOX-75x75x2.3', name: 'BOX 75×75×2.3', type: 'BOX', d: 75, b: 75, t: 2.3, A: 6.59, Ix: 57.1, Iy: 57.1, Sx: 15.2, Sy: 15.2, Zx: 17.9, Zy: 17.9, rx: 2.94, ry: 2.94, w: 5.17, priceKg: 33 },
  { id: 'BOX-75x75x3.2', name: 'BOX 75×75×3.2', type: 'BOX', d: 75, b: 75, t: 3.2, A: 8.98, Ix: 76.7, Iy: 76.7, Sx: 20.5, Sy: 20.5, Zx: 24.3, Zy: 24.3, rx: 2.92, ry: 2.92, w: 7.05, priceKg: 33 },
  { id: 'BOX-100x50x3.2', name: 'BOX 100×50×3.2', type: 'BOX', d: 100, b: 50, t: 3.2, A: 8.98, Ix: 116.0, Iy: 38.4, Sx: 23.2, Sy: 15.4, Zx: 28.5, Zy: 17.9, rx: 3.59, ry: 2.07, w: 7.05, priceKg: 33 },
  { id: 'BOX-100x100x3.2', name: 'BOX 100×100×3.2', type: 'BOX', d: 100, b: 100, t: 3.2, A: 12.18, Ix: 190.0, Iy: 190.0, Sx: 38.0, Sy: 38.0, Zx: 44.3, Zy: 44.3, rx: 3.95, ry: 3.95, w: 9.56, priceKg: 33 },
  { id: 'BOX-100x100x4.5', name: 'BOX 100×100×4.5', type: 'BOX', d: 100, b: 100, t: 4.5, A: 16.60, Ix: 251.0, Iy: 251.0, Sx: 50.2, Sy: 50.2, Zx: 59.1, Zy: 59.1, rx: 3.89, ry: 3.89, w: 13.0, priceKg: 34 },
  { id: 'BOX-125x75x3.2', name: 'BOX 125×75×3.2', type: 'BOX', d: 125, b: 75, t: 3.2, A: 12.18, Ix: 263.0, Iy: 119.0, Sx: 42.1, Sy: 31.7, Zx: 50.7, Zy: 36.6, rx: 4.65, ry: 3.13, w: 9.56, priceKg: 34 },
  { id: 'BOX-150x75x3.2', name: 'BOX 150×75×3.2', type: 'BOX', d: 150, b: 75, t: 3.2, A: 13.78, Ix: 414.0, Iy: 141.0, Sx: 55.2, Sy: 37.6, Zx: 67.2, Zy: 43.2, rx: 5.48, ry: 3.20, w: 10.8, priceKg: 34 },
  { id: 'BOX-150x100x4.5', name: 'BOX 150×100×4.5', type: 'BOX', d: 150, b: 100, t: 4.5, A: 21.10, Ix: 669.0, Iy: 353.0, Sx: 89.2, Sy: 70.6, Zx: 107.0, Zy: 80.7, rx: 5.63, ry: 4.09, w: 16.6, priceKg: 34 },
  { id: 'BOX-200x100x4.5', name: 'BOX 200×100×4.5', type: 'BOX', d: 200, b: 100, t: 4.5, A: 25.60, Ix: 1360.0, Iy: 454.0, Sx: 136.0, Sy: 90.8, Zx: 164.0, Zy: 103.0, rx: 7.29, ry: 4.21, w: 20.1, priceKg: 34 },

  // Wide Flange / H-Beams (H - Thai SYS Standard)
  { id: 'H-100x100x6x8', name: 'H-100×100×6×8', type: 'H', d: 100, b: 100, tw: 6, tf: 8, t: 8, A: 21.59, Ix: 378, Iy: 134, Sx: 75.6, Sy: 26.7, Zx: 86.4, Zy: 41.2, rx: 4.18, ry: 2.49, w: 17.2, priceKg: 36 },
  { id: 'H-125x125x6.5x9', name: 'H-125×125×6.5×9', type: 'H', d: 125, b: 125, tw: 6.5, tf: 9, t: 9, A: 30.00, Ix: 839, Iy: 293, Sx: 134.0, Sy: 46.9, Zx: 152.0, Zy: 72.1, rx: 5.29, ry: 3.13, w: 23.8, priceKg: 36 },
  { id: 'H-150x150x7x10', name: 'H-150×150×7×10', type: 'H', d: 150, b: 150, tw: 7, tf: 10, t: 10, A: 39.65, Ix: 1620, Iy: 563, Sx: 216.0, Sy: 75.1, Zx: 244.0, Zy: 115.0, rx: 6.39, ry: 3.77, w: 31.5, priceKg: 36 },
  { id: 'H-200x100x5.5x8', name: 'H-200×100×5.5×8', type: 'H', d: 200, b: 100, tw: 5.5, tf: 8, t: 8, A: 27.16, Ix: 1840, Iy: 134, Sx: 184.0, Sy: 26.8, Zx: 209.0, Zy: 42.1, rx: 8.23, ry: 2.22, w: 21.3, priceKg: 36 },
  { id: 'H-250x125x6x9', name: 'H-250×125×6×9', type: 'H', d: 250, b: 125, tw: 6, tf: 9, t: 9, A: 37.66, Ix: 4050, Iy: 294, Sx: 324.0, Sy: 47.0, Zx: 367.0, Zy: 73.1, rx: 10.4, ry: 2.79, w: 29.6, priceKg: 36 },
  { id: 'H-300x150x6.5x9', name: 'H-300×150×6.5×9', type: 'H', d: 300, b: 150, tw: 6.5, tf: 9, t: 9, A: 46.78, Ix: 7210, Iy: 508, Sx: 481.0, Sy: 67.7, Zx: 542.0, Zy: 105.0, rx: 12.4, ry: 3.29, w: 36.7, priceKg: 36 },
  { id: 'H-200x200x8x12', name: 'H-200×200×8×12', type: 'H', d: 200, b: 200, tw: 8, tf: 12, t: 12, A: 63.53, Ix: 4720, Iy: 1600, Sx: 472.0, Sy: 160.0, Zx: 526.0, Zy: 244.0, rx: 8.62, ry: 5.02, w: 49.9, priceKg: 36 },

  // Equal Angles (L) & Double Angles (2L)
  { id: 'L-40x40x4', name: 'L-40×40×4', type: 'L', d: 40, b: 40, t: 4, A: 3.08, Ix: 4.47, Iy: 4.47, Sx: 1.55, Sy: 1.55, Zx: 2.75, Zy: 2.75, rx: 1.21, ry: 0.78, w: 2.42, priceKg: 33 },
  { id: 'L-50x50x4', name: 'L-50×50×4', type: 'L', d: 50, b: 50, t: 4, A: 3.89, Ix: 9.06, Iy: 9.06, Sx: 2.52, Sy: 2.52, Zx: 4.45, Zy: 4.45, rx: 1.53, ry: 0.98, w: 3.06, priceKg: 33 },
  { id: 'L-50x50x6', name: 'L-50×50×6', type: 'L', d: 50, b: 50, t: 6, A: 5.69, Ix: 12.6, Iy: 12.6, Sx: 3.55, Sy: 3.55, Zx: 6.32, Zy: 6.32, rx: 1.49, ry: 0.96, w: 4.43, priceKg: 33 },
  { id: 'L-65x65x6', name: 'L-65×65×6', type: 'L', d: 65, b: 65, t: 6, A: 7.53, Ix: 29.1, Iy: 29.1, Sx: 6.21, Sy: 6.21, Zx: 11.1, Zy: 11.1, rx: 1.97, ry: 1.26, w: 5.91, priceKg: 33 },
  { id: 'L-75x75x6', name: 'L-75×75×6', type: 'L', d: 75, b: 75, t: 6, A: 8.73, Ix: 46.1, Iy: 46.1, Sx: 8.47, Sy: 8.47, Zx: 15.1, Zy: 15.1, rx: 2.30, ry: 1.47, w: 6.85, priceKg: 33 },
  { id: '2L-50x50x4', name: '2L-50×50×4', type: '2L', d: 50, b: 108, t: 4, A: 7.78, Ix: 18.1, Iy: 34.8, Sx: 5.04, Sy: 6.45, Zx: 8.90, Zy: 10.6, rx: 1.53, ry: 2.11, w: 6.12, priceKg: 36 },
  { id: '2L-50x50x6', name: '2L-50×50×6', type: '2L', d: 50, b: 108, t: 6, A: 11.38, Ix: 25.2, Iy: 51.4, Sx: 7.10, Sy: 9.52, Zx: 12.6, Zy: 15.6, rx: 1.49, ry: 2.13, w: 8.86, priceKg: 36 },
  { id: '2L-65x65x6', name: '2L-65×65×6', type: '2L', d: 65, b: 138, t: 6, A: 15.06, Ix: 58.2, Iy: 110.0, Sx: 12.4, Sy: 15.9, Zx: 22.2, Zy: 26.2, rx: 1.97, ry: 2.70, w: 11.8, priceKg: 36 },
  { id: '2L-75x75x6', name: '2L-75×75×6', type: '2L', d: 75, b: 158, t: 6, A: 17.46, Ix: 92.2, Iy: 165.0, Sx: 16.9, Sy: 20.9, Zx: 30.2, Zy: 34.6, rx: 2.30, ry: 3.07, w: 13.7, priceKg: 36 },
  { id: '2L-90x90x7', name: '2L-90×90×7', type: '2L', d: 90, b: 188, t: 7, A: 24.44, Ix: 186.0, Iy: 325.0, Sx: 28.5, Sy: 34.6, Zx: 50.8, Zy: 57.2, rx: 2.76, ry: 3.65, w: 19.2, priceKg: 36 },

  // Circular Steel Pipes (PIPE)
  { id: 'PIPE-48.6x2.3', name: 'PIPE 48.6×2.3', type: 'PIPE', d: 48.6, b: 48.6, t: 2.3, A: 3.35, Ix: 8.99, Iy: 8.99, Sx: 3.70, Sy: 3.70, Zx: 4.94, Zy: 4.94, rx: 1.64, ry: 1.64, w: 2.63, priceKg: 36 },
  { id: 'PIPE-60.5x2.8', name: 'PIPE 60.5×2.8', type: 'PIPE', d: 60.5, b: 60.5, t: 2.8, A: 5.08, Ix: 21.1, Iy: 21.1, Sx: 6.98, Sy: 6.98, Zx: 9.30, Zy: 9.30, rx: 2.04, ry: 2.04, w: 3.98, priceKg: 36 },
  { id: 'PIPE-76.3x3.2', name: 'PIPE 76.3×3.2', type: 'PIPE', d: 76.3, b: 76.3, t: 3.2, A: 7.35, Ix: 49.2, Iy: 49.2, Sx: 12.9, Sy: 12.9, Zx: 17.1, Zy: 17.1, rx: 2.59, ry: 2.59, w: 5.77, priceKg: 36 },
  { id: 'PIPE-89.1x3.2', name: 'PIPE 89.1×3.2', type: 'PIPE', d: 89.1, b: 89.1, t: 3.2, A: 8.64, Ix: 79.8, Iy: 79.8, Sx: 17.9, Sy: 17.9, Zx: 23.6, Zy: 23.6, rx: 3.04, ry: 3.04, w: 6.78, priceKg: 36 },
  { id: 'PIPE-114.3x3.6', name: 'PIPE 114.3×3.6', type: 'PIPE', d: 114.3, b: 114.3, t: 3.6, A: 12.52, Ix: 192.0, Iy: 192.0, Sx: 33.6, Sy: 33.6, Zx: 44.1, Zy: 44.1, rx: 3.92, ry: 3.92, w: 9.83, priceKg: 36 },
  { id: 'PIPE-139.8x4.5', name: 'PIPE 139.8×4.5', type: 'PIPE', d: 139.8, b: 139.8, t: 4.5, A: 19.13, Ix: 438.0, Iy: 438.0, Sx: 62.7, Sy: 62.7, Zx: 82.4, Zy: 82.4, rx: 4.78, ry: 4.78, w: 15.0, priceKg: 37 },
];

export const SEC_MAP: Record<string, SteelSection> = Object.fromEntries(
  SECTIONS.map((s) => [s.id, s])
);

export const DEFAULT_ROOF_SECS: Record<Exclude<RoofMemberGroup, 'strut'>, string> = {
  eave: '2C-150x50x3.2',
  rafter: 'BOX-100x50x3.2',
  king: 'BOX-100x100x3.2',
  ridge: 'BOX-150x100x4.5',
  bridge: '2C-150x50x3.2',
  hip: '2C-125x50x3.2',
  valley: '2C-125x50x3.2',
  purlin: 'GC-100x50x15x1.2',
};

export const DEFAULT_TRUSS_SECS: Record<TrussMemberGroup, string> = {
  tc: 'BOX-100x50x3.2',
  bc: 'BOX-75x75x2.3',
  vt: 'BOX-50x50x2.3',
  dg: 'BOX-50x50x2.3',
};
