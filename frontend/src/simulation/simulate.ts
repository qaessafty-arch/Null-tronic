import { getDef } from '../component-library/library';
import { formatSI } from '../calculations/units';
import type { Finding, Id, Project } from '../project-model/types';
import { buildCircuit, type CircuitModel, type Element } from './circuit';
import { computeFlow, frameIndices, type FlowData } from './flow';
import { ConvergenceError, diodeIV, bjtEval, mosEval, solveAC, solveOperatingPoint, solveTransient, hasDiscrete } from './solver';

export interface ComponentResult {
  /** Voltage across the component (first pin minus second pin), V. */
  voltage?: number;
  /** Current through the component (into first pin), A. */
  current?: number;
  /** Power absorbed, W (negative = delivering). */
  power?: number;
  /** Discrete state: switch closed / coil energised / PLC input on. */
  state?: boolean;
  /** Additional named quantities (Ic, Ib, Vce, region ...). */
  extra?: Record<string, number | string>;
}

export interface OpResult {
  kind: 'op';
  ok: true;
  nodeVoltages: Record<string, number>;
  components: Record<Id, ComponentResult>;
  iterations: number;
  method: string;
  findings: Finding[];
  states: Record<string, boolean>;
  timestamp: string;
  /** Wire currents and net voltages for the live schematic. */
  flow?: FlowData;
}

export type TraceUnit = 'V' | 'A' | 'rad/s';
export interface Trace {
  name: string;
  unit: TraceUnit;
  values: Float64Array;
}

export interface TranResultView {
  kind: 'tran';
  ok: true;
  time: Float64Array;
  traces: Trace[];
  findings: Finding[];
  timestamp: string;
  /**
   * Time-step error estimate: the run is repeated with twice the step and, for the second-order
   * trapezoidal rule, error(h) ≈ |x(h) − x(2h)| / 3 (Richardson). Largest value over the voltage
   * traces, absolute and relative to that trace's range. Absent when not estimated.
   */
  accuracy?: StepAccuracy;
  /** How many internal steps were taken per output step (automatic refinement; 1 = as entered). */
  refinement?: number;
  /** Wire currents and net voltages over time for the live schematic. */
  flow?: FlowData;
}

export interface StepAccuracy {
  maxError: number;
  relative: number;
  trace: string;
  unit: string;
}

export interface AcResultView {
  kind: 'ac';
  ok: true;
  freq: Float64Array;
  traces: { name: string; magDb: Float64Array; phaseDeg: Float64Array }[];
  findings: Finding[];
  timestamp: string;
}

export interface SimFailure {
  kind: 'op' | 'tran' | 'ac';
  ok: false;
  error: string;
  findings: Finding[];
  timestamp: string;
}

export type SimResult = OpResult | TranResultView | AcResultView | SimFailure;

const V = (x: Float64Array, n: number) => (n >= 0 ? x[n] : 0);

