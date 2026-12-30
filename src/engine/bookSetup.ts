/** Choices for the calculation book. Kept apart from the book itself, which is only loaded when it is opened. */

export const CHAPTERS = ['basis', 'drawings', 'loads', 'results', 'members', 'secondary', 'system', 'equilibrium', 'reactions', 'base', 'quantities', 'signatures'] as const;
export type ChapterId = (typeof CHAPTERS)[number];
/** Always printed: a book without its design basis or its results cannot be checked */
export const FIXED_CHAPTERS: ChapterId[] = ['basis', 'results'];

/** What the engineer chooses for the book; saved with the project */
export interface BookSetup {
  /** Chapters left out of the book. They are named on the cover. */
  omit?: ChapterId[];
  /** Title on the cover, in place of the usual one */
  title?: string;
  client?: string;
  location?: string;
  /** Document number and revision, as the office writes them */
  docNo?: string;
  /** Printed under the design basis */
  notes?: string;
}

export const BOOK_TEXT_MAX = { title: 120, client: 120, location: 160, docNo: 60, notes: 2000 } as const;

/** Reads the choices from a project file; absent when nothing was chosen */
export function readBookSetup(raw: unknown): BookSetup | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const out: BookSetup = {};
  if (Array.isArray(o.omit)) {
    const omit = CHAPTERS.filter((c) => (o.omit as unknown[]).includes(c) && !FIXED_CHAPTERS.includes(c));
    if (omit.length) out.omit = omit;
  }
  (Object.keys(BOOK_TEXT_MAX) as Array<keyof typeof BOOK_TEXT_MAX>).forEach((k) => {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.slice(0, BOOK_TEXT_MAX[k]);
  });
  return Object.keys(out).length ? out : undefined;
}
