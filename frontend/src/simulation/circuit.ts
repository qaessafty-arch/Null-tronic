import { getDef, DIODE_PRESETS } from '../component-library/library';
import { buildNetlist, pinKey, type Netlist } from '../project-model/connectivity';
import type { ComponentInstance, Id, Project, PropertyValue } from '../project-model/types';
import { compilePlc, normaliseAddress, type PlcProgram } from './plc';

/**
 * Converts the authoritative project model into a flat element list for the MNA solver.
 * Each element keeps the id of the component it came from so results map back onto the model.
 */

/** Thermal voltage kT/q at 300.15 K (27 °C, the SPICE default TNOM); k = 1.380649e-23 J/K, q = 1.602176634e-19 C. */
export const VT_300K = (1.380649e-23 * 300.15) / 1.602176634e-19;

export interface Wave {
  amp: number;
  freq: number;
  offset: number;
  phaseDeg: number;
  /** default 'sine'. square: offset ± amp; triangle: offset ± amp; pulse: offset … offset + amp */
  shape?: 'sine' | 'square' | 'triangle' | 'pulse';
  /** fraction of the period at the high level (square and pulse), 0…1 */
  duty?: number;
}

export type Element =
  | { kind: 'R'; name: string; cid: Id; a: number; b: number; r: number; role?: 'coil' | 'load' | 'rs' }
  | { kind: 'C'; name: string; cid: Id; a: number; b: number; c: number }
  | { kind: 'L'; name: string; cid: Id; a: number; b: number; l: number; br: number }
  | { kind: 'V'; name: string; cid: Id; a: number; b: number; dc: number; wave?: Wave; br: number; acMag: number; acPhase: number; meter?: boolean; /** discrete-state driven source: value = state ? dc : vOff */ stateKey?: string; vOff?: number }
  | { kind: 'I'; name: string; cid: Id; a: number; b: number; dc: number }
  | { kind: 'D'; name: string; cid: Id; a: number; k: number; is: number; n: number; bv?: number; ibv?: number; rs: number; extAnode: number }
  | { kind: 'Q'; name: string; cid: Id; c: number; b: number; e: number; pol: 1 | -1; is: number; bf: number; br: number }
  | { kind: 'M'; name: string; cid: Id; d: number; g: number; s: number; pol: 1 | -1; vth: number; k: number; lambda: number }
  | { kind: 'OA'; name: string; cid: Id; p: number; n: number; out: number; gain: number; vpos: number; vneg: number; br: number }
  | { kind: 'XF'; name: string; cid: Id; p1: number; p2: number; s1: number; s2: number; ratio: number; br: number }
  | { kind: 'SW'; name: string; cid: Id; a: number; b: number; ron: number; roff: number; stateKey: string; invert: boolean };

/** DC motor sub-circuit: terminals, the armature-inductor element index, and the speed node (volts = rad/s). */
export interface MotorInfo {
  cid: Id;
  name: string;
  a: number;
  b: number;
  inductor: number;
  speedNode: number;
  k: number;
}

/** LDR power-law resistance R = R10·(E/10 lx)^−γ, limited to the dark resistance. */
export function ldrResistance(lux: number, r10: number, gamma: number, rDark: number): number {
  return Math.min(rDark, r10 * Math.pow(Math.max(lux, 1e-3) / 10, -gamma));
}
/** NTC B-parameter model R = R25·exp(B·(1/T − 1/298.15 K)), T in °C. */
export function ntcResistance(tempC: number, r25: number, beta: number): number {
  return r25 * Math.exp(beta * (1 / (tempC + 273.15) - 1 / 298.15));
}

export interface CoilInfo {
  cid: Id;
  stateKey: string;
  a: number;
  b: number;
  rated: number;
  pickup: number;
  dropout: number;
}

/** Digital gate evaluated from input node voltages (zero-delay, combinational). */
export interface GateInfo {
  cid: Id;
  ref: string;
  fn: 'and' | 'or' | 'nand' | 'nor' | 'xor' | 'not';
  inputs: number[];
  stateKey: string;
  vih: number;
  vil: number;
}

