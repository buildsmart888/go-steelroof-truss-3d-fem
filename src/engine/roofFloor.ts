import type { FloorEdits, ModelIssue, RoofInputs } from '../types/steel';
import { clipLine, insideSegments } from './roofFree';
import type { MemberLine, P3 } from './roofGeometry';
import { planOutline } from './roofSketch';

/**
 * Level beams (อเส) inside the walls and king posts (เสาดั้ง) after the frame is laid out: beams that nearly coincide
 * become one, and what the engineer took out, moved or drew on the plan is applied.
 */

type Pt = { x: number; y: number };
type Seg = [Pt, Pt];
interface Post {
  p: Pt;
  z: number;
  /** Another post was left out because this one stands beside it */
  relied?: boolean;
}
type Quad = [number, number, number, number];

/** A point this close to a beam in plan stands on it */
const ON = 0.03;
/** Posts and beams nearer to each other than this are not both needed */
const CLOSE = 1.02;
/** How far a post may move along the ridge when the beam under it is taken out */
const SLIDE = 1.5;
const LOW = 0.15;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const cross = (a: Pt, b: Pt) => a.x * b.y - a.y * b.x;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const go = (p: Pt, d: Pt, s: number): Pt => ({ x: p.x + s * d.x, y: p.y + s * d.y });
const dirOf = ([a, b]: Seg): Pt => ({ x: (b.x - a.x) / dist(a, b), y: (b.y - a.y) / dist(a, b) });
const off = (s: Seg, p: Pt) => {
  const t = Math.min(1, Math.max(0, dot(sub(p, s[0]), sub(s[1], s[0])) / dist(...s) ** 2));
  return dist(p, go(s[0], sub(s[1], s[0]), t));
};
const inLine = (s: Seg, t: Seg, tol: number) => t.every((p) => Math.abs(cross(dirOf(s), sub(p, s[0]))) < tol);

/** Joins pieces on one line that overlap or touch */
export function joinRuns(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  segs.filter((s) => dist(...s) > 0.05).forEach((s) => {
    let cur = s;
    for (let i = 0; i < out.length; ) {
      const d = dirOf(out[i]);
      const at = (p: Pt) => dot(sub(p, out[i][0]), d);
      const [u, v] = [at(cur[0]), at(cur[1])];
      const len = dist(...out[i]);
      if (inLine(out[i], cur, ON) && Math.min(u, v) < len + ON && Math.max(u, v) > -ON) {
        const base = out[i][0];
        cur = [go(base, d, Math.min(0, u, v)), go(base, d, Math.max(len, u, v))];
        out.splice(i, 1);
        i = 0;
      } else i++;
    }
    out.push(cur);
  });
  return out;
}

/** What is left of a segment without the parts on the same line that `gone` covers */
export function without(s: Seg, gone: Seg[], tol = 0.06): Seg[] {
  const d = dirOf(s);
  return gone
    .filter((g) => dist(...g) > 1e-3 && inLine(s, g, tol))
    .map((g) => g.map((p) => dot(sub(p, s[0]), d)).sort((p, q) => p - q))
    .reduce<Array<[number, number]>>(
      (list, [p, q]) => list.flatMap(([a, b]): Array<[number, number]> => (q <= a || p >= b ? [[a, b]] : [[a, Math.max(a, p)], [Math.min(b, q), b]])),
      [[0, dist(...s)]]
    )
    .filter(([a, b]) => b - a > 0.05)
    .map(([a, b]) => [go(s[0], d, a), go(s[0], d, b)]);
}

const toSeg = ([a, b, c, d]: Quad): Seg => [{ x: a, y: b }, { x: c, y: d }];

export const isLevelBeam = (l: { group: string; overhang?: boolean; a: P3; b: P3 }) =>
  l.group === 'eave' && !l.overhang && Math.abs(l.a[2]) < 1e-6 && Math.abs(l.b[2]) < 1e-6;

/** Columns that no level beam reaches */
export const bareColumns = <C extends Pt>(lines: MemberLine[], columns: C[]): C[] => {
  const beams = lines.filter(isLevelBeam).map((l): Seg => [{ x: l.a[0], y: l.a[1] }, { x: l.b[0], y: l.b[1] }]);
  return columns.filter((c) => beams.every((b) => off(b, c) >= ON));
};

interface Options {
  /** Leave out beams that nearly coincide with another one */
  merge: boolean;
  /** The beams under long rafters are in: posts below them can be edited, and what does not fit is reported */
  last: boolean;
}