function preflight(project: Project, model: CircuitModel): Finding[] {
  const f: Finding[] = [];
  const simulatable = model.elements.length;
  if (simulatable === 0) f.push({ id: 'sim-empty', status: 'error', code: 'SIM_EMPTY', message: 'Nothing to simulate: the design contains no simulatable components.', refs: [] });
  if (!model.hasGround && simulatable > 0)
    f.push({ id: 'sim-gnd', status: 'error', code: 'NO_GROUND', message: 'No ground (0 V reference) symbol is connected. Add a Ground component.', refs: [], basis: 'Nodal analysis needs a reference node.' });
  if (!model.elements.some((e) => e.kind === 'V' || e.kind === 'I'))
    f.push({ id: 'sim-src', status: 'warning', code: 'NO_SOURCE', message: 'No independent source: every voltage will be 0 V.', refs: [] });
  if (model.plcError) f.push({ id: 'plc-syntax', status: 'error', code: 'PLC_SYNTAX', message: `PLC program: ${model.plcError}`, refs: [], basis: 'Structured Text subset: assignments, IF/ELSIF/ELSE, NOT/AND/XOR/OR, TON/TOF/CTU function blocks.' });
  if (model.plc) {
    const known = new Set([...model.plcInputs.map((i) => i.address), ...model.plcOutputs.map((o) => o.address)]);
    for (const name of model.plc.read) if (/^[IQ]\d/.test(name) && !known.has(name)) f.push({ id: `plc-io-${name}`, status: 'warning', code: 'PLC_UNWIRED_IO', message: `PLC program uses ${name}, but no PLC I/O component has that address (reads FALSE).`, refs: [] });
    for (const name of model.plc.written) if (/^Q\d/.test(name) && !known.has(name)) f.push({ id: `plc-o-${name}`, status: 'warning', code: 'PLC_UNWIRED_IO', message: `PLC program writes ${name}, but no PLC output has that address.`, refs: [] });
  }
  if (model.gates.length) f.push({ id: 'logic-model', status: 'review', code: 'LOGIC_MODEL', message: 'Logic gates use a zero-delay combinational model with ideal output levels behind an output resistance; propagation delay and supply current are not modelled.', refs: [] });
  for (const u of model.unsupported) f.push({ id: `sim-ns-${u.cid}`, status: 'not-evaluated', code: 'NOT_SIMULATED', message: `${u.ref}: ${u.reason}.`, refs: [u.cid] });
  for (const c of model.netlist.conflicts) f.push({ id: `sim-lbl-${c.net}`, status: 'warning', code: 'LABEL_CONFLICT', message: `Net ${c.net} has several labels (${c.labels.join(', ')}); they are shorted together.`, refs: [] });
  // floating subcircuits (no DC path to ground)
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a)!.push(b);
    adj.get(b)!.push(a);
  };
  for (const e of model.elements) {
    switch (e.kind) {
      case 'R':
      case 'L':
      case 'V':
      case 'SW':
        link(e.a, e.b);
        break;
      case 'D':
        link(e.a, e.k);
        break;
      case 'Q':
        link(e.b, e.e);
        link(e.c, e.e);
        break;
      case 'M':
        link(e.d, e.s);
        break;
      case 'OA':
        link(e.out, -1);
        break;
      case 'XF':
        link(e.p1, e.p2);
        link(e.s1, e.s2);
        break;
      default:
        break;
    }
  }
  const seen = new Set<number>([-1]);
  const stack = [-1];
  while (stack.length) {
    const n = stack.pop()!;
    for (const m of adj.get(n) ?? []) if (!seen.has(m)) {
      seen.add(m);
      stack.push(m);
    }
  }
  if (model.hasGround) {
    for (let i = 0; i < model.nodeNames.length; i++) {
      const name = model.nodeNames[i];
      if (name.includes('#')) continue;
      if (!seen.has(i)) {
        const net = model.netlist.byName.get(name);
        f.push({
          id: `sim-float-${name}`,
          status: 'warning',
          code: 'FLOATING_NODE',
          message: `Net ${name} has no DC path to ground; its voltage is set only by a 1 pΩ⁻¹ shunt and is not meaningful.`,
          refs: net ? net.pins.map((p) => p.componentId) : [],
          basis: 'Every node needs a DC path to the reference for a unique operating point.',
        });
      }
    }
  }
  void project;
  return f;
}