/**
 * Logic-family input thresholds. CMOS families scale with the supply (VIH = 0.7·Vcc, VIL = 0.3·Vcc,
 * the JEDEC CMOS levels used in 74HC / CD4000B datasheets); 74LS uses fixed TTL levels
 * (VIH 2.0 V, VIL 0.8 V) and typical output levels VOH 3.4 V / VOL 0.35 V (assumptions).
 */
export function logicLevels(family: string, vcc: number): { vih: number; vil: number; voh: number; vol: number } {
  if (family === '74LS') return { vih: 2.0, vil: 0.8, voh: Math.min(3.4, vcc), vol: 0.35 };
  return { vih: 0.7 * vcc, vil: 0.3 * vcc, voh: vcc, vol: 0 };
}

export interface CircuitModel {
  netlist: Netlist;
  /** net name -> node index (ground excluded, -1). */
  nodeOf: Map<string, number>;
  nodeNames: string[];
  /** Total node count including internal nodes. */
  numNodes: number;
  numBranches: number;
  elements: Element[];
  coils: CoilInfo[];
  /** Initial discrete states (switch positions, coil energisation). */
  initialStates: Map<string, boolean>;
  unsupported: { cid: Id; ref: string; reason: string }[];
  hasGround: boolean;
  plcInputs: { cid: Id; node: number; threshold: number; address: string }[];
  plcOutputs: { cid: Id; address: string; stateKey: string }[];
  gates: GateInfo[];
  motors: MotorInfo[];
  /** Compiled PLC program (null when none is entered). */
  plc: PlcProgram | null;
  plcError: string | null;
}

const num = (v: PropertyValue | undefined, d: number): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const x = parseFloat(v);
    return Number.isFinite(x) ? x : d;
  }
  return d;
};

/** Instantaneous value of a source waveform at time t (s). */
export function waveAt(w: Wave, t: number): number {
  const shape = w.shape ?? 'sine';
  if (shape === 'sine') return w.offset + w.amp * Math.sin(2 * Math.PI * w.freq * t + (w.phaseDeg * Math.PI) / 180);
  if (!(w.freq > 0)) return w.offset;
  const ph = (((t * w.freq + w.phaseDeg / 360) % 1) + 1) % 1; // position in the period, 0…1
  const duty = w.duty ?? 0.5;
  if (shape === 'square') return w.offset + (ph < duty ? w.amp : -w.amp);
  if (shape === 'pulse') return w.offset + (ph < duty ? w.amp : 0);
  // triangle: −A at the start of the period, +A at mid-period
  return w.offset + w.amp * (ph < 0.5 ? -1 + 4 * ph : 3 - 4 * ph);
}

export function ledSaturationCurrent(vf: number, n = 2, iRef = 0.02): number {
  return iRef / (Math.exp(vf / (n * VT_300K)) - 1);
}

/** Property key holding a hidden injected fault: 'open' | 'short' | 'drift'. Not shown in the properties panel. */
export const FAULT_KEY = '__fault';
export const FAULT_OPEN_OHMS = 1e9;
export const FAULT_SHORT_OHMS = 1e-3;
/** A drifted resistor reads 10× its nominal value (a typical burnt-film failure). */
export const FAULT_DRIFT_FACTOR = 10;

