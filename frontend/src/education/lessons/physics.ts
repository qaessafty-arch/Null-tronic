/**
 * Formulas behind the animated lessons. Every number a lesson shows comes from these functions,
 * which use the same constants as the simulator and the installation engine (tested in
 * tests/unit/lessons.test.ts against hand calculations and the circuit simulator).
 */
import ref from '@shared/engineering-rules/installation-reference.json';
import { ledSaturationCurrent, VT_300K } from '../../simulation/circuit';

/** Ohm's law and power for a single resistor loop. */
export function ohm(v: number, r: number): { i: number; p: number } {
  const i = v / r;
  return { i, p: v * i };
}

/** Source V feeding R1 in series with (R2 ∥ R3): currents in each branch and the node voltage. */
export function kirchhoff(v: number, r1: number, r2: number, r3: number): { i1: number; i2: number; i3: number; vNode: number; vR1: number } {
  const rp = (r2 * r3) / (r2 + r3);
  const i1 = v / (r1 + rp);
  const vNode = i1 * rp;
  return { i1, i2: vNode / r2, i3: vNode / r3, vNode, vR1: i1 * r1 };
}

/**
 * LED with series resistor: solves Vs = I·R + n·VT·ln(1 + I/Is) by bisection, with the same
 * simplified Shockley fit the simulator uses (n = 2, Is fitted to Vf at 20 mA).
 */
export function ledOperatingPoint(vs: number, r: number, vf = 1.9): { i: number; vd: number } {
  const n = 2;
  const is = ledSaturationCurrent(vf, n);
  const vd = (i: number) => n * VT_300K * Math.log1p(i / is);
  if (vs <= 0) return { i: 0, vd: 0 };
  let lo = 0;
  let hi = vs / r;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (mid * r + vd(mid) > vs) hi = mid;
    else lo = mid;
  }
  const i = (lo + hi) / 2;
  return { i, vd: vd(i) };
}

/** LED current at junction voltage vd (same model as {@link ledOperatingPoint}). */
export function ledCurrent(vd: number, vf = 1.9): number {
  const n = 2;
  return ledSaturationCurrent(vf, n) * (Math.exp(vd / (n * VT_300K)) - 1);
}

export type BjtRegion = 'cut-off' | 'active' | 'saturation';
/** Common-emitter switch: base driven through Rb, collector load Rc. Idealised: VBE(on) and VCE(sat) fixed. */
export function bjtSwitch(vin: number, rb: number, vcc: number, rc: number, beta = 100, vbeOn = 0.7, vceSat = 0.2): { ib: number; ic: number; vce: number; region: BjtRegion } {
  const ib = Math.max(0, (vin - vbeOn) / rb);
  if (ib === 0) return { ib: 0, ic: 0, vce: vcc, region: 'cut-off' };
  const icSat = Math.max(0, (vcc - vceSat) / rc);
  if (beta * ib >= icSat) return { ib, ic: icSat, vce: vceSat, region: 'saturation' };
  const ic = beta * ib;
  return { ib, ic, vce: vcc - ic * rc, region: 'active' };
}

/** RC charging from 0 V: v(t) = V·(1 − e^(−t/τ)), τ = R·C. */
export function rcCharge(v: number, r: number, c: number, t: number): { vc: number; i: number; tau: number } {
  const tau = r * c;
  const e = Math.exp(-t / tau);
  return { vc: v * (1 - e), i: (v / r) * e, tau };
}

/**
 * Half-wave rectifier with smoothing capacitor, integrated in small time steps with an ideal
 * diode of constant forward drop: when vin − vd > vc the diode conducts and the capacitor follows
 * the source; otherwise C discharges into R. Returns samples over `periods` cycles.
 */
