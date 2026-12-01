/**
 * Practical challenges, checked automatically by simulation.
 *
 * - Design challenges start from a worked example and give a target ("make VOUT = 3.3 V"). The
 *   student edits part values; "Check" simulates the circuit as it now stands and compares the
 *   simulated result with the target and its tolerance. Constraints (source unchanged, current
 *   limit) stop trivial answers such as changing the supply.
 * - Fault-finding challenges load an example with one hidden fault (open, short or drifted part,
 *   injected through FAULT_KEY so the label still shows the nominal value). The student measures
 *   with the multimeter or oscilloscope and names the faulty part and the kind of fault.
 */
import { EXAMPLES } from './examples';
import { FAULT_KEY } from '../simulation/circuit';
import { runOperatingPoint, runTransient, type SimResult, type OpResult, type TranResultView } from '../simulation/simulate';
import { formatSI } from '../calculations/units';
import type { Project } from '../project-model/types';

export type FaultType = 'open' | 'short' | 'drift';
export const FAULT_LABEL: Record<FaultType, string> = { open: 'Open circuit', short: 'Short circuit', drift: 'Value drifted high' };

export interface CheckResult {
  pass: boolean;
  /** one line per requirement, each stating the simulated value and the target */
  lines: { ok: boolean; text: string }[];
}

interface Base {
  id: string;
  title: string;
  topic: string;
  exampleId: string;
  brief: string;
  hint: string;
}
export interface DesignChallenge extends Base {
  kind: 'design';
  check: (p: Project, r: SimResult) => CheckResult;
}
export interface FaultChallenge extends Base {
  kind: 'fault';
  fault: { ref: string; type: FaultType };
  /** what was wrong and why the measurements show it (shown after answering) */
  explanation: string;
}
export type Challenge = DesignChallenge | FaultChallenge;

const comp = (p: Project, ref: string) => Object.values(p.components).find((c) => c.ref === ref);
const num = (p: Project, ref: string, key: string) => {
  const v = comp(p, ref)?.properties[key];
  return typeof v === 'number' ? v : NaN;
};
const op = (r: SimResult) => (r.ok && r.kind === 'op' ? (r as OpResult) : null);
const tran = (r: SimResult) => (r.ok && r.kind === 'tran' ? (r as TranResultView) : null);
const opQ = (r: SimResult, p: Project, ref: string, q: 'voltage' | 'current') => {
  const c = comp(p, ref);
  const v = c ? op(r)?.components[c.id]?.[q] : undefined;
  return v === undefined ? NaN : Math.abs(v);
};
const within = (value: number, target: number, pct: number) => Number.isFinite(value) && Math.abs(value - target) <= (Math.abs(target) * pct) / 100;
const req = (ok: boolean, text: string) => ({ ok, text });
const result = (lines: { ok: boolean; text: string }[]): CheckResult => ({ pass: lines.every((l) => l.ok), lines });
const f = (v: number, u: string) => (Number.isFinite(v) ? formatSI(v, u, 4) : 'not available');
const sourceKept = (p: Project, ref: string, key: string, value: number) => {
  const v = num(p, ref, key);
  return req(v === value, `${ref} still ${formatSI(value, key === 'amplitude' ? 'V' : 'V')} (now ${f(v, 'V')})`);
};

