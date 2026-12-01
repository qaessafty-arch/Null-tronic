import { describe, expect, it } from 'vitest';
import { ProjectBuilder } from '../../src/project-model/builder';
import { ldrResistance, ntcResistance } from '../../src/simulation/circuit';
import { runOperatingPoint, runTransient, type OpResult, type TranResultView } from '../../src/simulation/simulate';
import { toSpice } from '../../src/simulation/spice';
import { hasNgspice, interp, ngspiceTran } from './helpers';

function motorRig(props: Record<string, number>, v = 6) {
  const b = new ProjectBuilder('electronic');
  const v1 = b.add('vdc', { x: 0, y: 10 }, { voltage: v });
  const m1 = b.add('dc_motor', { x: 20, y: 10 }, props);
  const g = b.add('ground', { x: 0, y: 25 });
  b.wire(v1, '+', m1, '+', [{ x: 0, y: 0 }, { x: 20, y: 0 }]).wire(m1, '-', v1, '-', [{ x: 20, y: 20 }, { x: 0, y: 20 }]).wire(v1, '-', g, '1');
  return { p: b.build(), m1 };
}
// defaults: Ra 2 Ω, La 1 mH, k 0.02, J 1e-5, b 1e-5
const RA = 2, K = 0.02, B = 1e-5, J = 1e-5;

describe('sensors', () => {
  it('potentiometer at 25 %: wiper = 10 V·(1 − 0.25) = 7.5 V', () => {
    const b = new ProjectBuilder('electronic');
    const v1 = b.add('vdc', { x: 0, y: 10 }, { voltage: 10 });
    const rv = b.add('potentiometer', { x: 20, y: 10 }, { resistance: 10000, position: 0.25 }, { rotation: 90 });
    const pr = b.add('probe', { x: 30, y: 10 }, { name: 'W' });
    const g = b.add('ground', { x: 0, y: 25 });
    b.wire(v1, '+', rv, '1').wire(rv, '2', v1, '-').wire(pr, '1', rv, 'W').wire(v1, '-', g, '1');
    const p = b.build();
    const r = runOperatingPoint(p) as OpResult;
    expect(r.ok).toBe(true);
    expect(r.components[pr.id].voltage).toBeCloseTo(7.5, 6);
    expect(r.components[rv.id].extra?.['wiper (V)']).toBeCloseTo(7.5, 6);
    expect(Math.abs(r.components[v1.id].current!)).toBeCloseTo(1e-3, 9);
  });
  it('LDR power law: R10 at 10 lx, R10·10^−γ at 100 lx, capped at the dark resistance', () => {
    expect(ldrResistance(10, 20000, 0.7, 1e6)).toBeCloseTo(20000, 6);
    expect(ldrResistance(100, 20000, 0.7, 1e6)).toBeCloseTo(20000 * 10 ** -0.7, 6);
    expect(ldrResistance(0.01, 20000, 0.7, 1e6)).toBe(1e6);
  });
  it('NTC B model: R25 at 25 °C and the B-equation at 85 °C', () => {
    expect(ntcResistance(25, 10000, 3950)).toBeCloseTo(10000, 6);
    expect(ntcResistance(85, 10000, 3950)).toBeCloseTo(10000 * Math.exp(3950 * (1 / 358.15 - 1 / 298.15)), 6);
    expect(ntcResistance(0, 10000, 3950)).toBeGreaterThan(10000);
  });
});

describe('DC motor', () => {
  it('no-load steady state: ω = kV/(Ra·b + k²), i = V·b/(Ra·b + k²)', () => {
    const { p, m1 } = motorRig({});
    const r = runOperatingPoint(p) as OpResult;
    expect(r.ok).toBe(true);
    const w = (K * 6) / (RA * B + K * K);
    const i = (6 * B) / (RA * B + K * K);
    expect(r.components[m1.id].extra?.['speed (rad/s)']).toBeCloseTo(w, 4);
    expect(r.components[m1.id].current).toBeCloseTo(i, 7);
    expect(r.components[m1.id].extra?.['torque (N·m)']).toBeCloseTo(K * i, 9);
  });
  it('a load torque slows the motor and raises the current: ω = (kV − Ra·T)/(Ra·b + k²)', () => {
    const T = 1e-3;
    const { p, m1 } = motorRig({ loadTorque: T });
    const r = runOperatingPoint(p) as OpResult;
    const w = (K * 6 - RA * T) / (RA * B + K * K);
    expect(r.components[m1.id].extra?.['speed (rad/s)']).toBeCloseTo(w, 4);
    expect(r.components[m1.id].current).toBeCloseTo((6 - K * w) / RA, 7);
  });
  it('start-up transient settles to the steady-state speed', () => {
    const { p } = motorRig({});
    const r = runTransient(p, 0.5, 5000, undefined, true) as TranResultView;
    expect(r.ok).toBe(true);
    const sp = r.traces.find((t) => t.name === 'speed(M1)')!;
    expect(sp.unit).toBe('rad/s');
    expect(sp.values[0]).toBeCloseTo(0, 6);
    expect(sp.values[sp.values.length - 1]).toBeCloseTo((K * 6) / (RA * B + K * K), 1);
    // mechanical time constant ≈ J·Ra/(k² + Ra·b) (La is small): 63 % of final speed near τm
    const tm = (J * RA) / (K * K + RA * B);
    const at = interp(r.time, sp.values, tm) / sp.values[sp.values.length - 1];
    expect(at).toBeGreaterThan(0.6);
    expect(at).toBeLessThan(0.66);
  });
});

(hasNgspice() ? describe : describe.skip)('DC motor against ngspice', () => {
  it('start-up speed agrees within 1 % of the final speed', () => {
    const { p } = motorRig({});
    const ours = runTransient(p, 0.2, 4000, undefined, true) as TranResultView;
    const sp = ours.traces.find((t) => t.name === 'speed(M1)')!;
    const ref = ngspiceTran(toSpice(p, { analysis: { kind: 'tran', tstop: 0.2, step: 5e-5, uic: true } }), ['v(m1_speed)']);
    const final = sp.values[sp.values.length - 1];
    for (const t of [0.005, 0.02, 0.05, 0.1, 0.19]) expect(Math.abs(interp(ours.time, sp.values, t) - interp(ref.time, ref.data['v(m1_speed)'], t))).toBeLessThan(0.01 * final);
  });
});