export function buildCircuit(project: Project): CircuitModel {
  const netlist = buildNetlist(project);
  const nodeOf = new Map<string, number>();
  const nodeNames: string[] = [];
  let hasGround = false;
  for (const net of netlist.nets) {
    if (net.isGround) {
      hasGround = true;
      nodeOf.set(net.name, -1);
      continue;
    }
    nodeOf.set(net.name, nodeNames.length);
    nodeNames.push(net.name);
  }
  let numNodes = nodeNames.length;
  let numBranches = 0;
  const elements: Element[] = [];
  const coils: CoilInfo[] = [];
  const unsupported: CircuitModel['unsupported'] = [];
  const initialStates = new Map<string, boolean>();
  const plcInputs: CircuitModel['plcInputs'] = [];
  const plcOutputs: CircuitModel['plcOutputs'] = [];
  const gates: GateInfo[] = [];
  const motors: MotorInfo[] = [];

  const node = (c: ComponentInstance, pinId: string): number => {
    const net = netlist.pinNet.get(pinKey(c.id, pinId));
    if (net === undefined) return -1;
    return nodeOf.get(net) ?? -1;
  };
  const branch = () => numBranches++;

  const comps = Object.values(project.components).sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  for (const c of comps) {
    let def;
    try {
      def = getDef(c.type);
    } catch {
      continue;
    }
    const pr = c.properties;
    const name = c.ref;
    // Hidden fault (fault-finding challenges): the part keeps its nominal label, but the simulation
    // sees an open circuit, a short, or a drifted resistance. Two-terminal parts only.
    const fault = pr[FAULT_KEY];
    if ((fault === 'open' || fault === 'short') && def.pins.length === 2) {
      elements.push({ kind: 'R', name, cid: c.id, a: node(c, def.pins[0].id), b: node(c, def.pins[1].id), r: fault === 'open' ? FAULT_OPEN_OHMS : FAULT_SHORT_OHMS });
      continue;
    }
    if (fault === 'drift' && c.type === 'resistor') {
      elements.push({ kind: 'R', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), r: Math.max(num(pr.resistance, 1000), 1e-9) * FAULT_DRIFT_FACTOR });
      continue;
    }
    switch (c.type) {
      case 'resistor':
        elements.push({ kind: 'R', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), r: Math.max(num(pr.resistance, 1000), 1e-9) });
        break;
      case 'potentiometer': {
        const rt = Math.max(num(pr.resistance, 10000), 1e-3);
        const x = Math.min(1, Math.max(0, num(pr.position, 0.5)));
        // a wiper at the very end still has a small contact resistance (avoids a singular zero)
        elements.push({ kind: 'R', name: `${name}.1W`, cid: c.id, a: node(c, '1'), b: node(c, 'W'), r: Math.max(rt * x, 1e-3), role: 'rs' });
        elements.push({ kind: 'R', name: `${name}.W2`, cid: c.id, a: node(c, 'W'), b: node(c, '2'), r: Math.max(rt * (1 - x), 1e-3), role: 'rs' });
        break;
      }
      case 'ldr':
        elements.push({ kind: 'R', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), r: ldrResistance(num(pr.illuminance, 100), num(pr.r10, 20000), num(pr.gamma, 0.7), num(pr.rDark, 1e6)) });
        break;
      case 'ntc':
        elements.push({ kind: 'R', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), r: ntcResistance(num(pr.temperature, 25), num(pr.r25, 10000), num(pr.beta, 3950)) });
        break;
      case 'dc_motor': {
        // Mobility analogue: speed ω is the voltage of an internal node, torque is current into it.
        // Ra → La → ideal transformer (n = k: back-EMF = k·ω, torque = k·i); J ↔ capacitor,
        // friction b ↔ conductance, load torque ↔ current drawn from the speed node.
        const k = Math.max(num(pr.k, 0.02), 1e-6);
        const n1 = numNodes++;
        nodeNames.push(`${name}#ra`);
        const n2 = numNodes++;
        nodeNames.push(`${name}#la`);
        const w = numNodes++;
        nodeNames.push(`${name}#speed`);
        const a = node(c, '+');
        const b = node(c, '-');
        elements.push({ kind: 'R', name: `${name}.Ra`, cid: c.id, a, b: n1, r: Math.max(num(pr.ra, 2), 1e-6), role: 'rs' });
        const li = elements.length;
        elements.push({ kind: 'L', name, cid: c.id, a: n1, b: n2, l: Math.max(num(pr.la, 1e-3), 1e-9), br: branch() });
        elements.push({ kind: 'XF', name: `${name}.emf`, cid: c.id, p1: n2, p2: b, s1: w, s2: -1, ratio: k, br: branch() });
        elements.push({ kind: 'C', name: `${name}.J`, cid: c.id, a: w, b: -1, c: Math.max(num(pr.j, 1e-5), 1e-12) });
        elements.push({ kind: 'R', name: `${name}.b`, cid: c.id, a: w, b: -1, r: 1 / Math.max(num(pr.b, 1e-5), 1e-12), role: 'rs' });
        const tl = num(pr.loadTorque, 0);
        if (tl !== 0) elements.push({ kind: 'I', name: `${name}.TL`, cid: c.id, a: -1, b: w, dc: tl });
        motors.push({ cid: c.id, name, a, b, inductor: li, speedNode: w, k });
        break;
      }
      case 'lamp':
        elements.push({ kind: 'R', name, cid: c.id, a: node(c, 'X1'), b: node(c, 'X2'), r: Math.max(num(pr.resistance, 240), 1e-9), role: 'load' });
        break;
      case 'motor':
        if (project.type !== 'installation') elements.push({ kind: 'R', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), r: Math.max(num(pr.resistance, 50), 1e-9), role: 'load' });
        break;
      case 'capacitor':
        elements.push({ kind: 'C', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), c: num(pr.capacitance, 1e-7) });
        break;
      case 'capacitor_polarized':
        elements.push({ kind: 'C', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), c: num(pr.capacitance, 1e-4) });
        break;
      case 'inductor':
        elements.push({ kind: 'L', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), l: num(pr.inductance, 1e-3), br: branch() });
        break;
      case 'vdc':
        elements.push({ kind: 'V', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), dc: num(pr.voltage, 0), br: branch(), acMag: 0, acPhase: 0 });
        break;
      case 'fgen': {
        const shape = (['sine', 'square', 'triangle', 'pulse'] as const).find((x) => x === pr.waveform) ?? 'sine';
        const wave: Wave = { amp: num(pr.amplitude, 1), freq: num(pr.frequency, 1000), offset: num(pr.offset, 0), phaseDeg: 0, shape, duty: Math.min(0.99, Math.max(0.01, num(pr.duty, 50) / 100)) };
        elements.push({ kind: 'V', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), dc: waveAt(wave, 0), wave, br: branch(), acMag: wave.amp, acPhase: 0 });
        break;
      }
      case 'vac': {
        const wave: Wave = { amp: num(pr.amplitude, 1), freq: num(pr.frequency, 50), offset: num(pr.offset, 0), phaseDeg: num(pr.phase, 0) };
        elements.push({ kind: 'V', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), dc: wave.offset + wave.amp * Math.sin((wave.phaseDeg * Math.PI) / 180), wave, br: branch(), acMag: wave.amp, acPhase: wave.phaseDeg });
        break;
      }
      case 'idc':
        elements.push({ kind: 'I', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), dc: num(pr.current, 0) });
        break;
      case 'ammeter':
        elements.push({ kind: 'V', name, cid: c.id, a: node(c, '+'), b: node(c, '-'), dc: 0, br: branch(), acMag: 0, acPhase: 0, meter: true });
        break;
      case 'diode':
      case 'led':
      case 'zener': {
        let is: number;
        let n: number;
        let rs = 0;
        let bv: number | undefined;
        let ibv: number | undefined;
        if (c.type === 'led') {
          n = 2;
          is = ledSaturationCurrent(num(pr.vf, 2), n);
        } else if (c.type === 'zener') {
          is = num(pr.is, 1e-14);
          n = num(pr.n, 1);
          bv = num(pr.vz, 5.1);
          ibv = num(pr.izt, 0.005);
        } else {
          const preset = DIODE_PRESETS[String(pr.model)];
          is = preset && pr.model !== 'custom' ? preset.is : num(pr.is, 1e-14);
          n = preset && pr.model !== 'custom' ? preset.n : num(pr.n, 1);
          rs = preset && pr.model !== 'custom' ? preset.rs : num(pr.rs, 0);
        }
        const anode = node(c, 'A');
        const cathode = node(c, 'K');
        let junctionAnode = anode;
        if (rs > 0) {
          junctionAnode = numNodes++;
          nodeNames.push(`${name}#int`);
          elements.push({ kind: 'R', name: `${name}.Rs`, cid: c.id, a: anode, b: junctionAnode, r: rs, role: 'rs' });
        }
        elements.push({ kind: 'D', name, cid: c.id, a: junctionAnode, k: cathode, is, n, bv, ibv, rs, extAnode: anode });
        break;
      }
      case 'npn':
      case 'pnp':
        elements.push({ kind: 'Q', name, cid: c.id, c: node(c, 'C'), b: node(c, 'B'), e: node(c, 'E'), pol: c.type === 'npn' ? 1 : -1, is: num(pr.is, 1e-14), bf: Math.max(num(pr.bf, 100), 1e-3), br: Math.max(num(pr.br, 1), 1e-3) });
        break;
      case 'nmos':
      case 'pmos':
        elements.push({ kind: 'M', name, cid: c.id, d: node(c, 'D'), g: node(c, 'G'), s: node(c, 'S'), pol: c.type === 'nmos' ? 1 : -1, vth: Math.abs(num(pr.vth, 2)), k: num(pr.k, 0.1), lambda: num(pr.lambda, 0) });
        break;
      case 'opamp':
        elements.push({ kind: 'OA', name, cid: c.id, p: node(c, '+'), n: node(c, '-'), out: node(c, 'OUT'), gain: num(pr.gain, 1e5), vpos: num(pr.vsatPos, 15), vneg: num(pr.vsatNeg, -15), br: branch() });
        break;
      case 'transformer':
        elements.push({ kind: 'XF', name, cid: c.id, p1: node(c, 'P1'), p2: node(c, 'P2'), s1: node(c, 'S1'), s2: node(c, 'S2'), ratio: Math.max(num(pr.ratio, 1), 1e-6), br: branch() });
        break;
      case 'switch':
      case 'pushbutton': {
        const key = `sw:${c.id}`;
        initialStates.set(key, c.type === 'switch' ? !!pr.closed : !!pr.pressed);
        elements.push({ kind: 'SW', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), ron: num(pr.rOn, 0.01), roff: 1e9, stateKey: key, invert: false });
        break;
      }
      case 'mcb': {
        const key = `sw:${c.id}`;
        initialStates.set(key, !!pr.closed);
        elements.push({ kind: 'SW', name, cid: c.id, a: node(c, '1'), b: node(c, '2'), ron: 0.01, roff: 1e9, stateKey: key, invert: false });
        break;
      }
      case 'pb_no':
      case 'pb_nc':
      case 'estop':
      case 'limit_switch':
      case 'overload_nc': {
        const key = `sw:${c.id}`;
        initialStates.set(key, !!pr.pressed);
        const [p1, p2] = def.pins.map((pp) => pp.id);
        elements.push({ kind: 'SW', name, cid: c.id, a: node(c, p1), b: node(c, p2), ron: 0.01, roff: 1e9, stateKey: key, invert: c.type === 'pb_nc' || c.type === 'estop' || c.type === 'overload_nc' });
        break;
      }
      case 'relay': {
        const key = `coil:${c.id}`;
        initialStates.set(key, false);
        const rated = num(pr.coilVoltage, 12);
        elements.push({ kind: 'R', name: `${name}.coil`, cid: c.id, a: node(c, 'A1'), b: node(c, 'A2'), r: Math.max(num(pr.coilResistance, 400), 1e-3), role: 'coil' });
        coils.push({ cid: c.id, stateKey: key, a: node(c, 'A1'), b: node(c, 'A2'), rated, pickup: (num(pr.pickupPercent, 75) / 100) * rated, dropout: (num(pr.dropoutPercent, 30) / 100) * rated });
        elements.push({ kind: 'SW', name: `${name}.NO`, cid: c.id, a: node(c, 'COM'), b: node(c, 'NO'), ron: 0.01, roff: 1e9, stateKey: key, invert: false });
        elements.push({ kind: 'SW', name: `${name}.NC`, cid: c.id, a: node(c, 'COM'), b: node(c, 'NC'), ron: 0.01, roff: 1e9, stateKey: key, invert: true });
        break;
      }
      case 'coil': {
        const key = `tag:${String(pr.tag).trim()}`;
        initialStates.set(key, false);
        const rated = num(pr.coilVoltage, 24);
        elements.push({ kind: 'R', name: `${name}.coil`, cid: c.id, a: node(c, 'A1'), b: node(c, 'A2'), r: Math.max(num(pr.coilResistance, 200), 1e-3), role: 'coil' });
        coils.push({ cid: c.id, stateKey: key, a: node(c, 'A1'), b: node(c, 'A2'), rated, pickup: (num(pr.pickupPercent, 80) / 100) * rated, dropout: (num(pr.dropoutPercent, 30) / 100) * rated });
        break;
      }
      case 'contact_no':
      case 'contact_nc': {
        const key = `tag:${String(pr.tag).trim()}`;
        if (!initialStates.has(key)) initialStates.set(key, false);
        const [p1, p2] = def.pins.map((pp) => pp.id);
        elements.push({ kind: 'SW', name, cid: c.id, a: node(c, p1), b: node(c, p2), ron: 0.01, roff: 1e9, stateKey: key, invert: c.type === 'contact_nc' });
        break;
      }
      case 'plc_input':
        plcInputs.push({ cid: c.id, node: node(c, '1'), threshold: num(pr.threshold, 15), address: normaliseAddress(String(pr.address ?? c.ref)) });
        break;
      case 'plc_output': {
        // sourcing output: internal supply node switched onto the terminal
        const address = normaliseAddress(String(pr.address ?? c.ref));
        const key = `plc:${address}`;
        initialStates.set(key, !!pr.state);
        const int = numNodes++;
        nodeNames.push(`${name}#out`);
        elements.push({ kind: 'V', name: `${name}.supply`, cid: c.id, a: int, b: -1, dc: num(pr.voltage, 24), br: branch(), acMag: 0, acPhase: 0 });
        elements.push({ kind: 'SW', name: `${name}.out`, cid: c.id, a: int, b: node(c, '1'), ron: 0.1, roff: 1e9, stateKey: key, invert: false });
        plcOutputs.push({ cid: c.id, address, stateKey: key });
        break;
      }
      case 'gate_and':
      case 'gate_or':
      case 'gate_nand':
      case 'gate_nor':
      case 'gate_xor':
      case 'gate_not': {
        const vcc = num(pr.vcc, 5);
        const lv = logicLevels(String(pr.family), vcc);
        const key = `gate:${c.id}`;
        initialStates.set(key, false);
        const int = numNodes++;
        nodeNames.push(`${name}#drv`);
        elements.push({ kind: 'V', name: `${name}.drv`, cid: c.id, a: int, b: -1, dc: lv.voh, vOff: lv.vol, stateKey: key, br: branch(), acMag: 0, acPhase: 0 });
        elements.push({ kind: 'R', name: `${name}.rout`, cid: c.id, a: int, b: node(c, 'Y'), r: Math.max(num(pr.outputResistance, 50), 1e-3), role: 'rs' });
        const ins = c.type === 'gate_not' ? [node(c, 'A')] : [node(c, 'A'), node(c, 'B')];
        gates.push({ cid: c.id, ref: c.ref, fn: c.type.slice(5) as GateInfo['fn'], inputs: ins, stateKey: key, vih: lv.vih, vil: lv.vil });
        break;
      }
      case 'ground':
      case 'label':
      case 'terminal':
      case 'connector2':
      case 'probe':
        break;
      default:
        if (def.simulation === 'none' && def.modes.some((m) => m === 'electronic' || m === 'control')) {
          unsupported.push({ cid: c.id, ref: c.ref, reason: `${def.name}: behaviour is not simulated` });
        }
    }
  }
  // contacts whose tag has no coil
  for (const e of elements) {
    if (e.kind === 'SW' && e.stateKey.startsWith('tag:') && !coils.some((k) => k.stateKey === e.stateKey)) {
      unsupported.push({ cid: e.cid, ref: e.name, reason: `contact operated by "${e.stateKey.slice(4)}" but no coil with that tag exists (contact held in its normal position)` });
    }
  }
  // PLC program (project-level, Structured Text subset)
  let plc: PlcProgram | null = null;
  let plcError: string | null = null;
  const src = project.settings.plcProgram ?? '';
  if (src.trim() && (plcInputs.length || plcOutputs.length)) {
    try {
      plc = compilePlc(src);
      for (const o of plcOutputs) if (plc.written.has(o.address)) initialStates.set(o.stateKey, false);
    } catch (e) {
      plcError = (e as Error).message;
    }
  }
  return { netlist, nodeOf, nodeNames, numNodes, numBranches, elements, coils, initialStates, unsupported, hasGround, plcInputs, plcOutputs, gates, motors, plc, plcError };
}