function componentResults(project: Project, model: CircuitModel, x: Float64Array, states: Map<string, boolean>): Record<Id, ComponentResult> {
  const out: Record<Id, ComponentResult> = {};
  const get = (cid: Id) => (out[cid] ??= {});
  for (const e of model.elements) {
    const r = get(e.cid);
    switch (e.kind) {
      case 'R': {
        const v = V(x, e.a) - V(x, e.b);
        const i = v / e.r;
        if (e.role === 'rs') {
          r.power = (r.power ?? 0) + v * i;
          break;
        }
        if (e.role === 'coil') {
          r.extra = { ...(r.extra ?? {}), coilVoltage: v, coilCurrent: i };
          r.voltage = v;
          r.current = i;
          r.power = v * i;
          break;
        }
        r.voltage = v;
        r.current = i;
        r.power = v * i;
        break;
      }
      case 'C':
        r.voltage = V(x, e.a) - V(x, e.b);
        r.current = 0;
        r.power = 0;
        break;
      case 'L': {
        const i = x[model.numNodes + e.br];
        r.voltage = V(x, e.a) - V(x, e.b);
        r.current = i;
        r.power = r.voltage * i;
        break;
      }
      case 'V': {
        const i = x[model.numNodes + e.br];
        r.voltage = V(x, e.a) - V(x, e.b);
        if (e.meter) {
          r.current = i;
          r.power = 0;
        } else {
          r.current = -i; // current delivered out of "+"
          r.power = r.voltage * i;
        }
        break;
      }
      case 'I': {
        const v = V(x, e.a) - V(x, e.b);
        r.voltage = v;
        r.current = e.dc;
        r.power = -v * e.dc;
        break;
      }
      case 'D': {
        const vd = V(x, e.a) - V(x, e.k);
        const { id } = diodeIV(vd, e.is, e.n, e.bv, e.ibv);
        r.voltage = V(x, e.extAnode) - V(x, e.k);
        r.current = id;
        r.power = (r.power ?? 0) + vd * id;
        break;
      }
      case 'Q': {
        const vb = V(x, e.b);
        const vc = V(x, e.c);
        const ve = V(x, e.e);
        const o = bjtEval(e.pol * (vb - ve), e.pol * (vb - vc), e.is, e.bf, e.br);
        const ic = e.pol * o.ic;
        const ib = e.pol * o.ib;
        const vce = vc - ve;
        const vbe = vb - ve;
        const region = e.pol * vbe < 0.4 ? 'cut-off' : e.pol * (vb - vc) > 0.4 ? 'saturation' : 'active';
        r.current = ic;
        r.voltage = vce;
        r.power = vce * ic + vbe * ib;
        r.extra = { Ic: ic, Ib: ib, Ie: -(ic + ib), Vbe: vbe, Vce: vce, region };
        break;
      }
      case 'M': {
        let vd = V(x, e.d);
        let vs = V(x, e.s);
        const vg = V(x, e.g);
        let sign = 1;
        if (e.pol * (vd - vs) < 0) {
          [vd, vs] = [vs, vd];
          sign = -1;
        }
        const o = mosEval(e.pol * (vg - vs), e.pol * (vd - vs), e.vth, e.k, e.lambda);
        const id = sign * e.pol * o.id;
        r.current = id;
        r.voltage = V(x, e.d) - V(x, e.s);
        r.power = r.voltage * id;
        r.extra = { Id: id, Vgs: V(x, e.g) - V(x, e.s), Vds: r.voltage, region: o.region };
        break;
      }
      case 'OA': {
        const i = x[model.numNodes + e.br];
        r.voltage = V(x, e.out);
        r.current = i;
        r.extra = { Vout: V(x, e.out), Vdiff: V(x, e.p) - V(x, e.n), saturated: Math.abs(V(x, e.out) - e.vpos) < 0.05 || Math.abs(V(x, e.out) - e.vneg) < 0.05 ? 'yes' : 'no' };
        break;
      }
      case 'XF': {
        const ip = x[model.numNodes + e.br];
        r.voltage = V(x, e.p1) - V(x, e.p2);
        r.current = ip;
        r.extra = { Vs: V(x, e.s1) - V(x, e.s2), Is: -e.ratio * ip };
        break;
      }
      case 'SW': {
        const st = states.get(e.stateKey) ?? false;
        const closed = e.invert ? !st : st;
        const v = V(x, e.a) - V(x, e.b);
        if (e.name.includes('.')) {
          r.extra = { ...(r.extra ?? {}), [`${e.name.split('.')[1]} contact`]: closed ? 'closed' : 'open' };
        } else {
          r.voltage = v;
          r.current = v / (closed ? e.ron : e.roff);
          r.state = closed;
        }
        break;
      }
    }
  }
  for (const c of model.coils) get(c.cid).state = states.get(c.stateKey) ?? false;
  for (const g of model.gates) {
    const r = get(g.cid);
    r.state = states.get(g.stateKey) ?? false;
    r.extra = { ...(r.extra ?? {}), inputs: g.inputs.map((n, i) => `${'AB'[i]}=${(states.get(`gin:${g.cid}:${i}`) ?? false) ? 1 : 0} (${V(x, n).toFixed(2)} V)`).join(', '), output: r.state ? 'HIGH' : 'LOW' };
  }
  for (const o of model.plcOutputs) get(o.cid).state = states.get(o.stateKey) ?? false;
  // DC motors: terminal quantities and mechanical state (speed node voltage = ω in rad/s)
  for (const mo of model.motors) {
    const r = get(mo.cid);
    const L = model.elements[mo.inductor] as Extract<Element, { kind: 'L' }>;
    const i = x[model.numNodes + L.br];
    const w = V(x, mo.speedNode);
    r.voltage = V(x, mo.a) - V(x, mo.b);
    r.current = i;
    r.power = r.voltage * i;
    r.extra = { 'speed (rad/s)': w, 'speed (rpm)': (w * 60) / (2 * Math.PI), 'torque (N·m)': mo.k * i, 'back-EMF (V)': mo.k * w, 'mechanical power (W)': mo.k * i * w };
    r.state = Math.abs(w) > 1e-3;
  }
  // potentiometers: voltage across the whole track and the wiper voltage
  for (const c of Object.values(project.components)) {
    if (c.type !== 'potentiometer') continue;
    const at = (pin: string) => {
      const net = model.netlist.pinNet.get(`p:${c.id}:${pin}`);
      const n = net === undefined ? undefined : model.nodeOf.get(net);
      return n === undefined ? 0 : V(x, n);
    };
    const r = get(c.id);
    r.voltage = at('1') - at('2');
    r.extra = { 'wiper (V)': at('W') };
  }
  for (const p of model.plcInputs) {
    const v = V(x, p.node);
    get(p.cid).voltage = v;
    get(p.cid).state = v >= p.threshold;
  }
  // probes report their net voltage
  for (const c of Object.values(project.components)) {
    if (c.type !== 'probe') continue;
    const net = model.netlist.pinNet.get(`p:${c.id}:1`);
    const n = net === undefined ? undefined : model.nodeOf.get(net);
    if (n !== undefined) get(c.id).voltage = V(x, n);
  }
  return out;
}