export const CHALLENGES: Challenge[] = [
  {
    kind: 'design',
    id: 'divider-3v3',
    title: 'Divider for a 3.3 V logic input',
    topic: 'DC fundamentals',
    exampleId: 'divider',
    brief: 'Change R1 and/or R2 so that VOUT is 3.3 V (±2 %) from the 10 V supply, while the supply delivers no more than 1 mA.',
    hint: 'VOUT = Vin·R2/(R1+R2), so R2/(R1+R2) must be 0.33. The current limit means R1 + R2 ≥ 10 kΩ.',
    check: (p, r) => {
      const vout = opQ(r, p, 'P1', 'voltage');
      const i = opQ(r, p, 'V1', 'current');
      return result([
        sourceKept(p, 'V1', 'voltage', 10),
        req(within(vout, 3.3, 2), `VOUT = ${f(vout, 'V')} (target 3.3 V ± 2 %)`),
        req(Number.isFinite(i) && i <= 1e-3 * 1.0001, `Supply current = ${f(i, 'A')} (limit 1 mA)`),
      ]);
    },
  },
  {
    kind: 'design',
    id: 'led-10ma',
    title: 'Set the LED current to 10 mA',
    topic: 'Semiconductors',
    exampleId: 'led',
    brief: 'Choose the series resistor R1 so the LED carries 10 mA (±10 %) from the 9 V supply.',
    hint: 'R ≈ (Vs − Vf)/I. The simulated LED forward voltage changes a little with current, so check and adjust.',
    check: (p, r) => {
      const i = opQ(r, p, 'D1', 'current');
      return result([sourceKept(p, 'V1', 'voltage', 9), req(within(i, 10e-3, 10), `LED current = ${f(i, 'A')} (target 10 mA ± 10 %)`)]);
    },
  },
  {
    kind: 'design',
    id: 'rc-22ms',
    title: 'Time constant of 22 ms',
    topic: 'Transients',
    exampleId: 'rc',
    brief: 'Change R1 and/or C1 so the capacitor reaches 63.2 % of the 5 V supply after 22 ms (±5 %).',
    hint: 'vC reaches 1 − e⁻¹ = 63.2 % of the step at t = τ = R·C.',
    check: (p, r) => {
      const t = tran(r);
      const tr = t?.traces.find((x) => x.name === 'V(VC)');
      let tau = NaN;
      if (t && tr) {
        const level = 5 * (1 - Math.exp(-1));
        for (let k = 1; k < t.time.length; k++)
          if (tr.values[k - 1] < level && tr.values[k] >= level) {
            tau = t.time[k - 1] + ((level - tr.values[k - 1]) / (tr.values[k] - tr.values[k - 1])) * (t.time[k] - t.time[k - 1]);
            break;
          }
      }
      return result([sourceKept(p, 'V1', 'voltage', 5), req(within(tau, 0.022, 5), `Time to 63.2 % = ${f(tau, 's')} (target 22 ms ± 5 %)`)]);
    },
  },
  {
    kind: 'design',
    id: 'gain-minus-4.7',
    title: 'Inverting amplifier with a gain of −4.7',
    topic: 'Operational amplifiers',
    exampleId: 'inverting-amp',
    brief: 'Change Rin (R1) and/or Rf (R2) so the voltage gain is −4.7 (±2 %).',
    hint: 'Av = −Rf/Rin.',
    check: (p, r) => {
      const t = tran(r);
      const vi = t?.traces.find((x) => x.name === 'V(VIN)');
      const vo = t?.traces.find((x) => x.name === 'V(VOUT)');
      let g = NaN;
      if (vi && vo) {
        let k = 0;
        for (let j = 1; j < vi.values.length; j++) if (Math.abs(vi.values[j]) > Math.abs(vi.values[k])) k = j;
        g = vo.values[k] / vi.values[k];
      }
      return result([sourceKept(p, 'V1', 'amplitude', 0.5), req(within(g, -4.7, 2), `Gain = ${Number.isFinite(g) ? g.toFixed(3) : 'not available'} (target −4.7 ± 2 %)`)]);
    },
  },
  {
    kind: 'fault',
    id: 'fault-series',
    title: 'Series circuit: no current',
    topic: 'Fault finding',
    exampleId: 'series',
    brief: 'The series circuit should carry 2 mA, but the customer reports nothing works. Measure and find the faulty part.',
    hint: 'In a broken series loop, the full supply voltage appears across the break. Measure the voltage across each resistor.',
    fault: { ref: 'R2', type: 'open' },
    explanation: 'R2 is open. No current flows, so R1 and R3 drop nothing, and the whole 12 V appears across R2 (V(A) = 12 V).',
  },
  {
    kind: 'fault',
    id: 'fault-divider',
    title: 'Divider output stuck at 0 V',
    topic: 'Fault finding',
    exampleId: 'divider',
    brief: 'VOUT should be about 3.2 V but reads 0 V. Find the faulty part.',
    hint: 'Measure across each resistor and the current from the supply. Which part has current through it but no voltage across it?',
    fault: { ref: 'R2', type: 'short' },
    explanation: 'R2 is shorted: VOUT is tied to ground, R1 takes the whole 10 V, and the supply current rises to 10 V / 10 kΩ = 1 mA.',
  },
  {
    kind: 'fault',
    id: 'fault-parallel',
    title: 'Parallel circuit draws too little current',
    topic: 'Fault finding',
    exampleId: 'parallel',
    brief: 'The ammeter should read 18 mA, but the reading is lower. Find the faulty part.',
    hint: 'Both branches see the same 12 V. Compare each branch current with V/R for its nominal value.',
    fault: { ref: 'R1', type: 'drift' },
    explanation: 'R1 has drifted to 10× its nominal value (10 kΩ instead of 1 kΩ): its branch carries 1.2 mA instead of 12 mA.',
  },
  {
    kind: 'fault',
    id: 'fault-led',
    title: 'LED stays dark',
    topic: 'Fault finding',
    exampleId: 'led',
    brief: 'The LED does not light. The supply measures 9 V. Find the faulty part.',
    hint: 'Measure the voltage across R1 and across the LED. With no current, a resistor drops 0 V.',
    fault: { ref: 'D1', type: 'open' },
    explanation: 'The LED is open: no current flows, R1 drops 0 V, and the full 9 V appears across the LED.',
  },
];

export const challengeById = (id: string) => CHALLENGES.find((c) => c.id === id);
export const exampleOf = (c: Challenge) => EXAMPLES.find((e) => e.id === c.exampleId)!;

/** The starting project: the worked example, with the hidden fault injected for fault-finding challenges. */
export function startProject(c: Challenge): Project {
  const p = exampleOf(c).build();
  p.meta = { ...p.meta, name: c.title };
  if (c.kind === 'fault') {
    const part = comp(p, c.fault.ref);
    if (!part) throw new Error(`Challenge ${c.id}: part ${c.fault.ref} not found in example ${c.exampleId}.`);
    part.properties = { ...part.properties, [FAULT_KEY]: c.fault.type };
  }
  return p;
}

/** Simulate with the example's recommended analysis. */
export function simulateFor(c: Challenge, p: Project): SimResult {
  const a = exampleOf(c).analysis;
  if (a.kind === 'tran') return runTransient(p, a.tstop, a.steps, undefined, a.uic);
  return runOperatingPoint(p);
}

export function checkDesign(c: DesignChallenge, p: Project): CheckResult {
  const r = simulateFor(c, p);
  if (!r.ok) return { pass: false, lines: [{ ok: false, text: `Simulation failed: ${r.error}` }] };
  return c.check(p, r);
}

export function checkFault(c: FaultChallenge, ref: string, type: FaultType): CheckResult {
  const partOk = ref === c.fault.ref;
  const typeOk = type === c.fault.type;
  return result([req(partOk, partOk ? `${ref} is the faulty part.` : `${ref} is working; the fault is elsewhere.`), req(typeOk, typeOk ? `${FAULT_LABEL[type]} is the right diagnosis.` : `The fault is not "${FAULT_LABEL[type].toLowerCase()}".`)]);
}
