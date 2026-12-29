/**
 * Every line of a calculation as a formula with its numbers put in.
 * The numbers are rounded before they are printed, and `calc(printed)` has to give the printed result again,
 * so an engineer who repeats the book by hand reaches the same strength. Tests check this for every line.
 */
export interface CalcStep<Group extends string = string> {
  group: Group;
  latex: string;
  ref?: string;
  /** Exact inputs, the same inputs as printed, and the function that joins them; absent for a plain statement */
  exact?: number[];
  printed?: number[];
  calc?: (...v: number[]) => number;
  result: number;
}

/** Number as the book prints it: at least four significant digits */
export function digits(v: number): string {
  const a = Math.abs(v);
  if (!Number.isFinite(v)) return '\\infty';
  if (a < 1e-7) return '0'; // round-off of the solver, not a force
  if (a >= 1e6 || a < 1e-3) {
    const e = Math.floor(Math.log10(a));
    return `${(v / 10 ** e).toFixed(4)}\\times10^{${e}}`;
  }
  if (a >= 1) return v.toFixed(a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : 3);
  return v.toFixed(a >= 0.1 ? 4 : a >= 0.01 ? 5 : 6);
}

/** Value that a reader gets from the printed digits */
export function readDigits(s: string): number {
  if (s === '\\infty') return Infinity;
  const m = /^(-?[\d.]+)\\times10\^\{(-?\d+)\}$/.exec(s);
  return m ? Number(m[1]) * 10 ** Number(m[2]) : Number(s);
}


/** Collects the lines of one calculation */
export function stepWriter<Group extends string>(first: Group) {
  const out: CalcStep<Group>[] = [];
  let group = first;
  /** Adds `sym = formula = numbers = result`. In `sub`, #0, #1… are replaced by the printed inputs. */
  const step = (sym: string, formula: string, sub: string, exact: number[], calc: (...v: number[]) => number, unit = '', ref?: string): number => {
    const result = calc(...exact);
    const shown = exact.map(digits);
    const filled = sub.replace(/#(\d+)/g, (_, i: string) => {
      const s = shown[Number(i)];
      return s.startsWith('-') || s.includes('times') ? `(${s})` : s;
    });
    out.push({
      group, ref, exact, calc, result, printed: shown.map(readDigits),
      latex: `${sym} = ${formula ? `${formula} = ` : ''}${filled} = ${digits(result)}${unit ? `\\text{ ${unit}}` : ''}`,
    });
    return result;
  };
  const say = (latex: string, result = NaN, ref?: string) => void out.push({ group, latex, ref, result });
  /** Smallest of several strengths already printed */
  const least = (sym: string, parts: Array<[string, number]>, unit: string, ref?: string): number =>
    step(sym, parts.length > 1 ? `\\min(${parts.map((x) => x[0]).join(',\\,')})` : parts[0][0],
      parts.length > 1 ? `\\min(${parts.map((_, i) => `#${i}`).join(',\\,')})` : '#0', parts.map((x) => x[1]), (...v) => Math.min(...v), unit, ref);
  const at = (g: Group) => void (group = g);
  return { out, step, say, least, at };
}