/** Engineering checks that need simulation results (ratings, polarity). */
function ratingFindings(project: Project, res: Record<Id, ComponentResult>): Finding[] {
  const f: Finding[] = [];
  for (const [cid, r] of Object.entries(res)) {
    const c = project.components[cid];
    if (!c) continue;
    const pr = c.properties;
    if (c.type === 'resistor' && typeof pr.powerRating === 'number' && r.power !== undefined && pr.powerRating > 0) {
      const ratio = Math.abs(r.power) / pr.powerRating;
      if (ratio > 1)
        f.push({ id: `rate-${cid}`, status: 'error', code: 'OVER_POWER', message: `${c.ref} dissipates ${formatSI(Math.abs(r.power), 'W')}, above its ${formatSI(pr.powerRating, 'W')} rating.`, refs: [cid], basis: 'P = I²R compared with the entered power rating.' });
      else if (ratio > 0.5)
        f.push({ id: `rate-${cid}`, status: 'warning', code: 'POWER_MARGIN', message: `${c.ref} dissipates ${formatSI(Math.abs(r.power), 'W')} (${Math.round(ratio * 100)} % of rating). Consider a 50 % derating margin.`, refs: [cid], basis: 'Common design practice of operating resistors at ≤ 50 % of rated power (assumption).' });
    }
    if ((c.type === 'led' || c.type === 'diode') && typeof pr.maxCurrent === 'number' && r.current !== undefined) {
      if (pr.maxCurrent <= 0) {
        if (Math.abs(r.current) > 1e-6) f.push({ id: `rate-${cid}`, status: 'not-evaluated', code: 'NO_RATING', message: `${c.ref}: maximum current not entered; current ${formatSI(r.current, 'A')} not checked.`, refs: [cid] });
      } else if (r.current > pr.maxCurrent) {
        f.push({ id: `rate-${cid}`, status: 'error', code: 'OVER_CURRENT', message: `${c.ref} forward current ${formatSI(r.current, 'A')} exceeds the entered maximum ${formatSI(pr.maxCurrent, 'A')}.`, refs: [cid], basis: 'Simulated current compared with the entered rating.' });
      }
    }
    if (c.type === 'zener' && typeof pr.powerRating === 'number' && r.power !== undefined && Math.abs(r.power) > pr.powerRating)
      f.push({ id: `rate-${cid}`, status: 'error', code: 'OVER_POWER', message: `${c.ref} dissipates ${formatSI(Math.abs(r.power), 'W')}, above ${formatSI(pr.powerRating, 'W')}.`, refs: [cid] });
    if ((c.type === 'capacitor' || c.type === 'capacitor_polarized') && typeof pr.voltageRating === 'number' && r.voltage !== undefined && Math.abs(r.voltage) > pr.voltageRating)
      f.push({ id: `rate-${cid}`, status: 'error', code: 'OVER_VOLTAGE', message: `${c.ref} sees ${formatSI(r.voltage, 'V')}, above its ${formatSI(pr.voltageRating, 'V')} rating.`, refs: [cid] });
    if (c.type === 'capacitor_polarized' && r.voltage !== undefined && r.voltage < -0.5)
      f.push({ id: `pol-${cid}`, status: 'error', code: 'REVERSE_POLARITY', message: `${c.ref} is reverse biased (${formatSI(r.voltage, 'V')}).`, refs: [cid] });
    if (c.type === 'opamp' && r.extra?.saturated === 'yes')
      f.push({ id: `oa-${cid}`, status: 'warning', code: 'OPAMP_SATURATED', message: `${c.ref} output is at its limit (${formatSI(r.voltage ?? 0, 'V')}).`, refs: [cid] });
    if (c.type === 'relay' || c.type === 'coil') {
      const v = Math.abs(Number(r.extra?.coilVoltage ?? 0));
      const rated = Number(pr.coilVoltage);
      if (rated > 0 && v > rated * 1.1)
        f.push({ id: `coil-${cid}`, status: 'warning', code: 'COIL_OVERVOLTAGE', message: `${c.ref} coil voltage ${formatSI(v, 'V')} exceeds rated ${formatSI(rated, 'V')} by more than 10 %.`, refs: [cid] });
    }
  }
  return f;
}

