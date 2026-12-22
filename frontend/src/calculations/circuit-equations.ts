/**
 * Node-voltage and mesh-current equations for the user's own DC circuit, written out as a student
 * would: the unknowns, one equation per unknown (symbols, then numbers), and the solution. The two
 * methods are solved independently of each other and both are compared with the simulator.
 *
 * Covers resistors, DC voltage sources and DC current sources. At DC an inductor is a short and a
 * capacitor an open circuit; ammeters and closed switches are shorts, open switches are open.
 */
import { formatSI } from './units';
import { NotLinearError } from './equivalent';
import { FAULT_KEY, buildCircuit } from '../simulation/circuit';
import { luFactor, luSolve } from '../simulation/linalg';
import { solveOperatingPoint } from '../simulation/solver';
import { pinKey } from '../project-model/connectivity';
import { wirePolyline } from '../project-model/geometry';
import type { Id, Project } from '../project-model/types';

export interface Equation {
  title: string;
  /** in symbols: resistor and source names */
  symbolic: string;
  /** collected, with numbers */
  numeric: string;
}
export interface MethodResult {
  /** what is known before any equation is written */
  known: string[];
  equations: Equation[];
  solution: { name: string; text: string; value: number }[];
}
export interface ComparisonRow {
  name: string;
  unit: 'V' | 'A';
  nodal: number;
  mesh: number | null;
  simulator: number;
}
export interface CircuitEquations {
  assumptions: string[];
  nodal: MethodResult;
  /** null when the circuit has no closed loop to write */
  mesh: MethodResult | null;
  rows: ComparisonRow[];
}

interface Branch {
  kind: 'R' | 'V' | 'I';
  name: string;
  cid: Id;
  a: number;
  b: number;
  /** ohms, volts (a above b) or amperes (delivered out of a) */
  value: number;
  /** index in the simulator's element list */
  el: number;
}

const num = (v: number) => {
  if (Math.abs(v) < 1e-12) return '0';
  return String(Number(v.toPrecision(4)));
};

/** "a·X − b·Y" from coefficient/name pairs; drops zero terms and unit coefficients. */
function sum(terms: { k: number; name: string }[]): string {
  let s = '';
  for (const t of terms) {
    if (Math.abs(t.k) < 1e-12) continue;
    const mag = num(Math.abs(t.k));
    const body = t.name ? (mag === '1' ? t.name : `${mag}·${t.name}`) : mag;
    s += s ? (t.k < 0 ? ` − ${body}` : ` + ${body}`) : t.k < 0 ? `−${body}` : body;
  }
  return s || '0';
}
/** Join already formatted signed terms. */
const join = (parts: { neg: boolean; s: string }[]) => parts.map((p, i) => (i === 0 ? (p.neg ? `−${p.s}` : p.s) : p.neg ? ` − ${p.s}` : ` + ${p.s}`)).join('') || '0';

function solve(M: number[][], b: number[]): Float64Array {
  try {
    return luSolve(luFactor(M.map((r) => Float64Array.from(r))), Float64Array.from(b));
  } catch {
    throw new Error('The equations have no unique solution. Part of the circuit has no resistive path to ground, or current sources feed an open circuit.');
  }
}

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const sub = (n: number) => String(n).replace(/\d/g, (d) => SUB[+d]);

