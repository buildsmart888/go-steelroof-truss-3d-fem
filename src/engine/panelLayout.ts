/** The two side panels of the desktop screen: settings and results */
export type PanelId = 'params' | 'inspector';
export interface PanelLayout {
  params: { open: boolean; width: number };
  inspector: { open: boolean; width: number };
  /** Settings on the right and results on the left */
  swapped: boolean;
}

export const PANEL_MIN = 200;
export const PANEL_MAX = 520;
export const RAIL = 38;
const STORE = 'go_steelroof_panels';

export const defaultPanels = (screen: number): PanelLayout => ({
  params: { open: true, width: 286 },
  // On a small screen the drawing needs the room; the panel waits as a strip at the edge
  inspector: { open: screen > 1180, width: 268 },
  swapped: false,
});

export const clampWidth = (w: number): number => Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));

/** Width while the inner edge is dragged. Dragged well below the smallest width, the panel folds up. */
export function dragPanel(l: PanelLayout, id: PanelId, width: number): PanelLayout {
  return { ...l, [id]: width < PANEL_MIN * 0.7 ? { ...l[id], open: false } : { open: true, width: clampWidth(width) } };
}
export const togglePanel = (l: PanelLayout, id: PanelId, open = !l[id].open): PanelLayout => (l[id].open === open ? l : { ...l, [id]: { ...l[id], open } });
export const swapPanels = (l: PanelLayout): PanelLayout => ({ ...l, swapped: !l.swapped });

export const panelWidth = (l: PanelLayout, id: PanelId): number => (l[id].open ? l[id].width : RAIL);
export const panelSide = (l: PanelLayout, id: PanelId): 'left' | 'right' => ((id === 'params') !== l.swapped ? 'left' : 'right');
export const panelColumns = (l: PanelLayout): string => {
  const [a, b] = l.swapped ? (['inspector', 'params'] as const) : (['params', 'inspector'] as const);
  return `${panelWidth(l, a)}px minmax(0, 1fr) ${panelWidth(l, b)}px`;
};

export function loadPanels(screen: number): PanelLayout {
  const base = defaultPanels(screen);
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<PanelLayout> | null;
    if (!v || typeof v !== 'object') return base;
    const one = (id: PanelId) => ({ open: typeof v[id]?.open === 'boolean' ? v[id].open : base[id].open, width: Number.isFinite(v[id]?.width) ? clampWidth(v[id]!.width) : base[id].width });
    return { params: one('params'), inspector: one('inspector'), swapped: v.swapped === true };
  } catch {
    return base;
  }
}
export function savePanels(l: PanelLayout): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(l));
  } catch {
    // Only the arrangement of the screen
  }
}