export function shapeFloor(inp: RoofInputs, lines: MemberLine[], columns: Array<Pt & { label?: string }>, opt: Options, issues: ModelIssue[]): MemberLine[] {
  const edits: FloorEdits | undefined = inp.floorEdits;
  if (!edits && !opt.merge) return lines;
  const ring = planOutline(inp);
  const walls = ring.map((p, i): Seg => [p, ring[(i + 1) % ring.length]]);
  const flat = (l: MemberLine): Seg => [{ x: l.a[0], y: l.a[1] }, { x: l.b[0], y: l.b[1] }];
  const inner = (l: MemberLine) => {
    if (!isLevelBeam(l)) return false;
    const [a, b] = flat(l);
    return walls.every((w) => off(w, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) > ON);
  };
  const rest = lines.filter((l) => !inner(l) && l.group !== 'king' && l.group !== 'strut');
  // Beams on the walls as they are modelled, so posts and beams end on real members
  const edge = rest.filter(isLevelBeam).map(flat);
  let runs = joinRuns(lines.filter(inner).map(flat));
  let posts: Post[] = lines.filter((l) => l.group === 'king').map((l) => ({ p: { x: l.a[0], y: l.a[1] }, z: l.b[2] }));
  const was = posts.map((q) => q.p);
  const roof = rest.filter((l) => !l.overhang && ['ridge', 'hip', 'valley', 'bridge'].includes(l.group)).map((l) => ({ s: flat(l), l }));
  const heightAt = ({ s, l }: (typeof roof)[number], p: Pt) => l.a[2] + (dot(sub(p, s[0]), dirOf(s)) / dist(...s)) * (l.b[2] - l.a[2]);

  const colOn = (s: Seg) => columns.filter((c) => off(s, c) < ON);
  const held = (p: Pt, beams: Seg[]) => beams.some((b) => off(b, p) < ON);
  /** Nearest place where a beam passes under the same ridge, hip or rafter beam */
  const slide = (p: Pt, beams: Seg[], max: number): Post | null => {
    let best: Post | null = null;
    roof.filter((r) => off(r.s, p) < ON).forEach((r) => {
      const d = sub(r.s[1], r.s[0]);
      beams.forEach((b) => {
        const e = sub(b[1], b[0]);
        const den = cross(d, e);
        if (Math.abs(den) < 1e-6) return;
        const q = go(r.s[0], d, cross(sub(b[0], r.s[0]), e) / den);
        if (off(r.s, q) > ON || off(b, q) > ON || dist(p, q) > max) return;
        const z = heightAt(r, q);
        if (z > LOW && (!best || dist(p, q) < dist(p, best.p))) best = { p: q, z };
      });
    });
    return best;
  };

  // ── Beams that nearly coincide ──
  if (opt.merge) {
    [...runs].sort((a, b) => dist(...b) - dist(...a)).forEach((run) => {
      const mine = colOn(run);
      if (mine.length > 1) return;
      const others = runs.filter((r) => r !== run);
      const left = [...edge, ...others];
      if (mine.some((c) => !held(c, left))) return;
      const leans = others.some((o) => o.some((e) => off(run, e) < ON && !held(e, left.filter((l) => l !== o)) && !columns.some((c) => dist(c, e) < ON)));
      if (leans) return;
      const next = new Map<Post, Post | null>();
      const relied: Post[] = [];
      const ok = posts.every((q) => {
        if (off(run, q.p) >= ON || held(q.p, left)) return true;
        const to = slide(q.p, left, q.relied ? 0.3 : CLOSE);
        if (to) {
          next.set(q, posts.some((r) => r !== q && dist(r.p, to.p) < 0.3) ? null : { ...to, relied: q.relied });
          return true;
        }
        if (q.relied) return false;
        const by = posts.find((r) => r !== q && !next.has(r) && held(r.p, left) && dist(r.p, q.p) <= CLOSE);
        if (!by) return false;
        relied.push(by);
        next.set(q, null);
        return true;
      });
      if (!ok) return;
      relied.forEach((r) => (r.relied = true));
      runs = others;
      posts = posts.flatMap((q) => (next.has(q) ? next.get(q) ?? [] : [q]));
    });
  }

  if (edits) {
    const cuts = edits.cut.map(toSeg);
    runs = runs.flatMap((r) => without(r, cuts));
    const added: Seg[] = [];
    if (!opt.last) {
      edits.add.map(toSeg).forEach((s) => {
        const [d, len] = [dirOf(s), dist(...s)];
        clipLine(walls, s[0], d, false).forEach(([p, q]) => {
          const [f, t] = [Math.max(0, p), Math.min(len, q)];
          if (t - f < 0.2) return;
          let piece: Seg = [go(s[0], d, f), go(s[0], d, t)];
          if (edge.some((w) => inLine(w, piece, 0.06) && piece.every((v) => off(w, v) < 0.06))) return;
          // On top of a beam that is there: longer, not doubled
          const twin = runs.find((r) => inLine(r, piece, 0.06) && (off(r, piece[0]) < 0.06 || off(r, piece[1]) < 0.06 || off(piece, r[0]) < 0.06));
          if (twin) piece = piece.map((v) => go(twin[0], dirOf(twin), dot(sub(v, twin[0]), dirOf(twin)))) as Seg;
          added.push(piece);
        });
      });
      runs = joinRuns([...runs, ...added]);
    }
    runs = closeEnds(runs);
    // A new beam under a ridge carries it
    added.forEach((s) =>
      roof.filter((r) => r.l.group === 'ridge').forEach((r) => {
        const [d, e] = [sub(r.s[1], r.s[0]), sub(s[1], s[0])];
        const den = cross(d, e);
        if (Math.abs(den) < 1e-6) return;
        const p = go(r.s[0], d, cross(sub(s[0], r.s[0]), e) / den);
        const near = posts.some((q) => dist(q.p, p) < 1 && held(q.p, [...edge, ...runs]));
        if (off(r.s, p) < ON && off(s, p) < ON && !near && heightAt(r, p) > LOW) posts.push({ p, z: heightAt(r, p) });
      })
    );
    const gone = (p: Pt) => edits.postOff.some(([x, y]) => dist({ x, y }, p) < 0.12);
    const wanted = (p: Pt) => edits.postOn.some(([x, y]) => dist({ x, y }, p) < 0.12);
    const drop = () => {
      posts = posts.filter((q) => !gone(q.p) || wanted(q.p));
    };
    drop();
    // Posts left without a beam move along to the next one
    posts = posts.reduce<Post[]>((list, q) => {
      if (held(q.p, [...edge, ...runs])) return [...list, q];
      const to = slide(q.p, [...edge, ...runs], SLIDE);
      return to && [...posts, ...list].every((r) => r === q || dist(r.p, to.p) >= 0.3) ? [...list, to] : list;
    }, []);
    drop();
    edits.postOn.forEach(([x, y]) => {
      const p = { x, y };
      if (posts.some((q) => dist(q.p, p) < 0.12)) return;
      const line = [...roof].sort((a, b) => off(a.s, p) - off(b.s, p))[0];
      const at = line && go(line.s[0], dirOf(line.s), Math.min(dist(...line.s), Math.max(0, dot(sub(p, line.s[0]), dirOf(line.s)))));
      const fits = at && dist(at, p) < (opt.last ? 0.5 : 0.05) && heightAt(line, at) > LOW;
      if (fits && !posts.some((q) => dist(q.p, at) < 0.12)) {
        if (!held(at, [...edge, ...runs])) {
          const s = walls
            .map((w) => chord(at, dirOf(w)))
            .filter((c): c is Seg => c !== null && without(c, cuts).length === 1 && Math.abs(dist(...without(c, cuts)[0]) - dist(...c)) < 0.05)
            // Across the ridge from wall to wall, not along under it
            .sort((a, b) => Number(inLine(line.s, a, ON)) - Number(inLine(line.s, b, ON)) || dist(...a) - dist(...b))[0];
          if (s) runs = joinRuns([...runs, s]);
        }
        if (held(at, [...edge, ...runs])) return void posts.push({ p: at, z: heightAt(line, at) });
      }
      if (opt.last && !fits) {
        issues.push({
          level: 'info',
          th: `เสาดั้งที่เพิ่มไว้ (${x.toFixed(2)}, ${y.toFixed(2)}) ไม่อยู่ใต้สันหลังคาหรือตะเข้แล้ว จึงไม่ได้ใช้`,
          en: `The king post added at (${x.toFixed(2)}, ${y.toFixed(2)}) is no longer under a ridge, hip or valley and is not used`,
        });
      }
    });
    if (opt.last) {
      const bare = columns.filter((c) => !held(c, [...edge, ...runs]));
      if (bare.length) {
        const names = bare.map((c) => c.label).join(', ');
        issues.push({
          level: 'info',
          th: `เสา ${names} ไม่มีอเสพาดถึง จึงไม่ได้รับน้ำหนักหลังคา ให้เพิ่มอเสหรือลบเสาต้นนี้`,
          en: `No beam reaches column ${names}, so it carries no roof load. Add a beam or delete the column.`,
        });
      }
    }
  }

  /** Beam through p along d to the next beam on either side */
  function reach(p: Pt, d: Pt, beams: Seg[]): number | null {
    let best = Infinity;
    beams.forEach((b) => {
      const e = sub(b[1], b[0]);
      const den = cross(d, e);
      if (Math.abs(den) < 1e-6) return;
      const s = cross(sub(b[0], p), e) / den;
      if (s > ON && off(b, go(p, d, s)) < ON) best = Math.min(best, s);
    });
    return best < Infinity && insideSegments(walls, go(p, d, best / 2)) ? best : null;
  }
  function chord(p: Pt, d: Pt): Seg | null {
    const [f, t] = [reach(p, { x: -d.x, y: -d.y }, [...edge, ...runs]), reach(p, d, [...edge, ...runs])];
    return f !== null && t !== null ? [go(p, d, -f), go(p, d, t)] : null;
  }
  /** Every beam ends on a wall, a column or another beam: a loose end is cut back, or run on when a post stands on it */
  function closeEnds(list: Seg[]): Seg[] {
    const cuts = edits?.cut.map(toSeg) ?? [];
    let cur = list;
    for (let pass = 0; pass < 12; pass++) {
      let changed = false;
      cur = cur.flatMap((s, i): Seg[] => {
        const others = [...edge, ...cur.filter((_, j) => j !== i)];
        const [d, len] = [dirOf(s), dist(...s)];
        const at = (p: Pt) => dot(sub(p, s[0]), d);
        const stops = [
          ...columns.filter((c) => off(s, c) < ON).map(at),
          ...others.flatMap((b) => {
            const e = sub(b[1], b[0]);
            const den = cross(d, e);
            if (Math.abs(den) < 1e-6) return [];
            const v = cross(sub(b[0], s[0]), e) / den;
            return v > -ON && v < len + ON && off(b, go(s[0], d, v)) < ON ? [v] : [];
          }),
        ].sort((p, q) => p - q);
        let [f, t] = [0, len];
        const loose = (from: number, to: number) => posts.some((q) => off(s, q.p) < ON && at(q.p) > from - ON && at(q.p) < to + ON && !held(q.p, others));
        if (!stops.length || stops[0] > ON) {
          const more = reach(s[0], { x: -d.x, y: -d.y }, others);
          const free = more !== null && without([go(s[0], d, -more), s[0]], cuts).some((c) => dist(...c) > more - 0.05);
          if (free && (stops.length < 2 || loose(0, stops[0]))) f = -more!;
          else if (stops.length) f = stops[0];
        }
        if (!stops.length || stops[stops.length - 1] < len - ON) {
          const more = reach(s[1], d, others);
          const free = more !== null && without([s[1], go(s[1], d, more)], cuts).some((c) => dist(...c) > more - 0.05);
          if (free && (stops.length < 2 || loose(stops[stops.length - 1] ?? 0, len))) t = len + more!;
          else if (stops.length) t = stops[stops.length - 1];
        }
        if (!stops.length && f === 0 && t === len) t = 0;
        if (Math.abs(f) < 1e-9 && Math.abs(t - len) < 1e-9) return [s];
        changed = true;
        return t - f > 0.1 ? [[go(s[0], d, f), go(s[0], d, t)]] : [];
      });
      if (!changed) break;
      cur = joinRuns(cur);
    }
    return cur;
  }

  const foot = (l: MemberLine): Pt => ({ x: l.a[0], y: l.a[1] });
  return [
    ...rest,
    ...runs.map(([a, b]): MemberLine => ({ group: 'eave', a: [a.x, a.y, 0], b: [b.x, b.y, 0], trib: 0 })),
    ...posts.map((q): MemberLine => ({ group: 'king', a: [q.p.x, q.p.y, 0], b: [q.p.x, q.p.y, q.z], trib: 0 })),
    // Struts stand at the foot of a post that is still in its place
    ...lines.filter((l) => l.group === 'strut' && (!was.some((p) => dist(p, foot(l)) < 0.05) || posts.some((q) => dist(q.p, foot(l)) < 0.05))),
  ];
}