const stamp = () => new Date().toISOString();

export function runOperatingPoint(project: Project, states?: Map<string, boolean>): OpResult | SimFailure {
  const model = buildCircuit(project);
  const findings = preflight(project, model);
  if (findings.some((f) => f.status === 'error')) return { kind: 'op', ok: false, error: findings.find((f) => f.status === 'error')!.message, findings, timestamp: stamp() };
  try {
    const sol = solveOperatingPoint(model, states);
    if (model.plc && [...model.plc.fbs.values()].some((t) => t !== 'CTU')) findings.push({ id: 'plc-timer-op', status: 'review', code: 'PLC_TIMER_OP', message: 'PLC timers follow simulation time: at the operating point no time has elapsed (TON outputs are off unless PT is 0). Run a transient analysis to see the timing.', refs: [] });
    const nodeVoltages: Record<string, number> = {};
    model.nodeNames.forEach((n, i) => {
      if (!n.includes('#')) nodeVoltages[n] = sol.x[i];
    });
    for (const net of model.netlist.nets) if (net.isGround) nodeVoltages[net.name] = 0;
    const comps = componentResults(project, model, sol.x, sol.states);
    findings.push(...ratingFindings(project, comps));
    for (const g of model.gates)
      g.inputs.forEach((_, i) => {
        if (sol.states.get(`undef:gin:${g.cid}:${i}`))
          findings.push({ id: `undef-${g.cid}-${i}`, status: 'warning', code: 'LOGIC_UNDEFINED', message: `${g.ref} input ${'AB'[i]} sits between VIL and VIH (undefined logic level) during the solution.`, refs: [g.cid], basis: `VIL ${g.vil.toFixed(2)} V, VIH ${g.vih.toFixed(2)} V for the selected family.` });
      });
    if (sol.oscillation) findings.push({ id: 'sim-osc', status: 'warning', code: 'RELAY_OSCILLATION', message: 'Relay states do not settle (the circuit oscillates, e.g. a relay that interrupts its own coil). Showing the last state.', refs: [] });
    if (sol.method !== 'newton') findings.push({ id: 'sim-method', status: 'review', code: 'CONTINUATION', message: `Operating point found with ${sol.method}; verify the result.`, refs: [] });
    if (Object.values(project.components).some((c) => c.type === 'opamp'))
      findings.push({ id: 'sim-oa-model', status: 'review', code: 'MODEL_LIMIT', message: 'Op-amps use an ideal high-gain macro-model (no input bias, offset, bandwidth or slew-rate limits).', refs: [] });
    return { kind: 'op', ok: true, nodeVoltages, components: comps, iterations: sol.iterations, method: sol.method, findings, states: Object.fromEntries(sol.states), timestamp: stamp(), flow: computeFlow(project, model, [{ x: sol.x, states: sol.states }]) };
  } catch (e) {
    const msg = e instanceof ConvergenceError ? e.message : `Simulation failed: ${(e as Error).message}`;
    return { kind: 'op', ok: false, error: msg, findings: [...findings, { id: 'sim-fail', status: 'error', code: 'SIM_FAILED', message: msg, refs: [] }], timestamp: stamp() };
  }
}

