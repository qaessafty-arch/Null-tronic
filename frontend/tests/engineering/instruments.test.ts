import { describe, expect, it } from 'vitest';
import { crossings, meterReading, spectrum, stats, triggerIndex } from '../../src/simulation/measure';
import { waveAt } from '../../src/simulation/circuit';
import { ProjectBuilder } from '../../src/project-model/builder';
import { runTransient, type TranResultView } from '../../src/simulation/simulate';
import { toSpice } from '../../src/simulation/spice';
import { hasNgspice, interp, ngspiceTran } from './helpers';
import { buildNetlist } from '../../src/project-model/connectivity';

const sample = (f: (t: number) => number, dt: number, n: number) => Float64Array.from({ length: n }, (_, i) => f(i * dt));

describe('function generator waveforms', () => {
  const w = (shape: 'square' | 'triangle' | 'pulse', duty = 0.5) => ({ amp: 2, freq: 100, offset: 1, phaseDeg: 0, shape, duty });
  it('square: offset ± A with the set duty cycle', () => {
    expect(waveAt(w('square'), 0.001)).toBe(3);
    expect(waveAt(w('square'), 0.006)).toBe(-1);
    expect(waveAt(w('square', 0.2), 0.003)).toBe(-1); // 30 % into the period, duty 20 %
  });
  it('triangle: −A at the start, +A at mid-period, linear between', () => {
    expect(waveAt(w('triangle'), 0)).toBeCloseTo(-1, 12);
    expect(waveAt(w('triangle'), 0.005)).toBeCloseTo(3, 12);
    expect(waveAt(w('triangle'), 0.0025)).toBeCloseTo(1, 12);
  });
  it('pulse: offset to offset + A', () => {
    expect(waveAt(w('pulse', 0.25), 0.001)).toBe(3);
    expect(waveAt(w('pulse', 0.25), 0.004)).toBe(1);
  });
});

describe('oscilloscope and multimeter measurements', () => {
  it('sine: Vpp, mean, RMS = A/√2, frequency', () => {
    const dt = 1e-5;
    const s = stats(sample((t) => 2 + 3 * Math.sin(2 * Math.PI * 50 * t), dt, 10001), dt); // 5 periods
    expect(s.vpp).toBeCloseTo(6, 3);
    expect(s.mean).toBeCloseTo(2, 4);
    expect(s.acRms).toBeCloseTo(3 / Math.SQRT2, 4);
    expect(s.rms).toBeCloseTo(Math.sqrt(4 + 4.5), 4);
    expect(s.frequency!).toBeCloseTo(50, 3);
    expect(s.duty!).toBeCloseTo(0.5, 3);
  });

  it('square with 25 % duty: duty and RMS', () => {
    const dt = 1e-6;
    const w = { amp: 1, freq: 1000, offset: 0, phaseDeg: 0, shape: 'pulse' as const, duty: 0.25 };
    const s = stats(sample((t) => waveAt(w, t), dt, 4001), dt);
    expect(s.duty!).toBeCloseTo(0.25, 2);
    expect(s.mean).toBeCloseTo(0.25, 2);
    expect(s.rms).toBeCloseTo(0.5, 2); // √0.25
    expect(s.frequency!).toBeCloseTo(1000, 0);
  });

  it('trigger finds the rising crossing; crossings are interpolated', () => {
    const dt = 1e-4;
    const y = sample((t) => Math.sin(2 * Math.PI * 10 * t - 0.3), dt, 2000);
    const i = triggerIndex(y, 0, true)!;
    expect(i * dt).toBeCloseTo(0.3 / (2 * Math.PI * 10), 3);
    expect(crossings(y, dt, 0)[0]).toBeCloseTo(0.3 / (2 * Math.PI * 10), 6);
  });

  it('spectrum of a square wave: odd harmonics at 4A/(nπ)', () => {
    const dt = 1e-6;
    const w = { amp: 1, freq: 1000, offset: 0, phaseDeg: 0, shape: 'square' as const, duty: 0.5 };
    const y = sample((t) => waveAt(w, t), dt, 65536);
    const { freq, amp } = spectrum(y, dt, 65536);
    const at = (f: number) => {
      let best = 0;
      for (let k = 1; k < freq.length; k++) if (Math.abs(freq[k] - f) < Math.abs(freq[best] - f)) best = k;
      return Math.max(amp[best - 1], amp[best], amp[best + 1]); // flat-top: the peak bin carries the amplitude
    };
    expect(at(1000) / (4 / Math.PI)).toBeCloseTo(1, 2);
    expect(at(3000) / (4 / (3 * Math.PI))).toBeCloseTo(1, 2);
    expect(at(2000)).toBeLessThan(0.02); // even harmonics absent
  });

  it('meter display autoranges to 4½ digits', () => {
    expect(meterReading(0.0123456, 'V')).toBe('12.346 mV');
    expect(meterReading(4.7e3, 'Ω')).toBe('4.7000 kΩ');
    expect(meterReading(230.12, 'V')).toBe('230.12 V');
    expect(meterReading(0, 'Ω')).toBe('0.0000 Ω');
    expect(meterReading(Infinity, 'Ω')).toBe('OL');
  });
});

const suite = hasNgspice() ? describe : describe.skip;
suite('function generator against ngspice', () => {
  it('square wave into an RC low-pass: simulator and ngspice agree within 1 %', () => {
    const b = new ProjectBuilder('electronic');
    const fg = b.add('fgen', { x: 0, y: 10 }, { waveform: 'square', amplitude: 5, frequency: 1000, offset: 0, duty: 50 });
    const r1 = b.add('resistor', { x: 15, y: 5 }, { resistance: 1000 });
    const c1 = b.add('capacitor', { x: 25, y: 15 }, { capacitance: 100e-9 }, { rotation: 90 });
    const pr = b.add('probe', { x: 25, y: 5 }, { name: 'OUT' });
    const g = b.add('ground', { x: 0, y: 25 });
    b.wire(fg, '+', r1, '1').wire(r1, '2', c1, '1').wire(pr, '1', c1, '1').wire(c1, '2', g, '1').wire(fg, '-', g, '1');
    const p = b.build();
    const ours = runTransient(p, 0.004, 8000, undefined, true) as TranResultView;
    const net = buildNetlist(p).pinNet.get(`p:${pr.id}:1`)!.toLowerCase();
    const ref = ngspiceTran(toSpice(p, { analysis: { kind: 'tran', tstop: 0.004, step: 5e-7, uic: true } }), [`v(${net})`]);
    const out = ours.traces.find((t) => t.name === 'V(OUT)')!;
    for (const t of [0.0003, 0.0009, 0.0016, 0.0024, 0.0031, 0.0038]) {
      const a = interp(ours.time, out.values, t);
      const r = interp(ref.time, ref.data[`v(${net})`], t);
      expect(Math.abs(a - r)).toBeLessThan(0.05); // 1 % of the 5 V amplitude
    }
  });
});
