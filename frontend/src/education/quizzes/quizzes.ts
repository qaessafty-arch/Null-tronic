/**
 * Quizzes for every lesson. Questions are generated from a seed, so each attempt can use new values;
 * answers and the worked solution are computed with the same formulas as the lessons
 * (../lessons/physics), the simulator and the installation engine.
 */
import { formatSI } from '../../calculations/units';
import { adiabaticK } from '../../calculations/installation';
import * as ph from '../lessons/physics';

export interface NumericQuestion {
  kind: 'numeric';
  prompt: string;
  /** unit the learner answers in, e.g. "mA" */
  unit: string;
  /** correct value expressed in `unit` */
  answer: number;
  /** accepted relative error (default 2 %) */
  tolerance?: number;
  steps: string[];
}
export interface ChoiceQuestion {
  kind: 'choice';
  prompt: string;
  options: string[];
  correct: number;
  steps: string[];
}
export type Question = NumericQuestion | ChoiceQuestion;

/** Deterministic generator (mulberry32) so a quiz can be repeated or tested from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type R = () => number;
const pick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const f = (v: number, u: string, dig = 3) => formatSI(v, u, dig);
/** Round for display in the answer unit (3 significant figures). */
export const sig = (v: number, n = 3) => (v === 0 ? 0 : Number(v.toPrecision(n)));

/** Parse a learner's number: accepts "9.5", "9,5", " 9.5 mA" (unit text ignored), "1e-3". */
export function parseAnswer(text: string): number | null {
  const m = text.trim().replace(',', '.').match(/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i);
  return m ? Number(m[0]) : null;
}

export function isCorrect(q: Question, given: string | number): boolean {
  if (q.kind === 'choice') return given === q.correct;
  const v = typeof given === 'number' ? given : parseAnswer(given);
  if (v === null || !Number.isFinite(v)) return false;
  const tol = q.tolerance ?? 0.02;
  return Math.abs(v - q.answer) <= Math.max(tol * Math.abs(q.answer), 1e-9);
}

/** Shuffle choices, keeping track of the correct one. */
function choice(r: R, prompt: string, right: string, wrong: string[], steps: string[]): ChoiceQuestion {
  const opts = [right, ...wrong];
  for (let i = opts.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [opts[i], opts[j]] = [opts[j], opts[i]];
  }
  return { kind: 'choice', prompt, options: opts, correct: opts.indexOf(right), steps };
}

const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
const resistor = (r: R, decades: number[]) => pick(r, E12) * pick(r, decades);