function elementTraceSources(project: Project, model: CircuitModel): { name: string; unit: TraceUnit; get: (x: Float64Array) => number }[] {
  const traces: { name: string; unit: TraceUnit; get: (x: Float64Array) => number }[] = [];
  const probeNets = new Set<string>();
  for (const c of Object.values(project.components)) {
    if (c.type !== 'probe') continue;
    const net = model.netlist.pinNet.get(`p:${c.id}:1`);
    if (!net) continue;
    const n = model.nodeOf.get(net);
    if (n === undefined) continue;
    probeNets.add(net);
    traces.push({ name: `V(${String(c.properties.name || net)})`, unit: 'V', get: (x) => V(x, n) });
  }
  if (traces.length === 0) {
    model.nodeNames.forEach((name, i) => {
      if (!name.includes('#')) traces.push({ name: `V(${name})`, unit: 'V', get: (x) => x[i] });
    });
  }
  for (const e of model.elements) {
    if (e.kind === 'V' && e.meter) traces.push({ name: `I(${e.name})`, unit: 'A', get: (x) => x[model.numNodes + e.br] });
    if (e.kind === 'L' && model.motors.some((m) => m.cid === e.cid)) {
      const mo = model.motors.find((m) => m.cid === e.cid)!;
      traces.push({ name: `speed(${mo.name})`, unit: 'rad/s', get: (x) => V(x, mo.speedNode) });
    }
    if (e.kind === 'L') traces.push({ name: `I(${e.name})`, unit: 'A', get: (x) => x[model.numNodes + e.br] });
    if (e.kind === 'V' && !e.meter && e.wave) traces.push({ name: `I(${e.name})`, unit: 'A', get: (x) => -x[model.numNodes + e.br] });
  }
  return traces;
}

type Tran = ReturnType<typeof solveTransient>;

/**
 * Time-step error of `fine` from a run with twice its step: error ≈ |fine − coarse| / (2^p − 1).
 * p = 2 is the order of the trapezoidal rule; when an earlier pair of runs shows slower convergence
 * (switching edges inside a step), the observed order is used so the estimate stays honest.
 */
