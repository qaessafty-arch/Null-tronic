/**
 * Equivalent (Thevenin) resistance between two nets, for teaching network analysis.
 *
 * Independent sources are set to zero (voltage sources shorted, current sources opened); at DC,
 * inductors are shorts and capacitors open; switches follow their current state. The result is
 * computed by nodal analysis (a 1 A test current injected between the two nets), which works for any
 * linear resistive network. When the network is series–parallel between the two nets, the reduction
 * is also given step by step, and both answers are compared.
 */
import { formatSI } from './units';
import { solveReal } from '../simulation/linalg';
import { buildCircuit } from '../simulation/circuit';
import type { Project } from '../project-model/types';

export interface EquivalentResult {
  ohms: number;
  /** nodal-analysis steps, always present */
  nodal: string[];
  /** series–parallel reduction steps, when the network allows it */
  reduction: string[] | null;
  /** labels of the parts that were zeroed or treated as open/short */
  treatment: string[];
}

export class NotLinearError extends Error {}

interface Edge {
  a: number;
  b: number;
  r: number;
  label: string;
}

/** Nets that can be chosen (named nets plus ground). */
export function selectableNets(project: Project): string[] {
  const m = buildCircuit(project);
  return ['0 (ground)', ...m.nodeNames.filter((n) => !n.includes('#'))];
}

export function equivalentResistance(project: Project, netA: string, netB: string): EquivalentResult {
  const m = buildCircuit(project);
  const idOf = (net: string) => (net.startsWith('0') ? -1 : m.nodeNames.indexOf(net));
  const A0 = idOf(netA);
  const B0 = idOf(netB);
  if ((A0 === -1 && !netA.startsWith('0')) || (B0 === -1 && !netB.startsWith('0'))) throw new Error('Unknown net.');
  if (netA === netB) throw new Error('Choose two different nets.');

  // union–find over nodes (ground = index numNodes) to merge shorted nodes
  const G = m.numNodes;
  const ix = (n: number) => (n < 0 ? G : n);
  const parent = Array.from({ length: G + 1 }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (x: number, y: number) => {
    parent[find(x)] = find(y);
  };
  const edges: Edge[] = [];
  const treatment: string[] = [];
  for (const e of m.elements) {
    switch (e.kind) {
      case 'R':
        edges.push({ a: ix(e.a), b: ix(e.b), r: e.r, label: e.name });
        break;
      case 'SW': {
        const st = m.initialStates.get(e.stateKey) ?? false;
        const closed = e.invert ? !st : st;
        if (closed) {
          union(ix(e.a), ix(e.b));
          treatment.push(`${e.name}: closed switch → short`);
        } else treatment.push(`${e.name}: open switch → open`);
        break;
      }
      case 'V':
        union(ix(e.a), ix(e.b));
        treatment.push(`${e.name}: voltage source set to 0 V → short`);
        break;
      case 'L':
        union(ix(e.a), ix(e.b));
        treatment.push(`${e.name}: inductor at DC → short`);
        break;
      case 'I':
        treatment.push(`${e.name}: current source set to 0 A → open`);
        break;
      case 'C':
        treatment.push(`${e.name}: capacitor at DC → open`);
        break;
      default:
        throw new NotLinearError(`${e.name} is not a linear resistive part; the equivalent resistance is defined here for networks of resistors, sources, switches, L and C only.`);
    }
  }
  const A = find(ix(A0));
  const B = find(ix(B0));
  if (A === B) return { ohms: 0, nodal: [`${netA} and ${netB} are joined by shorts (zeroed voltage sources, inductors or closed switches): Req = 0 Ω.`], reduction: null, treatment };
  const merged = edges.map((e) => ({ ...e, a: find(e.a), b: find(e.b) })).filter((e) => e.a !== e.b);

  // only the part of the network connected to A matters
  const reach = new Set<number>([A]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of merged)
      if (reach.has(e.a) !== reach.has(e.b)) {
        reach.add(e.a);
        reach.add(e.b);
        grew = true;
      }
  }
  if (!reach.has(B)) return { ohms: Infinity, nodal: [`No resistive path connects ${netA} and ${netB}: Req is infinite (open circuit).`], reduction: null, treatment };
  const used = merged.filter((e) => reach.has(e.a));
  const nodes = [...reach].filter((n) => n !== B);
  const pos = new Map(nodes.map((n, i) => [n, i]));
  const Gm = nodes.map(() => new Float64Array(nodes.length));
  for (const e of used) {
    const g = 1 / e.r;
    const pa = pos.get(e.a);
    const pb = pos.get(e.b);
    if (pa !== undefined) Gm[pa][pa] += g;
    if (pb !== undefined) Gm[pb][pb] += g;
    if (pa !== undefined && pb !== undefined) {
      Gm[pa][pb] -= g;
      Gm[pb][pa] -= g;
    }
  }
  const rhs = new Float64Array(nodes.length);
  rhs[pos.get(A)!] = 1;
  const v = solveReal(Gm, rhs);
  const ohms = v[pos.get(A)!];
  const nodal = [
    `Take ${netB} as the reference (0 V) and inject a test current of 1 A into ${netA}.`,
    `Write KCL at the ${nodes.length} remaining node${nodes.length === 1 ? '' : 's'}: G·v = i, with G built from ${used.length} conductance${used.length === 1 ? '' : 's'} (1/R).`,
    `Solve: V(${netA}) = ${formatSI(ohms, 'V', 5)}.`,
    `Req = V(${netA}) / 1 A = ${formatSI(ohms, 'Ω', 5)}.`,
  ];
  return { ohms, nodal, reduction: seriesParallel(used, A, B, netA, netB), treatment };
}

