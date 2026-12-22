/**
 * Current in every wire and voltage of every net, for the live schematic.
 *
 * The solver knows currents through parts, not through individual drawn wires. Here the current at
 * each component pin is taken from the solution and distributed over the drawn wires of its net by
 * solving the wires as a resistive network (resistance proportional to drawn length, i.e. one
 * conductor type throughout). Where the wires of a net form a tree — nearly every schematic — the
 * result follows from Kirchhoff's current law alone and does not depend on that assumption; it only
 * decides how current shares between wires drawn in a closed loop.
 */
import { getDef } from '../component-library/library';
import { endpointExists, endpointKey, pinKey } from '../project-model/connectivity';
import { pinWorldPosition, polylineLength, wirePolyline } from '../project-model/geometry';
import type { Id, Project } from '../project-model/types';
import type { CircuitModel, Element } from './circuit';
import { luFactor, luSolve, type LuFactors } from './linalg';
import { bjtEval, diodeIV, mosEval } from './solver';

export interface FlowData {
  /** Time of each frame (s); null for an operating point, which has a single frame. */
  time: Float64Array | null;
  frames: number;
  /** Wire current per frame, A; positive from end a to end b. */
  wires: Record<Id, Float64Array>;
  /** Current per frame entering the component at each pin, A (key = pinKey). */
  pins: Record<string, Float64Array>;
  /** Net voltage per frame, V. */
  nets: Record<string, Float64Array>;
  /** Largest |current| in any wire or pin and largest |voltage| over all frames. */
  maxCurrent: number;
  maxVoltage: number;
}

const V = (x: Float64Array, n: number) => (n >= 0 ? x[n] : 0);

/** One element terminal that is a real component pin: `sign`·(element current `q`) enters the part there. */
interface Terminal {
  el: number;
  key: string;
  /** which element current: 0 = main, 1 = second (base, secondary) */
  q: 0 | 1;
  sign: number;
}

function terminals(project: Project, model: CircuitModel): Terminal[] {
  const out: Terminal[] = [];
  const nodeOfPin = (cid: Id, pin: string) => {
    const net = model.netlist.pinNet.get(pinKey(cid, pin));
    return net === undefined ? undefined : model.nodeOf.get(net);
  };
  model.elements.forEach((e, el) => {
    const c = project.components[e.cid];
    if (!c) return;
    const add = (pin: string, sign: number, q: 0 | 1 = 0) => out.push({ el, key: pinKey(e.cid, pin), q, sign });
    const pair = (a: string, b: string) => {
      add(a, 1);
      add(b, -1);
    };
    if (e.kind === 'Q') {
      add('C', 1, 0);
      add('B', 1, 1);
      add('E', -1, 0);
      add('E', -1, 1);
      return;
    }
    if (e.kind === 'M') return pair('D', 'S');
    if (e.kind === 'OA') return add('OUT', -1); // the return path is the (undrawn) supply
    switch (c.type) {
      case 'transformer':
        pair('P1', 'P2');
        add('S1', 1, 1);
        add('S2', -1, 1);
        return;
      case 'dc_motor': // the mechanical side of the model has no pins
        if (e.name.endsWith('.Ra')) add('+', 1);
        if (e.kind === 'XF') add('-', -1);
        return;
      case 'potentiometer':
        return e.name.endsWith('.1W') ? pair('1', 'W') : pair('W', '2');
      case 'relay':
        return e.name.endsWith('.coil') ? pair('A1', 'A2') : pair('COM', e.name.endsWith('.NO') ? 'NO' : 'NC');
      case 'plc_output':
        if (e.kind === 'SW') add('1', -1);
        return;
    }
    if (c.type.startsWith('gate_')) {
      if (e.kind === 'R') add('Y', -1);
      return;
    }
    if (e.kind === 'R' && e.name.endsWith('.Rs')) return; // in series with the junction, counted there
    const pins = getDef(c.type).pins;
    if (pins.length !== 2) return;
    const a = e.kind === 'D' ? e.extAnode : e.kind === 'XF' ? e.p1 : (e as { a: number }).a;
    const forward = nodeOfPin(e.cid, pins[0].id) === a;
    pair(pins[forward ? 0 : 1].id, pins[forward ? 1 : 0].id);
  });
  return out;
}