// ───────────────────────────────────────────── generators per lesson
const GEN: Record<string, (r: R) => Question[]> = {
  'ohms-law': (r) => {
    const v = pick(r, [5, 6, 9, 12, 15, 24]);
    const R1 = resistor(r, [100, 1000]);
    const { i, p } = ph.ohm(v, R1);
    const ra = resistor(r, [100, 1000]);
    const rb = resistor(r, [100, 1000]);
    const rp = (ra * rb) / (ra + rb);
    const vd = pick(r, [5, 9, 12]);
    const r1 = resistor(r, [1000]);
    const r2 = resistor(r, [1000]);
    const vout = (vd * r2) / (r1 + r2);
    return [
      { kind: 'numeric', prompt: `A ${v} V source drives a ${f(R1, 'Ω')} resistor. What current flows?`, unit: 'mA', answer: sig(i * 1000), steps: ['Ohm\'s law: I = V / R.', `I = ${v} V / ${f(R1, 'Ω')} = ${f(i, 'A')}.`, `In milliamps: ${sig(i * 1000)} mA.`] },
      { kind: 'numeric', prompt: `In the same circuit (${v} V, ${f(R1, 'Ω')}), how much power does the resistor dissipate?`, unit: 'mW', answer: sig(p * 1000), steps: ['P = V·I, or P = V² / R when the current is not yet known.', `P = ${v}² / ${R1} = ${f(p, 'W')}.`, `In milliwatts: ${sig(p * 1000)} mW. Choose a resistor rated at least twice this.`] },
      { kind: 'numeric', prompt: `Two resistors of ${f(ra, 'Ω')} and ${f(rb, 'Ω')} are connected in parallel. What is the total resistance?`, unit: 'Ω', answer: sig(rp), steps: ['Parallel: 1/R = 1/R1 + 1/R2, or for two resistors R = R1·R2 / (R1 + R2).', `R = ${ra} × ${rb} / (${ra} + ${rb}) = ${sig(rp)} Ω.`, 'Check: the result is smaller than the smaller resistor, as it must be.'] },
      { kind: 'numeric', prompt: `A voltage divider has R1 = ${f(r1, 'Ω')} (top) and R2 = ${f(r2, 'Ω')} (bottom) across ${vd} V. What is the output voltage across R2 (no load)?`, unit: 'V', answer: sig(vout), steps: ['The same current flows through both resistors, so the voltage divides in proportion to resistance.', 'Vout = Vin · R2 / (R1 + R2).', `Vout = ${vd} × ${r2} / (${r1} + ${r2}) = ${sig(vout)} V.`] },
      choice(r, 'The voltage stays the same and the resistance is doubled. What happens to the current?', 'It halves', ['It doubles', 'It stays the same', 'It falls to a quarter'], ['I = V / R: with V fixed, I is inversely proportional to R.', 'Doubling R therefore halves I. (The power V²/R also halves.)']),
    ];
  },
  kirchhoff: (r) => {
    const v = pick(r, [9, 12, 15, 24]);
    const r1 = resistor(r, [1000]);
    const r2 = resistor(r, [1000]);
    const r3 = resistor(r, [1000]);
    const k = ph.kirchhoff(v, r1, r2, r3);
    const rp = (r2 * r3) / (r2 + r3);
    const ia = sig(pick(r, [2, 3, 5, 8]) * 1);
    const ib = sig(pick(r, [1, 4, 6]) * 1);
    return [
      { kind: 'numeric', prompt: `V = ${v} V feeds R1 = ${f(r1, 'Ω')} in series with R2 = ${f(r2, 'Ω')} ∥ R3 = ${f(r3, 'Ω')}. What is the source current I1?`, unit: 'mA', answer: sig(k.i1 * 1000), steps: [`R2 ∥ R3 = ${r2}·${r3} / (${r2} + ${r3}) = ${sig(rp)} Ω.`, `Total R = R1 + R2∥R3 = ${sig(r1 + rp)} Ω.`, `I1 = V / R = ${v} / ${sig(r1 + rp)} = ${sig(k.i1 * 1000)} mA.`] },
      { kind: 'numeric', prompt: `In the same circuit, what current flows through R2?`, unit: 'mA', answer: sig(k.i2 * 1000), steps: [`Node voltage = I1 · (R2∥R3) = ${f(k.vNode, 'V')} (KVL: ${v} V − I1·R1).`, `I2 = Vnode / R2 = ${f(k.vNode, 'V')} / ${f(r2, 'Ω')} = ${sig(k.i2 * 1000)} mA.`, `Check with KCL: I2 + I3 = ${sig(k.i2 * 1000)} + ${sig(k.i3 * 1000)} = ${sig(k.i1 * 1000)} mA = I1.`] },
      { kind: 'numeric', prompt: `Currents of ${ia} mA and ${ib} mA flow into a node; one other wire leaves it. What current flows out?`, unit: 'mA', answer: ia + ib, steps: ['KCL: the sum of currents entering a node equals the sum leaving it (charge is not stored in a node).', `I(out) = ${ia} + ${ib} = ${ia + ib} mA.`] },
      choice(r, "Kirchhoff's voltage law (KVL) states that around any closed loop…", 'the sum of voltage rises equals the sum of voltage drops', ['the current is the same in every branch', 'the voltage across every element is equal', 'the total resistance equals the sum of all resistances'], ['KVL follows from energy conservation: a charge going round a loop returns to the same potential.', 'So Σ rises = Σ drops (Σ V = 0 with signs).']),
    ];
  },
  'led-diode': (r) => {
    const vs = pick(r, [5, 9, 12]);
    const vf = pick(r, [1.8, 2.0, 2.1, 3.0]);
    const iT = pick(r, [0.01, 0.015, 0.02]);
    const rNeed = (vs - vf) / iT;
    const pr = (vs - vf) * iT;
    const rE = resistor(r, [100]);
    const op = ph.ledOperatingPoint(9, rE);
    return [
      { kind: 'numeric', prompt: `An LED with Vf = ${vf} V must run at ${iT * 1000} mA from ${vs} V. What series resistance is needed?`, unit: 'Ω', answer: sig(rNeed), steps: ['The resistor takes the rest of the supply: V(R) = Vs − Vf.', `V(R) = ${vs} − ${vf} = ${sig(vs - vf)} V.`, `R = V(R) / I = ${sig(vs - vf)} / ${iT} = ${sig(rNeed)} Ω (pick the next standard value up).`] },
      { kind: 'numeric', prompt: `In that circuit, how much power does the resistor dissipate?`, unit: 'mW', answer: sig(pr * 1000), steps: ['P = V(R) · I.', `P = ${sig(vs - vf)} V × ${iT * 1000} mA = ${sig(pr * 1000)} mW.`] },
      { kind: 'numeric', prompt: `Using the simulator's LED model (red, Vf = 1.9 V at 20 mA), what current flows from 9 V through ${f(rE, 'Ω')}? (±5 %)`, unit: 'mA', answer: sig(op.i * 1000), tolerance: 0.05, steps: ['Estimate first: I ≈ (Vs − 1.9 V) / R.', `≈ (9 − 1.9) / ${rE} = ${sig(((9 - 1.9) / rE) * 1000)} mA.`, `Exact: solve 9 = I·R + n·VT·ln(1 + I/Is) (n = 2): I = ${sig(op.i * 1000)} mA, Vd = ${sig(op.vd, 4)} V.`] },
      choice(r, 'Why must an LED be driven through a series resistor (or a current source)?', 'Its current rises exponentially with voltage, so a small voltage change would cause a huge current', ['To make it light in both directions', 'Because an LED has a very high resistance', 'To raise its forward voltage'], ['The diode I–V curve is exponential (Shockley): above Vf a few tenths of a volt can multiply the current many times.', 'The resistor sets the current by taking up the difference between supply and LED voltage.']),
    ];
  },
  'bjt-switch': (r) => {
    const vcc = 12;
    const rc = resistor(r, [100]);
    const beta = pick(r, [50, 100, 150, 200]);
    const icSat = (vcc - 0.2) / rc;
    const ibMin = icSat / beta;
    const vin = pick(r, [3.3, 5]);
    const rbMax = (vin - 0.7) / (ibMin * 2);
    const rb = resistor(r, [1000, 10000]);
    const s = ph.bjtSwitch(vin, rb, vcc, rc, beta);
    return [
      { kind: 'numeric', prompt: `A transistor switches a ${f(rc, 'Ω')} load from 12 V (VCE(sat) = 0.2 V). What collector current flows when it is fully on?`, unit: 'mA', answer: sig(icSat * 1000), steps: ['In saturation the load sets the current: IC = (Vcc − VCE(sat)) / Rc.', `IC = (12 − 0.2) / ${rc} = ${sig(icSat * 1000)} mA.`] },
      { kind: 'numeric', prompt: `With β = ${beta}, what is the minimum base current for saturation?`, unit: 'mA', answer: sig(ibMin * 1000), steps: ['At the edge of saturation IC = β·IB, so IB(min) = IC(sat) / β.', `IB = ${sig(icSat * 1000)} mA / ${beta} = ${sig(ibMin * 1000)} mA.`, 'In practice drive 2–5 × this to be sure of saturation.'] },
      { kind: 'numeric', prompt: `Drive the base from ${vin} V with twice the minimum base current (VBE = 0.7 V). What is the largest base resistor?`, unit: 'kΩ', answer: sig(rbMax / 1000), steps: [`IB = 2 × ${sig(ibMin * 1000)} mA = ${sig(2 * ibMin * 1000)} mA.`, 'Rb = (Vin − VBE) / IB.', `Rb = (${vin} − 0.7) / ${sig(2 * ibMin * 1000)} mA = ${sig(rbMax / 1000)} kΩ.`] },
      choice(r, `Vin = ${vin} V, Rb = ${f(rb, 'Ω')}, Rc = ${f(rc, 'Ω')}, β = ${beta}, Vcc = 12 V. Which region is the transistor in?`, s.region, (['cut-off', 'active', 'saturation'] as const).filter((x) => x !== s.region), [`IB = (${vin} − 0.7) / ${rb} = ${f(s.ib, 'A')}.`, `β·IB = ${f(beta * s.ib, 'A')}; IC(sat) = ${f(icSat, 'A')}.`, beta * s.ib >= icSat ? 'β·IB ≥ IC(sat), so the load limits the current: saturation.' : s.ib > 0 ? 'β·IB < IC(sat), so IC = β·IB: active region.' : 'No base current: cut-off.']),
    ];
  },
  'rc-charging': (r) => {
    const R1 = resistor(r, [1000, 10000]);
    const C = pick(r, [10, 22, 47, 100, 220]) * 1e-6;
    const v = pick(r, [5, 9, 12]);
    const tau = R1 * C;
    return [
      { kind: 'numeric', prompt: `R = ${f(R1, 'Ω')}, C = ${f(C, 'F')}. What is the time constant τ?`, unit: 'ms', answer: sig(tau * 1000), steps: ['τ = R · C.', `τ = ${R1} Ω × ${C} F = ${f(tau, 's')} = ${sig(tau * 1000)} ms.`] },
      { kind: 'numeric', prompt: `Charging from 0 V to ${v} V through that RC, what is the capacitor voltage after one time constant?`, unit: 'V', answer: sig(v * (1 - Math.exp(-1))), steps: ['vC(t) = V·(1 − e^(−t/τ)). At t = τ: 1 − e^(−1) = 0.632.', `vC = ${v} × 0.632 = ${sig(v * (1 - Math.exp(-1)))} V.`] },
      { kind: 'numeric', prompt: 'How long does it take to reach 95 % of the final voltage? (answer in ms)', unit: 'ms', answer: sig(-Math.log(0.05) * tau * 1000), steps: ['Solve 1 − e^(−t/τ) = 0.95 → e^(−t/τ) = 0.05 → t = −τ·ln(0.05) = 3.0 τ.', `t = 3.0 × ${sig(tau * 1000)} ms = ${sig(-Math.log(0.05) * tau * 1000)} ms.`] },
      choice(r, 'At the moment the switch closes, the uncharged capacitor behaves like…', 'a short circuit (current = V / R)', ['an open circuit (no current)', 'a battery of voltage V', 'a resistor equal to R'], ['A capacitor voltage cannot change instantly. At t = 0 it is still 0 V, so the full supply appears across R.', 'The current therefore starts at V / R and decays as the capacitor charges.']),
    ];
  },
  rectifier: (r) => {
    const vpk = pick(r, [9, 12, 15, 18]);
    const C = pick(r, [220, 470, 1000, 2200]) * 1e-6;
    const R1 = pick(r, [470, 1000, 2200]);
    const i = (vpk - 0.7) / R1;
    const ripple = i / (50 * C);
    return [
      { kind: 'numeric', prompt: `A half-wave rectifier with a silicon diode (0.7 V) is fed from ${vpk} V peak. What is the peak DC output?`, unit: 'V', answer: sig(vpk - 0.7), steps: ['The capacitor charges to the input peak minus the diode drop.', `Vout(peak) = ${vpk} − 0.7 = ${sig(vpk - 0.7)} V.`] },
      { kind: 'numeric', prompt: `Load ${f(R1, 'Ω')}, smoothing C = ${f(C, 'F')}, 50 Hz. Estimate the ripple ΔV ≈ I / (f·C).`, unit: 'mV', answer: sig(ripple * 1000), tolerance: 0.03, steps: [`Load current I ≈ Vout / R = ${sig(vpk - 0.7)} / ${R1} = ${f(i, 'A')}.`, 'Half-wave: the capacitor is recharged once per period, 1/f = 20 ms.', `ΔV ≈ I / (f·C) = ${f(i, 'A')} / (50 × ${C}) = ${sig(ripple * 1000)} mV.`] },
      choice(r, 'Which change reduces the ripple?', 'A larger smoothing capacitor', ['A smaller smoothing capacitor', 'A smaller load resistance (heavier load)', 'A lower supply frequency'], ['ΔV ≈ I / (f·C): ripple falls when C or f increases, or when the load current I falls.', 'A larger C stores more charge, so its voltage drops less between peaks.']),
    ];
  },
  'inverting-amp': (r) => {
    const rin = resistor(r, [1000, 10000]);
    const gainMag = pick(r, [2, 4.7, 5, 10, 22]);
    const rf = rin * gainMag;
    const vin = pick(r, [0.1, 0.2, 0.5, 1]);
    const vsat = 12;
    const vbig = sig(vsat / gainMag + pick(r, [0.5, 1, 2]), 2);
    return [
      { kind: 'numeric', prompt: `An inverting amplifier has Rin = ${f(rin, 'Ω')} and Rf = ${f(rf, 'Ω')}. What is its voltage gain (with sign)?`, unit: '', answer: sig(-gainMag), steps: ['Virtual ground: the − input sits at 0 V, so Iin = vin / Rin and the same current flows through Rf.', 'vout = −Iin · Rf → gain = −Rf / Rin.', `Gain = −${rf} / ${rin} = ${sig(-gainMag)}.`] },
      { kind: 'numeric', prompt: `With vin = +${vin} V, what is vout? (rails ±${vsat} V)`, unit: 'V', answer: sig(Math.max(-vsat, -gainMag * vin)), steps: [`vout = gain · vin = ${sig(-gainMag)} × ${vin} = ${sig(-gainMag * vin)} V.`, Math.abs(gainMag * vin) > vsat ? `That is beyond the −${vsat} V rail, so the output clips at −${vsat} V.` : `This is inside the ±${vsat} V rails, so no clipping.`] },
      { kind: 'numeric', prompt: `With vin = +${vbig} V and rails ±${vsat} V, what is vout?`, unit: 'V', answer: Math.max(-vsat, sig(-gainMag * vbig)), steps: [`Ideal: ${sig(-gainMag)} × ${vbig} = ${sig(-gainMag * vbig)} V.`, `The output cannot go below the negative rail, so it clips: vout = −${vsat} V.`] },
      choice(r, 'Why is the inverting input called a "virtual ground"?', 'Negative feedback holds it at the + input voltage (0 V) although it is not connected to ground', ['It is wired directly to ground', 'No current flows in Rin', 'The op-amp output is 0 V'], ['With very high open-loop gain, the op-amp output moves until the difference between its inputs is almost zero.', 'The + input is at 0 V, so the − input is also at 0 V, but current from Rin flows on through Rf, not to ground.']),
    ];
  },
  'seal-in': (r) => [
    choice(r, 'S1 (start) is pressed and released. Why does the contactor K1 stay on?', 'Its own auxiliary contact K1, in parallel with S1, keeps the coil supplied', ['S1 latches mechanically', 'The coil has a capacitor that keeps it energised', 'The overload relay holds it on'], ['When K1 pulls in, its normally-open auxiliary contact closes.', 'That contact bridges S1, so the coil current continues after S1 opens: the seal-in (self-holding) circuit.']),
    choice(r, 'Why is the stop button a normally-closed (NC) contact?', 'So that pressing it, or a broken wire, interrupts the coil circuit and stops the motor (fail-safe)', ['NC contacts carry more current', 'So the motor starts automatically', 'NC buttons are cheaper'], ['The coil only stays energised while the whole series path is intact.', 'A stop that opens the circuit also stops the motor if its wire breaks: failure leads to the safe state.']),
    choice(r, 'The supply fails while the motor runs and then returns. What does the seal-in circuit do?', 'The motor stays off until S1 is pressed again', ['The motor restarts by itself', 'The contactor chatters', 'The stop button must be reset first'], ['On supply loss the coil drops out and the seal-in contact opens.', 'When the supply returns, nothing energises the coil until start is pressed: protection against unexpected restart.']),
  ],
  'plc-scan': (r) => {
    const pt = pick(r, [2, 3, 5]);
    const t0 = pick(r, [1, 2, 4]);
    const pulse = pick(r, [0.5, 1, 1.5]);
    return [
      choice(r, 'In what order does a PLC execute one scan cycle?', 'Read inputs → execute program → write outputs', ['Write outputs → read inputs → execute program', 'Execute program → read inputs → write outputs', 'Inputs and outputs are updated continuously while the program runs'], ['At the start of each scan the input image is read, so the program sees a consistent snapshot.', 'The program runs top to bottom, then the output image is written to the outputs; then the cycle repeats.']),
      { kind: 'numeric', prompt: `TON with PT = T#${pt}s. IN becomes TRUE at t = ${t0} s and stays TRUE. At what time does Q become TRUE?`, unit: 's', answer: t0 + pt, steps: ['TON: Q turns on when IN has been TRUE continuously for PT.', `t(Q) = ${t0} s + ${pt} s = ${t0 + pt} s (to within one scan).`] },
      choice(r, `IN is TRUE for only ${pulse} s, then FALSE. PT = T#${pt}s. What does Q do?`, 'Q stays FALSE', ['Q turns on for PT', `Q turns on after ${pulse} s`, 'Q turns on and stays on'], [`The elapsed time ET only reaches ${pulse} s before IN goes FALSE, and ET resets to 0 at once.`, `${pulse} s < PT = ${pt} s, so Q never becomes TRUE.`]),
    ];
  },
  'logic-gates': (r) => {
    const gates: ph.Gate[] = ['AND', 'OR', 'XOR', 'NAND', 'NOR'];
    const g = pick(r, gates);
    const a = r() < 0.5;
    const b = r() < 0.5;
    const q = ph.gate(g, a, b);
    const expl: Record<ph.Gate, string> = { AND: 'AND is 1 only if both inputs are 1.', OR: 'OR is 1 if at least one input is 1.', XOR: 'XOR is 1 if the inputs differ.', NAND: 'NAND is the inverse of AND: 0 only if both inputs are 1.', NOR: 'NOR is the inverse of OR: 1 only if both inputs are 0.' };
    return [
      choice(r, `${g} gate with A = ${+a}, B = ${+b}. What is Q?`, `Q = ${+q}`, [`Q = ${+!q}`], [expl[g], `A = ${+a}, B = ${+b} → Q = ${+q}.`]),
      choice(r, 'Which gate outputs 1 only when its two inputs are different?', 'XOR', ['AND', 'OR', 'NAND'], ['XOR (exclusive OR): Q = A ⊕ B.', 'Truth table 00→0, 01→1, 10→1, 11→0.']),
      choice(r, 'A NAND gate with both inputs tied together behaves as…', 'a NOT gate (inverter)', ['a buffer', 'an AND gate', 'an OR gate'], ['With A = B the NAND output is ¬(A·A) = ¬A.', 'That is why NAND is "universal": any logic function can be built from NAND gates.']),
    ];
  },
  'voltage-drop': (r) => {
    const L = pick(r, [15, 20, 25, 30, 40]);
    const I = pick(r, [10, 13, 16, 20]);
    const S = pick(r, [1.5, 2.5, 4]);
    const v = ph.voltageDrop(L, I, S);
    const sizes = [1.5, 2.5, 4, 6, 10];
    const L2 = pick(r, [40, 50, 60]);
    const I2 = pick(r, [16, 20, 25]);
    const ok = sizes.find((s) => ph.voltageDrop(L2, I2, s).pct <= 5)!;
    return [
      { kind: 'numeric', prompt: `Single-phase copper cable, ${L} m, ${S} mm², carrying ${I} A (unity power factor). What is the voltage drop? (ρ = 1.25 × 0.017241 Ω·mm²/m)`, unit: 'V', answer: sig(v.du), steps: ['Current goes out and back: the loop length is 2·L.', `R(loop) = 2 × ${L} × 1.25 × 0.017241 / ${S} = ${f(v.rLoop, 'Ω')}.`, `ΔU = I · R = ${I} × ${sig(v.rLoop)} = ${sig(v.du)} V.`] },
      { kind: 'numeric', prompt: 'Express that drop as a percentage of 230 V.', unit: '%', answer: sig(v.pct), steps: [`ΔU% = 100 × ${sig(v.du)} / 230 = ${sig(v.pct)} %.`, v.pct <= 3 ? 'Within 3 %: acceptable even for lighting.' : v.pct <= 5 ? 'Above 3 % but within 5 %: acceptable for other uses, not for lighting.' : 'Above 5 %: choose a larger conductor or a shorter run.'] },
      choice(r, `A ${L2} m single-phase run carries ${I2} A. Which is the smallest copper size that keeps the drop within 5 %?`, `${ok} mm²`, sizes.filter((s) => s !== ok).slice(0, 3).map((s) => `${s} mm²`), sizes.slice(0, sizes.indexOf(ok) + 1).map((s) => `${s} mm²: ΔU = ${ph.voltageDrop(L2, I2, s).pct.toFixed(2)} %${s === ok ? ' ≤ 5 % ✓' : ' > 5 %'}`)),
    ];
  },
  'earth-fault': (r) => {
    const ze = pick(r, [0.2, 0.35, 0.5, 0.8]);
    const L = pick(r, [20, 30, 40, 60]);
    const S = pick(r, [1.5, 2.5]);
    const In = pick(r, [10, 16, 20]);
    const e = ph.earthFaultLoop(ze, L, S, S, In);
    const k = adiabaticK('Cu', 'PVC');
    return [
      { kind: 'numeric', prompt: `${L} m of ${S} mm² copper with a ${S} mm² PE conductor. What is R1 + R2 at service temperature?`, unit: 'Ω', answer: sig(e.r1r2), steps: ['R1 + R2 = L · ρ1 · (1/S + 1/S_PE), ρ1 = 1.25 × 0.017241 Ω·mm²/m.', `= ${L} × 0.02155 × (1/${S} + 1/${S}) = ${sig(e.r1r2)} Ω.`] },
      { kind: 'numeric', prompt: `With Ze = ${ze} Ω, what is the earth fault loop impedance Zs?`, unit: 'Ω', answer: sig(e.zs), steps: ['Zs = Ze + (R1 + R2).', `Zs = ${ze} + ${sig(e.r1r2)} = ${sig(e.zs)} Ω.`] },
      { kind: 'numeric', prompt: 'What earth-fault current flows at the end of the circuit (U0 = 230 V)?', unit: 'A', answer: sig(e.ifault), steps: ['If = U0 / Zs.', `If = 230 / ${sig(e.zs)} = ${sig(e.ifault)} A.`] },
      choice(r, `Will a type B ${In} A MCB disconnect instantaneously?`, e.disconnects ? 'Yes' : 'No', [e.disconnects ? 'No' : 'Yes'], [`Type B trips instantaneously at 5 × In = ${5 * In} A, i.e. when Zs ≤ 230 / ${5 * In} = ${sig(e.zsMax)} Ω.`, `Zs = ${sig(e.zs)} Ω → If = ${sig(e.ifault)} A ${e.disconnects ? '≥' : '<'} ${5 * In} A.`, e.disconnects ? 'Yes: it opens within 0.1 s, inside the 0.4 s limit (IEC 60364-4-41).' : 'No: shorten the run, enlarge the conductors, use an RCD or a lower rating.']),
      { kind: 'numeric', prompt: `Thermal withstand: what is k²S² for ${S} mm² Cu/PVC (k = ${k})?`, unit: 'kA²s', answer: sig((k * S) ** 2 / 1000), steps: ['The conductor survives if k²S² ≥ I²t (adiabatic, IEC 60364-4-43).', `k²S² = ${k}² × ${S}² = ${sig((k * S) ** 2)} A²s = ${sig((k * S) ** 2 / 1000)} kA²s.`] },
    ];
  },
};

export const QUIZ_LESSONS = Object.keys(GEN);

/** Questions for a lesson with values drawn from `seed`. */
export function makeQuiz(lessonId: string, seed: number): Question[] {
  const g = GEN[lessonId];
  return g ? g(rng(seed)) : [];
}

/** The correct answer as text, in the question's unit. */
export function answerText(q: Question): string {
  return q.kind === 'choice' ? q.options[q.correct] : `${sig(q.answer)}${q.unit ? ` ${q.unit}` : ''}`;
}