/** Repeatedly combine parallel resistors and series pairs (through nodes with exactly two connections). */
function seriesParallel(input: Edge[], A: number, B: number, netA: string, netB: string): string[] | null {
  let edges = input.map((e) => ({ ...e }));
  const steps: string[] = [];
  const f = (r: number) => formatSI(r, 'Ω', 4);
  for (let guard = 0; guard < 1000; guard++) {
    if (edges.length === 1 && ((edges[0].a === A && edges[0].b === B) || (edges[0].a === B && edges[0].b === A))) {
      steps.push(`Req between ${netA} and ${netB} = ${f(edges[0].r)}.`);
      return steps;
    }
    // parallel: two edges between the same pair of nodes
    let done = false;
    for (let i = 0; i < edges.length && !done; i++)
      for (let j = i + 1; j < edges.length && !done; j++) {
        const x = edges[i];
        const y = edges[j];
        if ((x.a === y.a && x.b === y.b) || (x.a === y.b && x.b === y.a)) {
          const r = (x.r * y.r) / (x.r + y.r);
          steps.push(`${x.label} ∥ ${y.label} = ${f(x.r)}·${f(y.r)} / (${f(x.r)} + ${f(y.r)}) = ${f(r)}`);
          edges = edges.filter((_, k) => k !== i && k !== j).concat({ a: x.a, b: x.b, r, label: `(${x.label}∥${y.label})` });
          done = true;
        }
      }
    if (done) continue;
    // series: an inner node with exactly two edges
    const degree = new Map<number, number[]>();
    edges.forEach((e, k) => {
      degree.set(e.a, [...(degree.get(e.a) ?? []), k]);
      degree.set(e.b, [...(degree.get(e.b) ?? []), k]);
    });
    for (const [node, ks] of degree) {
      if (node === A || node === B) continue;
      if (ks.length === 1) {
        // dangling resistor: carries no current
        steps.push(`${edges[ks[0]].label} has one free end and carries no current: removed.`);
        edges = edges.filter((_, k) => k !== ks[0]);
        done = true;
        break;
      }
      if (ks.length === 2) {
        const [x, y] = [edges[ks[0]], edges[ks[1]]];
        const ends = [x.a === node ? x.b : x.a, y.a === node ? y.b : y.a];
        const r = x.r + y.r;
        steps.push(`${x.label} + ${y.label} (in series) = ${f(x.r)} + ${f(y.r)} = ${f(r)}`);
        edges = edges.filter((_, k) => k !== ks[0] && k !== ks[1]).concat({ a: ends[0], b: ends[1], r, label: `(${x.label}+${y.label})` });
        done = true;
        break;
      }
    }
    if (!done) return null; // not series–parallel (e.g. a bridge): nodal analysis only
  }
  return null;
}