/** Current through an element from its first terminal at one solution point (capacitors: handled by the caller). */
function elementCurrent(e: Element, x: Float64Array, states: Map<string, boolean>, numNodes: number): [number, number] {
  switch (e.kind) {
    case 'R':
      return [(V(x, e.a) - V(x, e.b)) / e.r, 0];
    case 'SW': {
      const st = states.get(e.stateKey) ?? false;
      return [(V(x, e.a) - V(x, e.b)) / ((e.invert ? !st : st) ? e.ron : e.roff), 0];
    }
    case 'L':
    case 'V':
    case 'OA':
      return [x[numNodes + e.br], 0];
    case 'XF':
      return [x[numNodes + e.br], -e.ratio * x[numNodes + e.br]];
    case 'I':
      return [-e.dc, 0]; // delivered out of "+"
    case 'D':
      return [diodeIV(V(x, e.a) - V(x, e.k), e.is, e.n, e.bv, e.ibv).id, 0];
    case 'Q': {
      const o = bjtEval(e.pol * (V(x, e.b) - V(x, e.e)), e.pol * (V(x, e.b) - V(x, e.c)), e.is, e.bf, e.br);
      return [e.pol * o.ic, e.pol * o.ib];
    }
    case 'M': {
      let vd = V(x, e.d);
      let vs = V(x, e.s);
      let sign = 1;
      if (e.pol * (vd - vs) < 0) {
        [vd, vs] = [vs, vd];
        sign = -1;
      }
      return [sign * e.pol * mosEval(e.pol * (V(x, e.g) - vs), e.pol * (vd - vs), e.vth, e.k, e.lambda).id, 0];
    }
    case 'C':
      return [0, 0];
  }
}

interface NetWires {
  wires: { id: Id; a: number; b: number; r: number }[];
  /** pin key → node index of this net's wire graph */
  pinNode: Map<string, number>;
  /** node taken as reference (index removed from the matrix) */
  ref: number;
  lu: LuFactors | null;
}

/** Wire graph of one net. Pins at the same point, ground symbols, and equal net labels are one node. */
function netWires(project: Project, model: CircuitModel): NetWires[] {
  const out: NetWires[] = [];
  for (const net of model.netlist.nets) {
    const wires = net.wires.map((id) => project.wires[id]).filter((w) => w && endpointExists(project, w.a) && endpointExists(project, w.b));
    if (!wires.length) continue;
    const alias = new Map<string, string>(); // endpoint key → representative
    const first = new Map<string, string>();
    for (const p of net.pins) {
      const key = pinKey(p.componentId, p.pinId);
      const c = project.components[p.componentId];
      const at = pinWorldPosition(c, p.pinId);
      const ties = [`@${at.x.toFixed(3)},${at.y.toFixed(3)}`];
      if (c.type === 'ground') ties.push('#gnd');
      if (c.type === 'label') ties.push(`#${String(c.properties.net ?? '').trim()}`);
      alias.set(key, key);
      const root = (k: string): string => (alias.get(k) === k ? k : root(alias.get(k)!));
      for (const t of ties) {
        const f = first.get(t);
        if (f === undefined) first.set(t, key);
        else alias.set(root(key), root(f));
      }
    }
    const rep = (k: string): string => {
      const a = alias.get(k);
      return a === undefined || a === k ? k : rep(a);
    };
    const index = new Map<string, number>();
    const ix = (k: string) => {
      const r = rep(k);
      let i = index.get(r);
      if (i === undefined) index.set(r, (i = index.size));
      return i;
    };
    const ground = first.get('#gnd');
    const ref = ground !== undefined ? ix(ground) : 0;
    const ws = wires.map((w) => ({ id: w.id, a: ix(endpointKey(w.a)), b: ix(endpointKey(w.b)), r: polylineLength(wirePolyline(project, w)) + 1e-3 }));
    const pinNode = new Map(net.pins.map((p) => { const k = pinKey(p.componentId, p.pinId); return [k, ix(k)] as const; }));
    const n = index.size;
    const pos = (i: number) => (i < ref ? i : i - 1);
    const G = Array.from({ length: n - 1 }, () => new Float64Array(n - 1));
    for (const w of ws) {
      if (w.a === w.b) continue;
      const g = 1 / w.r;
      if (w.a !== ref) G[pos(w.a)][pos(w.a)] += g;
      if (w.b !== ref) G[pos(w.b)][pos(w.b)] += g;
      if (w.a !== ref && w.b !== ref) {
        G[pos(w.a)][pos(w.b)] -= g;
        G[pos(w.b)][pos(w.a)] -= g;
      }
    }
    let lu: LuFactors | null = null;
    try {
      lu = n > 1 ? luFactor(G) : null;
    } catch {
      continue; // cannot happen for a connected net; leave its wires without a current
    }
    out.push({ wires: ws, pinNode, ref, lu });
  }
  return out;
}