export function rectifier(vpk: number, f: number, c: number, r: number, vdrop = 0.7, periods = 3, n = 600): { t: number[]; vin: number[]; vout: number[]; on: boolean[]; ripple: number; rippleEstimate: number } {
  const T = periods / f;
  const dt = T / n;
  const t: number[] = [];
  const vin: number[] = [];
  const vout: number[] = [];
  const on: boolean[] = [];
  let vc = 0;
  for (let k = 0; k <= n; k++) {
    const tk = k * dt;
    const vs = vpk * Math.sin(2 * Math.PI * f * tk);
    const conducting = vs - vdrop > vc;
    if (conducting) vc = vs - vdrop;
    else vc *= Math.exp(-dt / (r * c));
    t.push(tk);
    vin.push(vs);
    vout.push(vc);
    on.push(conducting);
  }
  // ripple measured over the last full period (steady state is reached after the first charge)
  const last = vout.slice(Math.floor((n * (periods - 1)) / periods));
  const ripple = Math.max(...last) - Math.min(...last);
  // classic estimate ΔV ≈ I / (f·C) with I = Vpeak_out / R
  const rippleEstimate = (vpk - vdrop) / r / (f * c);
  return { t, vin, vout, on, ripple, rippleEstimate };
}

/** Inverting amplifier with rail clipping: vout = −(Rf/Rin)·vin, limited to ±vsat. */
export function invertingAmp(vin: number, rin: number, rf: number, vsat: number): { vout: number; gain: number; clipped: boolean } {
  const gain = -rf / rin;
  const ideal = gain * vin;
  const vout = Math.max(-vsat, Math.min(vsat, ideal));
  return { vout, gain, clipped: vout !== ideal };
}

export type Gate = 'AND' | 'OR' | 'XOR' | 'NAND' | 'NOR';
export function gate(g: Gate, a: boolean, b: boolean): boolean {
  switch (g) {
    case 'AND':
      return a && b;
    case 'OR':
      return a || b;
    case 'XOR':
      return a !== b;
    case 'NAND':
      return !(a && b);
    case 'NOR':
      return !(a || b);
  }
}

/** Start/stop seal-in circuit state for a scripted sequence of button presses. */
export function sealIn(start: boolean, stop: boolean, wasOn: boolean): boolean {
  return !stop && (start || wasOn);
}

/** IEC 61131-3 TON: output after IN has been true for PT. Returns elapsed time ET (capped at PT) and Q. */
export function ton(inSince: number | null, now: number, pt: number): { et: number; q: boolean } {
  if (inSince === null) return { et: 0, q: false };
  const et = Math.min(pt, now - inSince);
  return { et, q: now - inSince >= pt };
}

const rho20 = { Cu: ref.conductorResistivity20C.Cu.value, Al: ref.conductorResistivity20C.Al.value };
const serviceFactor = ref.voltageDropMethod.serviceResistivityFactor;

/** Single-phase voltage drop (resistive part, unity power factor): ΔU = 2·L·I·ρ1/S, ρ1 = 1.25·ρ20. */
export function voltageDrop(lengthM: number, currentA: number, csaMm2: number, u0 = 230, material: 'Cu' | 'Al' = 'Cu'): { du: number; pct: number; rLoop: number } {
  const rLoop = (2 * lengthM * serviceFactor * rho20[material]) / csaMm2;
  const du = currentA * rLoop;
  return { du, pct: (100 * du) / u0, rLoop };
}

/**
 * TN earth-fault loop: Zs = Ze + (R1 + R2) with R1 + R2 = L·ρ1·(1/S + 1/S_PE). Fault current
 * If = U0/Zs; a B-curve MCB trips instantaneously (≤ 0.1 s) when If ≥ 5·In, which satisfies the
 * 0.4 s limit of IEC 60364-4-41 Table 41.1 for final circuits ≤ 32 A in TN systems at 230 V.
 */
export function earthFaultLoop(ze: number, lengthM: number, csa: number, csaPe: number, inA: number, u0 = 230, tripMultiple = 5): { r1r2: number; zs: number; ifault: number; ia: number; zsMax: number; disconnects: boolean } {
  const r1r2 = lengthM * serviceFactor * rho20.Cu * (1 / csa + 1 / csaPe);
  const zs = ze + r1r2;
  const ia = tripMultiple * inA;
  return { r1r2, zs, ifault: u0 / zs, ia, zsMax: u0 / ia, disconnects: zs * ia <= u0 };
}
