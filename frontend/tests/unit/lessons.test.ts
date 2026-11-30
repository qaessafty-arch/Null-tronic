import { describe, expect, it } from 'vitest';
import * as ph from '../../src/education/lessons/physics';
import { captionAt, defaultParams, LESSONS, lessonsForExample } from '../../src/education/lessons/lessons';
import { EXAMPLES } from '../../src/education/examples';
import { runOperatingPoint, type OpResult } from '../../src/simulation/simulate';
import { calculateInstallation } from '../../src/calculations/installation';

const op = (id: string) => runOperatingPoint(EXAMPLES.find((e) => e.id === id)!.build()) as OpResult;

describe('lesson physics: hand calculations', () => {
  it("Ohm's law", () => {
    const o = ph.ohm(9, 1000);
    expect(o.i).toBeCloseTo(0.009, 15);
    expect(o.p).toBeCloseTo(0.081, 15);
  });

  it("Kirchhoff: KCL and KVL hold", () => {
    const k = ph.kirchhoff(12, 1000, 2000, 3000);
    // R2∥R3 = 1200 Ω → I1 = 12 / 2200
    expect(k.i1).toBeCloseTo(12 / 2200, 12);
    expect(k.i2 + k.i3).toBeCloseTo(k.i1, 12);
    expect(k.vR1 + k.vNode).toBeCloseTo(12, 12);
    expect(k.i2 / k.i3).toBeCloseTo(1.5, 12); // current divides inversely to resistance
  });

  it('LED operating point satisfies the circuit equation and matches the simulator', () => {
    const r = ph.ledOperatingPoint(9, 470);
    expect(r.i * 470 + r.vd).toBeCloseTo(9, 9);
    expect(ph.ledCurrent(r.vd)).toBeCloseTo(r.i, 9);
    // the LED example (9 V, 470 Ω, red LED) gives 15.137 mA in the simulator
    expect(r.i * 1000).toBeCloseTo(15.137, 2);
  });

  it('BJT switch regions', () => {
    expect(ph.bjtSwitch(0.5, 10000, 12, 470).region).toBe('cut-off');
    const act = ph.bjtSwitch(1.0, 100000, 12, 470, 100);
    expect(act.region).toBe('active');
    expect(act.ic).toBeCloseTo(100 * (0.3 / 100000), 15);
    const sat = ph.bjtSwitch(5, 10000, 12, 470, 100);
    expect(sat.region).toBe('saturation');
    expect(sat.ic).toBeCloseTo(11.8 / 470, 12);
  });

  it('RC charging: 63.2 % at one time constant, 99.3 % at five', () => {
    const tau = 10000 * 100e-6;
    expect(ph.rcCharge(9, 10000, 100e-6, tau).vc / 9).toBeCloseTo(1 - Math.exp(-1), 12);
    expect(ph.rcCharge(9, 10000, 100e-6, 5 * tau).vc / 9).toBeCloseTo(0.99326, 4);
    expect(ph.rcCharge(9, 10000, 100e-6, 0).i).toBeCloseTo(9 / 10000, 12);
  });

  it('rectifier ripple agrees with ΔV ≈ I/(f·C) within the approximation', () => {
    const r = ph.rectifier(12, 50, 470e-6, 1000, 0.7, 4, 4000);
    expect(Math.max(...r.vout)).toBeCloseTo(11.3, 2);
    // the estimate assumes discharge for a whole period, so it is a slight over-estimate
    expect(r.ripple).toBeLessThan(r.rippleEstimate);
    expect(r.ripple).toBeGreaterThan(0.8 * r.rippleEstimate);
  });

  it('inverting amplifier gain and clipping', () => {
    expect(ph.invertingAmp(0.5, 10000, 100000, 12)).toEqual({ vout: -5, gain: -10, clipped: false });
    expect(ph.invertingAmp(2, 10000, 100000, 12)).toEqual({ vout: -12, gain: -10, clipped: true });
  });

  it('logic gates: full truth tables', () => {
    const rows = [[false, false], [false, true], [true, false], [true, true]] as const;
    const table = (g: ph.Gate) => rows.map(([a, b]) => +ph.gate(g, a, b)).join('');
    expect(table('AND')).toBe('0001');
    expect(table('OR')).toBe('0111');
    expect(table('XOR')).toBe('0110');
    expect(table('NAND')).toBe('1110');
    expect(table('NOR')).toBe('1000');
  });

  it('seal-in and TON follow their definitions', () => {
    expect(ph.sealIn(true, false, false)).toBe(true);
    expect(ph.sealIn(false, false, true)).toBe(true);
    expect(ph.sealIn(false, true, true)).toBe(false);
    expect(ph.ton(1.5, 4.4, 3)).toEqual({ et: 2.9000000000000004, q: false });
    expect(ph.ton(1.5, 4.5, 3).q).toBe(true);
    expect(ph.ton(null, 9, 3)).toEqual({ et: 0, q: false });
  });

  it('voltage drop: 2·L·I·1.25·ρ20/S', () => {
    const v = ph.voltageDrop(30, 16, 2.5);
    const rho = 0.017241;
    expect(v.rLoop).toBeCloseTo((2 * 30 * 1.25 * rho) / 2.5, 12);
    expect(v.du).toBeCloseTo(16 * v.rLoop, 12);
    expect(v.pct).toBeCloseTo((100 * v.du) / 230, 12);
  });

  it('earth fault loop: R1 + R2 matches the installation engine for every circuit of the sample flat', () => {
    const flat = EXAMPLES.find((e) => e.id === 'flat')!.build();
    const rep = calculateInstallation(flat);
    expect(rep.circuits.length).toBeGreaterThan(3);
    for (const c of rep.circuits) {
      const e = ph.earthFaultLoop(0.35, c.totalLengthM, c.csaMm2!, c.csaMm2!, c.breakerA!);
      expect(e.r1r2, c.name).toBeCloseTo(c.faultLoop!.r1r2, 9);
    }
    // circuit C3 (47.9 m of 1.5 mm²): Zs = 0.35 + 1.376 = 1.726 Ω, as in the proposal's worked example
    const c3 = rep.circuits.find((c) => c.name === 'C3')!;
    expect(ph.earthFaultLoop(0.35, c3.totalLengthM, 1.5, 1.5, 6).zs).toBeCloseTo(1.726, 3);
  });
});