export interface FlowPoint {
  x: Float64Array;
  states: Map<string, boolean>;
}

/**
 * @param at solution points; for a transient, frame `k` uses points `idx[k] − 1` and `idx[k]`
 *   and shows the mean over that step, for which the trapezoidal rule gives exactly C·Δv/h in a
 *   capacitor, so the displayed currents satisfy Kirchhoff's current law.
 */
export function computeFlow(project: Project, model: CircuitModel, at: FlowPoint[], tran?: { time: Float64Array; idx: number[] }): FlowData {
  const terms = terminals(project, model);
  const graphs = netWires(project, model);
  const frames = tran ? tran.idx.length : 1;
  const flow: FlowData = { time: tran ? new Float64Array(frames) : null, frames, wires: {}, pins: {}, nets: {}, maxCurrent: 0, maxVoltage: 0 };
  for (const t of terms) flow.pins[t.key] ??= new Float64Array(frames);
  for (const g of graphs) for (const w of g.wires) flow.wires[w.id] = new Float64Array(frames);
  for (const net of model.netlist.nets) flow.nets[net.name] = new Float64Array(frames);

  for (let f = 0; f < frames; f++) {
    const k = tran ? tran.idx[f] : 0;
    const now = at[k];
    if (tran) flow.time![f] = tran.time[k];
    // the first step is backward Euler: its end-of-step values are the consistent ones
    const step = tran ? Math.max(k, 1) : 0;
    const end = at[step];
    const start = step >= 2 ? at[step - 1] : null;
    const h = tran ? tran.time[step] - tran.time[step - 1] : 0;
    const cur = model.elements.map((e): [number, number] => {
      if (e.kind === 'C') {
        if (!tran) return [0, 0];
        const p = at[step - 1].x;
        return [(e.c * (V(end.x, e.a) - V(end.x, e.b) - V(p, e.a) + V(p, e.b))) / h, 0];
      }
      const b = elementCurrent(e, end.x, end.states, model.numNodes);
      if (!start) return b;
      const a = elementCurrent(e, start.x, start.states, model.numNodes);
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    });
    for (const t of terms) flow.pins[t.key][f] += t.sign * cur[t.el][t.q];
    for (const [name, arr] of Object.entries(flow.nets)) {
      arr[f] = V(now.x, model.nodeOf.get(name) ?? -1);
      flow.maxVoltage = Math.max(flow.maxVoltage, Math.abs(arr[f]));
    }
    for (const g of graphs) {
      if (!g.lu) continue;
      const pos = (i: number) => (i < g.ref ? i : i - 1);
      const b = new Float64Array(g.lu.n);
      for (const [key, node] of g.pinNode) {
        const i = flow.pins[key]?.[f];
        if (i && node !== g.ref) b[pos(node)] -= i; // current into the part leaves the wires
      }
      const v = luSolve(g.lu, b);
      const vAt = (i: number) => (i === g.ref ? 0 : v[pos(i)]);
      for (const w of g.wires) {
        const i = (vAt(w.a) - vAt(w.b)) / w.r;
        flow.wires[w.id][f] = i;
        flow.maxCurrent = Math.max(flow.maxCurrent, Math.abs(i));
      }
    }
  }
  for (const a of Object.values(flow.pins)) for (const i of a) flow.maxCurrent = Math.max(flow.maxCurrent, Math.abs(i));
  return flow;
}

/** False when only leakage through open contacts (1 GΩ) flows anywhere. */
export const carriesCurrent = (f: FlowData): boolean => f.maxCurrent > Math.max(1e-9, 2e-9 * f.maxVoltage);

/** Evenly spaced point indices 0…steps, at most `max` + 1 of them, always including both ends. */
export function frameIndices(steps: number, max = 600): number[] {
  const n = Math.min(steps, max);
  return Array.from({ length: n + 1 }, (_, i) => Math.round((i * steps) / n));
}
