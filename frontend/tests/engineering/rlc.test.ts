/**
 * Second-order (RLC) reference circuits: simulator vs closed-form solutions.
 * Series RLC, R = 20 Ω, L = 10 mH, C = 10 µF:
 *   ω0 = 1/√(LC) = 3162.3 rad/s (f0 = 503.29 Hz), α = R/2L = 1000 s⁻¹ (underdamped, ζ = 0.316),
 *   ωd = √(ω0² − α²) = 3000 rad/s, Q = ω0·L/R = 1.581.
 */
import { describe, expect, it } from 'vitest';
import { runAC, runTransient, type TranResultView } from '../../src/simulation/simulate';
import { ProjectBuilder } from '../../src/project-model/builder';

const R = 20;
const L = 10e-3;
const C = 10e-6;
const w0 = 1 / Math.sqrt(L * C);
const alpha = R / (2 * L);
const wd = Math.sqrt(w0 * w0 - alpha * alpha);

function series(source: 'vdc' | 'vac') {
  const b = new ProjectBuilder('electronic');
  const v = b.add(source, { x: 0, y: 10 }, source === 'vdc' ? { voltage: 10 } : { amplitude: 1, frequency: 500 });
  const r1 = b.add('resistor', { x: 15, y: 5 }, { resistance: R });
  const l1 = b.add('inductor', { x: 30, y: 5 }, { inductance: L });
  const c1 = b.add('capacitor', { x: 40, y: 15 }, { capacitance: C }, { rotation: 90 });
  const pc = b.add('probe', { x: 40, y: 5 }, { name: 'VC' });
  const pr = b.add('probe', { x: 22.5, y: 5 }, { name: 'VRL' });
  const g = b.add('ground', { x: 0, y: 25 });
  b.wire(v, '+', r1, '1').wire(r1, '2', l1, '1').wire(pr, '1', r1, '2').wire(l1, '2', c1, '1').wire(pc, '1', c1, '1').wire(c1, '2', g, '1').wire(v, '-', g, '1');
  return b.build();
}

describe('RLC: step response against the closed-form solution', () => {
  it('capacitor voltage vC(t) = V·[1 − e^(−αt)(cos ωd t + (α/ωd) sin ωd t)] (underdamped)', () => {
    const tstop = 0.006;
    const steps = 6000; // h = 1 µs, ~2000 steps per oscillation period
    const res = runTransient(series('vdc'), tstop, steps, undefined, true) as TranResultView;
    expect(res.ok).toBe(true);
    const vc = res.traces.find((t) => t.name === 'V(VC)')!.values;
    const exact = (t: number) => 10 * (1 - Math.exp(-alpha * t) * (Math.cos(wd * t) + (alpha / wd) * Math.sin(wd * t)));
    let maxErr = 0;
    for (let k = 0; k <= steps; k += 50) maxErr = Math.max(maxErr, Math.abs(vc[k] - exact((k * tstop) / steps)));
    expect(maxErr).toBeLessThan(0.01); // < 0.1 % of the 10 V step
    // first peak (overshoot) at t = π/ωd, value 10·(1 + e^(−απ/ωd))
    const kPeak = Math.round(Math.PI / wd / (tstop / steps));
    expect(vc[kPeak]).toBeCloseTo(10 * (1 + Math.exp((-alpha * Math.PI) / wd)), 2);
  });

  it('inductor current i(t) = (V/(L·ωd))·e^(−αt)·sin(ωd t)', () => {
    const tstop = 0.004;
    const steps = 4000;
    const res = runTransient(series('vdc'), tstop, steps, undefined, true) as TranResultView;
    const il = res.traces.find((t) => t.name.startsWith('I(L'))!.values;
    for (const t of [0.0002, 0.0005, 0.001, 0.002, 0.003]) {
      const k = Math.round(t / (tstop / steps));
      expect(il[k]).toBeCloseTo((10 / (L * wd)) * Math.exp(-alpha * t) * Math.sin(wd * t), 4);
    }
  });
});

describe('RLC: frequency response', () => {
  it('series resonance: |VC/V| = 1/√((1 − ω²LC)² + (ωRC)²), |H(f0)| = Q, phase from 0° to −180°', () => {
    const f0 = w0 / (2 * Math.PI);
    const res = runAC(series('vac'), 10, 100000, 40);
    if (!res.ok || res.kind !== 'ac') throw new Error('AC failed');
    const t = res.traces.find((x) => x.name.includes('VC'))!;
    const H = (f: number) => {
      const w = 2 * Math.PI * f;
      return 1 / Math.hypot(1 - w * w * L * C, w * R * C);
    };
    let maxErrDb = 0;
    for (let i = 0; i < res.freq.length; i++) maxErrDb = Math.max(maxErrDb, Math.abs(t.magDb[i] - 20 * Math.log10(H(res.freq[i]))));
    expect(maxErrDb).toBeLessThan(0.01);
    // at f0 the capacitor voltage is Q times the source: |H(f0)| = Q = ω0·L/R
    const Q = (w0 * L) / R;
    expect(H(f0)).toBeCloseTo(Q, 9);
    const iNear = res.freq.reduce((best, f, i) => (Math.abs(f - f0) < Math.abs(res.freq[best] - f0) ? i : best), 0);
    expect(t.magDb[iNear]).toBeCloseTo(20 * Math.log10(H(res.freq[iNear])), 2);
    // phase = −atan2(ωRC, 1 − ω²LC): −0.72° at 10 Hz, −90° at f0, → −180° far above
    for (let i = 0; i < res.freq.length; i++) {
      const w = 2 * Math.PI * res.freq[i];
      expect(t.phaseDeg[i]).toBeCloseTo((-Math.atan2(w * R * C, 1 - w * w * L * C) * 180) / Math.PI, 2);
    }
    expect(t.phaseDeg[res.freq.length - 1]).toBeLessThan(-175);
  });
});

describe('time-step error estimate (Richardson)', () => {
  it('is small for a well-resolved run and flags a coarse one', () => {
    const fine = runTransient(series('vdc'), 0.006, 6000, undefined, true) as TranResultView;
    expect(fine.accuracy!.relative).toBeLessThan(0.001);
    expect(fine.findings.find((f) => f.code === 'TRAN_STEP_ERROR')?.status).toBe('review');
    const coarse = runTransient(series('vdc'), 0.006, 40, undefined, true) as TranResultView;
    expect(coarse.accuracy!.relative).toBeGreaterThan(0.01);
    expect(coarse.findings.find((f) => f.code === 'TRAN_STEP_ERROR')?.status).toBe('warning');
  });

  it('the estimate is of the right size: compare with the exact error of the fine run', () => {
    const steps = 400;
    const tstop = 0.006;
    const r = runTransient(series('vdc'), tstop, steps, undefined, true) as TranResultView;
    const vc = r.traces.find((t) => t.name === 'V(VC)')!.values;
    const exact = (t: number) => 10 * (1 - Math.exp(-alpha * t) * (Math.cos(wd * t) + (alpha / wd) * Math.sin(wd * t)));
    let trueErr = 0;
    for (let k = 2; k <= steps; k++) trueErr = Math.max(trueErr, Math.abs(vc[k] - exact((k * tstop) / steps)));
    // within a factor of 3 of the true maximum error (first step is backward Euler, so not exact)
    expect(r.accuracy!.maxError).toBeGreaterThan(trueErr / 3);
    expect(r.accuracy!.maxError).toBeLessThan(trueErr * 3);
  });
});