export function circuitEquations(input: Project): CircuitEquations {
  // a hidden training fault must not be revealed: hand calculation uses the nominal values
  const project: Project = {
    ...input,
    components: Object.fromEntries(Object.entries(input.components).map(([id, c]) => { const { [FAULT_KEY]: _hidden, ...properties } = c.properties; return [id, { ...c, properties }]; })),
  };
  const m = buildCircuit(project);
  const G = m.numNodes; // ground
  const ix = (n: number) => (n < 0 ? G : n);
  const parent = Array.from({ length: G + 1 }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const assumptions: string[] = [];
  const raw: Branch[] = [];
  m.elements.forEach((e, el) => {
    const short = (a: number, b: number, why: string) => {
      parent[find(ix(a))] = find(ix(b));
      assumptions.push(`${e.name}: ${why} → short circuit`);
    };
    switch (e.kind) {
      case 'R':
        raw.push({ kind: 'R', name: e.name.replace(/\.(1W|W2)$/, (_, p) => (p === '1W' ? 'a' : 'b')), cid: e.cid, a: ix(e.a), b: ix(e.b), value: e.r, el });
        break;
      case 'V':
        if (e.meter) short(e.a, e.b, 'ammeter');
        else {
          if (e.wave) assumptions.push(`${e.name}: alternating source, taken at its value at t = 0 (${formatSI(e.dc, 'V', 4)})`);
          raw.push({ kind: 'V', name: e.name, cid: e.cid, a: ix(e.a), b: ix(e.b), value: e.dc, el });
        }
        break;
      case 'I':
        raw.push({ kind: 'I', name: e.name, cid: e.cid, a: ix(e.a), b: ix(e.b), value: e.dc, el });
        break;
      case 'L':
        short(e.a, e.b, 'inductor at DC');
        break;
      case 'C':
        assumptions.push(`${e.name}: capacitor at DC → open circuit`);
        break;
      case 'SW': {
        const st = m.initialStates.get(e.stateKey) ?? false;
        if (e.invert ? !st : st) short(e.a, e.b, 'closed contact');
        else assumptions.push(`${e.name}: open contact → open circuit`);
        break;
      }
      default:
        throw new NotLinearError(`${e.name} is not a linear part. The step-by-step solution covers circuits of resistors, DC voltage sources and DC current sources (with L, C, switches and meters at DC). Use Simulate for this circuit.`);
    }
  });
  const shorted = raw.filter((e) => find(e.a) === find(e.b));
  for (const e of shorted) {
    if (e.kind === 'V' && e.value !== 0) throw new Error(`${e.name} is short-circuited: no finite solution.`);
    assumptions.push(`${e.name}: both ends on the same node, so it is left out`);
  }
  const edges = raw.filter((e) => !shorted.includes(e)).map((e) => ({ ...e, a: find(e.a), b: find(e.b) }));
  if (!edges.some((e) => e.kind !== 'R')) throw new Error('Add a voltage or current source: without one, every voltage and current is zero.');
  const gnd = find(G);
  const nodes = [...new Set(edges.flatMap((e) => [e.a, e.b]))].filter((n) => n !== gnd).sort((a, b) => a - b);
  if (!edges.some((e) => e.a === gnd || e.b === gnd)) throw new Error('Connect a ground symbol: node voltages are measured from it.');
  // a node takes the name of a probe or net label on it where there is one
  const auto = /^N_/; // derived from a pin, e.g. N_R1_2 = the node at R1 pin 2
  const label = new Map<number, string>();
  const index = new Map<number, number>(); // merged node → a node of the simulator's model
  const suggest = (i: number, n: string) => {
    const r = find(i);
    const have = label.get(r);
    if (!index.has(r)) index.set(r, i);
    if (!n.includes('#') && (have === undefined || (auto.test(have) && !auto.test(n)))) label.set(r, n);
  };
  m.nodeNames.forEach((n, i) => suggest(i, n));
  for (const c of Object.values(project.components)) {
    const net = c.type === 'probe' ? m.netlist.pinNet.get(pinKey(c.id, '1')) : undefined;
    const i = net === undefined ? -1 : m.nodeOf.get(net) ?? -1;
    const name = String(c.properties.name ?? '').trim();
    if (i >= 0 && name && ![...label.values()].includes(name)) suggest(i, name);
  }
  const V = (n: number) => (n === gnd ? '0' : `V(${label.get(n) ?? n})`);

  // ---- node-voltage method ----------------------------------------------------------------
  // voltage sources tie nodes together: v(node) = v(root of its group) + offset
  const root = new Map<number, { r: number; off: number }>();
  const adjV = new Map<number, { to: number; dv: number; e: Branch }[]>();
  for (const e of edges.filter((x) => x.kind === 'V')) {
    adjV.set(e.a, [...(adjV.get(e.a) ?? []), { to: e.b, dv: -e.value, e }]);
    adjV.set(e.b, [...(adjV.get(e.b) ?? []), { to: e.a, dv: e.value, e }]);
  }
  const known: string[] = [`Ground is the reference: 0 V.`];
  const groups: { r: number; members: number[] }[] = [];
  for (const start of [gnd, ...nodes]) {
    if (root.has(start)) continue;
    root.set(start, { r: start, off: 0 });
    const members = [start];
    for (let i = 0; i < members.length; i++)
      for (const l of adjV.get(members[i]) ?? []) {
        const off = root.get(members[i])!.off + l.dv;
        const have = root.get(l.to);
        if (have) {
          if (Math.abs(have.off - off) > 1e-9 * Math.max(1, Math.abs(off))) throw new Error(`The voltage sources around ${l.e.name} contradict each other: no finite solution.`);
          continue;
        }
        root.set(l.to, { r: start, off });
        members.push(l.to);
        if (start === gnd) known.push(`${V(l.to)} = ${formatSI(off, 'V', 4)}, fixed by ${l.e.name}.`);
        else known.push(`${l.e.name} ties ${V(l.to)} = ${V(members[i])} ${l.dv < 0 ? '−' : '+'} ${formatSI(Math.abs(l.dv), 'V', 4)} (a supernode: one equation covers both nodes).`);
      }
    groups.push({ r: start, members });
  }
  const unknown = groups.filter((g) => g.r !== gnd);
  const col = new Map(unknown.map((g, i) => [g.r, i]));
  const M = unknown.map(() => unknown.map(() => 0));
  const rhs = unknown.map(() => 0);
  const equations: Equation[] = unknown.map((g, i) => {
    const inside = new Set(g.members);
    const parts: { neg: boolean; s: string }[] = [];
    for (const e of edges) {
      if (e.kind === 'V' || inside.has(e.a) === inside.has(e.b)) continue;
      const [here, there] = inside.has(e.a) ? [e.a, e.b] : [e.b, e.a];
      if (e.kind === 'I') {
        const leaving = here === e.a ? -e.value : e.value; // delivered out of "a" into the node there
        parts.push({ neg: here === e.a, s: e.name });
        rhs[i] -= leaving;
        continue;
      }
      parts.push({ neg: false, s: there === gnd ? `${V(here)}/${e.name}` : `(${V(here)} − ${V(there)})/${e.name}` });
      const g1 = 1 / e.value;
      const p = root.get(here)!;
      const q = root.get(there)!;
      M[i][i] += g1;
      rhs[i] -= g1 * p.off;
      if (q.r !== gnd) M[i][col.get(q.r)!] -= g1;
      rhs[i] += g1 * q.off;
    }
    const names = g.members.map(V).join(' and ');
    return { title: `${g.members.length > 1 ? 'Supernode' : 'Node'} ${names}: the currents leaving add up to zero`, symbolic: `${join(parts)} = 0`, numeric: '' };
  });
  equations.forEach((q, i) => {
    q.numeric = `${sum(M[i].map((k, j) => ({ k: k * 1000, name: V(unknown[j].r) })))} = ${num(rhs[i] * 1000)}   (mS, V, mA)`;
  });
  const x = unknown.length ? solve(M, rhs) : new Float64Array(0);
  const v = (n: number) => {
    const p = root.get(n)!;
    return (p.r === gnd ? 0 : x[col.get(p.r)!]) + p.off;
  };
  const nodal: MethodResult = { known, equations, solution: nodes.map((n) => ({ name: V(n), value: v(n), text: `${V(n)} = ${formatSI(v(n), 'V', 5)}` })) };

  // ---- mesh-current method ----------------------------------------------------------------
  const loops = findLoops(input, edges, nodes.concat(gnd));
  let mesh: MethodResult | null = null;
  let meshCurrent: ((e: Branch) => number) | null = null;
  if (loops.length) {
    const I = (k: number) => `I${sub(k + 1)}`;
    const forced = loops.map((l) => {
      const s = l.steps.find((q) => edges[q.e].kind === 'I');
      return s ? -s.dir * edges[s.e].value : null; // a source delivers out of "a", i.e. it carries current b → a
    });
    const free = loops.map((_, k) => k).filter((k) => forced[k] === null);
    const pos = new Map(free.map((k, i) => [k, i]));
    const inLoops = edges.map((_, ei) => loops.flatMap((l, k) => l.steps.filter((q) => q.e === ei).map((q) => ({ k, dir: q.dir }))));
    const Z = free.map(() => free.map(() => 0));
    const E = free.map(() => 0);
    const eqs: Equation[] = free.map((k, i) => {
      const parts: { neg: boolean; s: string }[] = [];
      for (const q of loops[k].steps) {
        const e = edges[q.e];
        if (e.kind === 'V') {
          parts.push({ neg: q.dir < 0, s: e.name }); // a → b is a drop
          E[i] -= q.dir * e.value;
          continue;
        }
        const others = inLoops[q.e].filter((o) => o.k !== k);
        const inner = [{ neg: false, s: I(k) }, ...others.map((o) => ({ neg: o.dir !== q.dir, s: I(o.k) }))];
        parts.push({ neg: false, s: others.length ? `${e.name}·(${join(inner)})` : `${e.name}·${I(k)}` });
        for (const o of inLoops[q.e]) {
          const r = e.value * q.dir * o.dir;
          const f = forced[o.k];
          if (f === null) Z[i][pos.get(o.k)!] += r;
          else E[i] -= r * f;
        }
      }
      return { title: `Mesh ${I(k)} (${loops[k].clockwise ? 'clockwise' : 'in the order shown'}: ${loops[k].steps.map((q) => edges[q.e].name).join(' → ')}): the voltage drops add up to zero`, symbolic: `${join(parts)} = 0`, numeric: '' };
    });
    eqs.forEach((q, i) => {
      q.numeric = `${sum(Z[i].map((r, j) => ({ k: r, name: I(free[j]) })))} = ${num(E[i])}   (Ω, A, V)`;
    });
    const sol = free.length ? solve(Z, E) : new Float64Array(0);
    const cur = loops.map((_, k) => forced[k] ?? sol[pos.get(k)!]);
    meshCurrent = (e) => inLoops[edges.indexOf(e as (typeof edges)[number])].reduce((s, o) => s + o.dir * cur[o.k], 0);
    mesh = {
      known: forced.flatMap((f, k) => (f === null ? [] : [`${I(k)} = ${formatSI(f, 'A', 4)}, fixed by the current source in that loop (${loops[k].steps.map((q) => edges[q.e].name).join(' → ')}).`])),
      equations: eqs,
      solution: cur.map((c, k) => ({ name: I(k), value: c, text: `${I(k)} = ${formatSI(c, 'A', 5)}` })),
    };
  }

  // ---- comparison -------------------------------------------------------------------------
  const real = buildCircuit(input);
  const op = solveOperatingPoint(real);
  const at = (n: number) => (n < 0 ? 0 : op.x[n]);
  const rows: ComparisonRow[] = nodes.map((n) => {
    return { name: V(n), unit: 'V', nodal: v(n), mesh: null, simulator: at(index.get(n) ?? -1) };
  });
  for (const e of edges.filter((q) => q.kind === 'R')) {
    const el = real.elements[e.el];
    rows.push({ name: `I(${e.name})`, unit: 'A', nodal: (v(e.a) - v(e.b)) / e.value, mesh: meshCurrent ? meshCurrent(e) : 0, simulator: el?.kind === 'R' ? (at(el.a) - at(el.b)) / el.r : NaN });
  }
  return { assumptions, nodal, mesh, rows };
}

interface Loop {
  steps: { e: number; dir: 1 | -1 }[];
  clockwise: boolean;
}

/**
 * A set of independent loops: a minimum cycle basis of the circuit without its current sources (the
 * short loops a person would pick), plus one loop through each current source.
 */
function findLoops(p: Project, edges: Branch[], nodes: number[]): Loop[] {
  const adj = new Map<number, { to: number; e: number; dir: 1 | -1 }[]>(nodes.map((n) => [n, []]));
  edges.forEach((e, i) => {
    if (e.kind === 'I') return;
    adj.get(e.a)!.push({ to: e.b, e: i, dir: 1 });
    adj.get(e.b)!.push({ to: e.a, e: i, dir: -1 });
  });
  const tree = (from: number) => {
    const via = new Map<number, { prev: number; e: number; dir: 1 | -1 } | null>([[from, null]]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++)
      for (const l of adj.get(queue[i])!)
        if (!via.has(l.to)) {
          via.set(l.to, { prev: queue[i], e: l.e, dir: l.dir });
          queue.push(l.to);
        }
    return via;
  };
  const path = (via: ReturnType<typeof tree>, to: number) => {
    const out: Loop['steps'] = [];
    for (let s = via.get(to); s; s = via.get(s.prev)) out.unshift({ e: s.e, dir: s.dir });
    return out;
  };
  const back = (s: Loop['steps']): Loop['steps'] => s.slice().reverse().map((q) => ({ e: q.e, dir: -q.dir as 1 | -1 }));
  const trees = new Map(nodes.map((n) => [n, tree(n)]));
  const candidates: Loop['steps'][] = [];
  for (const n of nodes)
    edges.forEach((e, i) => {
      const via = trees.get(n)!;
      if (e.kind === 'I' || !via.has(e.a)) return;
      const pa = path(via, e.a);
      const pb = path(via, e.b);
      const used = new Set(pa.map((q) => q.e));
      if (used.has(i) || pb.some((q) => used.has(q.e) || q.e === i)) return;
      candidates.push([...pa, { e: i, dir: 1 }, ...back(pb)]);
    });
  candidates.sort((a, b) => a.length - b.length);
  let components = 0;
  const seen = new Set<number>();
  for (const n of nodes)
    if (!seen.has(n)) {
      components++;
      for (const k of trees.get(n)!.keys()) seen.add(k);
    }
  const want = edges.filter((e) => e.kind !== 'I').length - nodes.length + components;
  // keep a candidate if it is independent (Gaussian elimination over GF(2) on edge sets)
  const basis: { pivot: number; set: Set<number> }[] = [];
  const picked: Loop['steps'][] = [];
  for (const c of candidates) {
    if (picked.length >= want) break;
    const s = new Set(c.map((q) => q.e));
    for (const b of basis) if (s.has(b.pivot)) for (const e of b.set) if (!s.delete(e)) s.add(e);
    if (!s.size) continue;
    basis.push({ pivot: [...s][0], set: s });
    picked.push(c);
  }
  edges.forEach((e, i) => {
    if (e.kind !== 'I') return;
    const via = trees.get(e.a)!;
    if (!via.has(e.b)) throw new Error(`${e.name} has no closed path for its current: the circuit has no solution.`);
    picked.push([{ e: i, dir: -1 }, ...path(via, e.a === e.b ? e.a : e.b)]);
  });
  // go round clockwise as drawn, judged from the positions of the parts in the loop
  return picked.map((steps) => {
    const pts = steps.map((q) => p.components[edges[q.e].cid]?.position ?? { x: 0, y: 0 });
    let area = 0;
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length];
      area += a.x * b.y - b.x * a.y;
    });
    if (Math.abs(area) < 1e-6 && steps.length === 2) area = twoPartArea(p, edges[steps[0].e], steps[0].dir, pts[1]);
    return { steps: area < 0 ? back(steps) : steps, clockwise: Math.abs(area) > 1e-6 };
  });
}

/** Turning direction of a loop of two parts: from the way the first one is drawn relative to the other. */
function twoPartArea(p: Project, first: Branch, dir: 1 | -1, other: { x: number; y: number }): number {
  const c = p.components[first.cid];
  const ends = Object.values(p.wires).filter((w) => [w.a, w.b].some((e) => e.kind === 'pin' && e.componentId === first.cid));
  if (!c || !ends.length) return 0;
  const up = (pin: string) => {
    const w = ends.find((q) => (q.a.kind === 'pin' && q.a.componentId === first.cid && q.a.pinId === pin) || (q.b.kind === 'pin' && q.b.componentId === first.cid && q.b.pinId === pin));
    if (!w) return null;
    const line = wirePolyline(p, w);
    return w.a.kind === 'pin' && w.a.componentId === first.cid && w.a.pinId === pin ? line[0] : line[line.length - 1];
  };
  const a = up('+') ?? up('1');
  const b = up('-') ?? up('2');
  if (!a || !b) return 0;
  const dx = (b.x - a.x) * dir;
  const dy = (b.y - a.y) * dir;
  return dx * (other.y - c.position.y) - dy * (other.x - c.position.x);
}