describe('lesson definitions', () => {
  it('every example has at least one lesson and every lesson points at a real example', () => {
    for (const e of EXAMPLES) expect(lessonsForExample(e.id).length, e.id).toBeGreaterThan(0);
    const ids = new Set(EXAMPLES.map((e) => e.id));
    for (const l of LESSONS) for (const x of l.examples) expect(ids.has(x), `${l.id} → ${x}`).toBe(true);
  });

  it('every subject (example topic) is covered', () => {
    const topics = new Set(EXAMPLES.map((e) => e.topic));
    const covered = new Set(LESSONS.map((l) => l.topic));
    for (const t of topics) expect(covered.has(t), t).toBe(true);
  });

  it('captions are ordered, start at 0 and fit the timeline; parameters have valid defaults', () => {
    for (const l of LESSONS) {
      const p = defaultParams(l);
      const cs = l.captions(p);
      expect(cs[0].at).toBe(0);
      for (let i = 1; i < cs.length; i++) expect(cs[i].at).toBeGreaterThan(cs[i - 1].at);
      expect(cs[cs.length - 1].at).toBeLessThan(l.duration);
      expect(captionAt(l, p, l.duration - 0.01)).toEqual(cs[cs.length - 1]);
      for (const q of l.params) {
        if (q.options) expect(q.options).toContain(q.def);
        else expect(Number(q.def)).toBeGreaterThanOrEqual(q.min!), expect(Number(q.def)).toBeLessThanOrEqual(q.max!);
      }
      expect(l.formulas(p, 0).length).toBeGreaterThan(0);
    }
  });

  it('the LED lesson and the LED example agree', () => {
    const r = op('led');
    const lessonI = ph.ledOperatingPoint(9, 470).i;
    const simI = Object.values(r.components).find((c) => c.current && Math.abs(c.current - lessonI) < 1e-4);
    expect(simI).toBeTruthy();
  });
});