function stepError(srcs: ReturnType<typeof elementTraceSources>, fine: Tran, coarse: Tran, prevDiff: number | null): StepAccuracy & { diff: number } | undefined {
  let best: (StepAccuracy & { diff: number }) | undefined;
  for (const s of srcs) {
    if (s.unit !== 'V') continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (const x of fine.xs) {
      const v = s.get(x);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const range = Math.max(hi - lo, Math.abs(hi), Math.abs(lo), 1e-12);
    let diff = 0;
    coarse.xs.forEach((x, i) => {
      diff = Math.max(diff, Math.abs(s.get(fine.xs[2 * i]) - s.get(x)));
    });
    if (!best || diff / range > best.diff) best = { maxError: diff, relative: 0, trace: s.name, unit: s.unit, diff: diff / range };
  }
  if (!best) return undefined;
  const p = prevDiff !== null && best.diff > 0 ? Math.min(2, Math.max(0.5, Math.log2(prevDiff / best.diff))) : 2;
  const k = 1 / (2 ** p - 1);
  return { ...best, maxError: best.maxError * k, relative: best.diff * k };
}

/** Target for automatic refinement: 0.1 % of a trace's range. */
export const REFINE_TARGET = 1e-3;
const REFINE_MAX_FACTOR = 64;
const REFINE_MAX_STEPS = 100_000;

export interface TransientOptions {
  /** Halve the internal step until the estimated error is below {@link REFINE_TARGET} (or a limit is reached). */
  refine?: boolean;
}

export function runTransient(project: Project, tstop: number, steps: number, states?: Map<string, boolean>, uic = false, opts: TransientOptions = {}): TranResultView | SimFailure {
  const model = buildCircuit(project);
  const findings = preflight(project, model);
  if (findings.some((f) => f.status === 'error')) return { kind: 'tran', ok: false, error: findings.find((f) => f.status === 'error')!.message, findings, timestamp: stamp() };
  try {
    let run = solveTransient(model, tstop, steps, states, uic);
    const srcs = elementTraceSources(project, model);
    let factor = 1;
    let accuracy: ReturnType<typeof stepError>;
    // Not estimated for switching elements (relays, logic, PLC: a different step moves the switching
    // instants, which is not integration error) or very short runs.
    if (steps >= 20 && steps % 2 === 0 && !hasDiscrete(model)) {
      try {
        accuracy = stepError(srcs, run, solveTransient(model, tstop, steps / 2, states, uic), null);
        while (opts.refine && accuracy && accuracy.relative > REFINE_TARGET && factor < REFINE_MAX_FACTOR && steps * factor * 2 <= REFINE_MAX_STEPS) {
          const finer = solveTransient(model, tstop, steps * factor * 2, states, uic);
          accuracy = stepError(srcs, finer, run, accuracy.diff);
          run = finer;
          factor *= 2;
        }
      } catch {
        /* a coarser or finer run did not converge: keep the last good run and its estimate */
      }
    }
    const time = Float64Array.from({ length: steps + 1 }, (_, i) => run.time[i * factor]);
    const traces: Trace[] = srcs.map((s) => ({ name: s.name, unit: s.unit, values: Float64Array.from({ length: steps + 1 }, (_, i) => s.get(run.xs[i * factor])) }));
    const h = formatSI(tstop / (steps * factor), 's');
    if (accuracy) {
      const pct = 100 * accuracy.relative;
      const refined = factor > 1 ? ` The step was refined ${factor}× automatically.` : '';
      const msg = `Estimated time-step error ≤ ${formatSI(accuracy.maxError, accuracy.unit)} (${pct < 0.01 ? '< 0.01' : pct.toFixed(2)} % of the ${accuracy.trace} range), from a second run with twice the step (h = ${h}, trapezoidal).${refined}`;
      if (accuracy.relative > 0.01) findings.push({ id: 'tran-accuracy', status: 'warning', code: 'TRAN_STEP_ERROR', message: `${msg} Increase the number of steps for accurate values.`, refs: [] });
      else findings.push({ id: 'tran-accuracy', status: 'review', code: 'TRAN_STEP_ERROR', message: msg, refs: [] });
    } else findings.push({ id: 'tran-method', status: 'review', code: 'TRAN_METHOD', message: `Fixed-step trapezoidal integration, h = ${h}. Reduce the step if waveforms look under-resolved.`, refs: [] });
    const flow = computeFlow(project, model, run.xs.map((x, i) => ({ x, states: run.states[i] })), { time: run.time, idx: frameIndices(steps * factor) });
    const acc = accuracy && { maxError: accuracy.maxError, relative: accuracy.relative, trace: accuracy.trace, unit: accuracy.unit };
    return { kind: 'tran', ok: true, time, traces, findings, timestamp: stamp(), refinement: factor, flow, ...(acc ? { accuracy: acc } : {}) };
  } catch (e) {
    const msg = (e as Error).message;
    return { kind: 'tran', ok: false, error: msg, findings: [...findings, { id: 'sim-fail', status: 'error', code: 'SIM_FAILED', message: msg, refs: [] }], timestamp: stamp() };
  }
}

export function runAC(project: Project, fStart: number, fStop: number, ppd: number): AcResultView | SimFailure {
  const model = buildCircuit(project);
  const findings = preflight(project, model);
  if (!model.elements.some((e) => e.kind === 'V' && e.acMag > 0)) findings.push({ id: 'ac-src', status: 'error', code: 'NO_AC_SOURCE', message: 'AC analysis needs a sine source (its amplitude is the AC excitation).', refs: [] });
  if (findings.some((f) => f.status === 'error')) return { kind: 'ac', ok: false, error: findings.find((f) => f.status === 'error')!.message, findings, timestamp: stamp() };
  try {
    const r = solveAC(model, fStart, fStop, ppd);
    const nodes = traceNodes(project, model);
    const traces = nodes.map(({ name, idx }) => {
      const mag = new Float64Array(r.freq.length);
      const ph = new Float64Array(r.freq.length);
      for (let k = 0; k < r.freq.length; k++) {
        const re = r.re[k][idx];
        const im = r.im[k][idx];
        mag[k] = 20 * Math.log10(Math.max(Math.hypot(re, im), 1e-30));
        ph[k] = (Math.atan2(im, re) * 180) / Math.PI;
      }
      return { name: `V(${name})`, magDb: mag, phaseDeg: ph };
    });
    findings.push({ id: 'ac-lin', status: 'review', code: 'AC_LINEAR', message: 'Small-signal analysis linearised at the operating point (device capacitances not modelled).', refs: [] });
    return { kind: 'ac', ok: true, freq: r.freq, traces, findings, timestamp: stamp() };
  } catch (e) {
    const msg = (e as Error).message;
    return { kind: 'ac', ok: false, error: msg, findings: [...findings, { id: 'sim-fail', status: 'error', code: 'SIM_FAILED', message: msg, refs: [] }], timestamp: stamp() };
  }
}

function traceNodes(project: Project, model: CircuitModel): { name: string; idx: number }[] {
  const out: { name: string; idx: number }[] = [];
  for (const c of Object.values(project.components)) {
    if (c.type !== 'probe') continue;
    const net = model.netlist.pinNet.get(`p:${c.id}:1`);
    const n = net ? model.nodeOf.get(net) : undefined;
    if (net && n !== undefined && n >= 0) out.push({ name: String(c.properties.name || net), idx: n });
  }
  if (out.length) return out;
  model.nodeNames.forEach((name, i) => {
    if (!name.includes('#')) out.push({ name, idx: i });
  });
  return out;
}

/** Helper for UI: describe which components are simulated. */
export function simulationCoverage(project: Project): { simulated: number; notSimulated: string[] } {
  let simulated = 0;
  const notSimulated: string[] = [];
  for (const c of Object.values(project.components)) {
    const d = getDef(c.type);
    if (d.simulation === 'none') notSimulated.push(c.ref);
    else simulated++;
  }
  return { simulated, notSimulated };
}

export type { Element };
