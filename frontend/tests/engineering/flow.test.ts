import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../src/education/examples';
import { endpointKey, pinKey } from '../../src/project-model/connectivity';
import { ProjectBuilder } from '../../src/project-model/builder';
import { pinWorldPosition } from '../../src/project-model/geometry';
import { runOperatingPoint, runTransient, type OpResult, type TranResultView } from '../../src/simulation/simulate';
import type { FlowData } from '../../src/simulation/flow';
import type { Project } from '../../src/project-model/types';

/**
 * Kirchhoff's current law at every point where wires meet, for every frame: the wire currents must
 * balance the pin currents. Points tied to ground or a net label are skipped (their return path is
 * the common reference, not a drawn wire).
 */
function worstKcl(p: Project, flow: FlowData): number {
  const at = (k: string) => {
    if (!k.startsWith('p:')) return k;
    const [, cid, pin] = k.split(':');
    const q = pinWorldPosition(p.components[cid], pin);
    return `${q.x.toFixed(3)},${q.y.toFixed(3)}`;
  };
  const skip = new Set<string>();
  const pinsAt = new Map<string, string[]>();
  for (const c of Object.values(p.components))
    for (const k of new Set([...Object.keys(flow.pins).filter((x) => x.startsWith(`p:${c.id}:`)), pinKey(c.id, '1')])) {
      if (c.type === 'ground' || c.type === 'label') skip.add(at(pinKey(c.id, '1')));
      else if (flow.pins[k]) pinsAt.set(at(k), [...(pinsAt.get(at(k)) ?? []), k]);
    }
  const sum = new Map<string, Float64Array>();
  const add = (k: string, a: Float64Array, s: number) => {
    const t = sum.get(k) ?? new Float64Array(flow.frames);
    a.forEach((v, i) => (t[i] += s * v));
    sum.set(k, t);
  };
  for (const w of Object.values(p.wires)) {
    add(at(endpointKey(w.a)), flow.wires[w.id], 1);
    add(at(endpointKey(w.b)), flow.wires[w.id], -1);
  }
  for (const [k, pins] of pinsAt) if (sum.has(k)) for (const pin of pins) add(k, flow.pins[pin], 1);
  let worst = 0;
  for (const [k, a] of sum) if (!skip.has(k)) for (const v of a) worst = Math.max(worst, Math.abs(v));
  return worst;
}

describe('live schematic: wire currents', () => {
  for (const ex of EXAMPLES.filter((e) => e.type !== 'installation')) {
    it(`${ex.id}: every wire joint satisfies KCL`, () => {
      const p = ex.build();
      const op = runOperatingPoint(p) as OpResult;
      expect(op.ok).toBe(true);
      expect(worstKcl(p, op.flow!)).toBeLessThan(1e-9 + 1e-6 * op.flow!.maxCurrent);
      if (ex.analysis.kind !== 'tran') return;
      const tr = runTransient(p, ex.analysis.tstop, ex.analysis.steps, undefined, ex.analysis.uic) as TranResultView;
      expect(tr.ok).toBe(true);
      expect(worstKcl(p, tr.flow!)).toBeLessThan(1e-9 + 1e-6 * tr.flow!.maxCurrent);
    });
  }

  it('shares current between branches as I = V/R', () => {
    const p = EXAMPLES.find((e) => e.id === 'parallel')!.build();
    const f = (runOperatingPoint(p) as OpResult).flow!;
    const r = (ref: string) => Object.values(p.components).find((c) => c.ref === ref)!;
    expect(f.pins[pinKey(r('R1').id, '1')][0]).toBeCloseTo(12e-3, 9);
    expect(f.pins[pinKey(r('R2').id, '1')][0]).toBeCloseTo(6e-3, 9);
    // the wire from the ammeter carries both branch currents
    const w = Object.values(p.wires).find((k) => k.a.kind === 'pin' && k.a.componentId === r('V1').id)!;
    expect(Math.abs(f.wires[w.id][0])).toBeCloseTo(18e-3, 9);
  });

  it('splits current between two wires joining the same pins in inverse ratio of length', () => {
    const b = new ProjectBuilder('electronic', 'loop');
    const v = b.add('vdc', { x: 0, y: 15 }, { voltage: 10 });
    const r = b.add('resistor', { x: 30, y: 15 }, { resistance: 1000 }, { rotation: 90 });
    const g = b.add('ground', { x: 0, y: 30 });
    b.wire(v, '+', r, '1').wire(v, '+', r, '1', [{ x: 0, y: -20 }, { x: 30, y: -20 }]).wire(r, '2', v, '-').wire(v, '-', g, '1');
    const p = b.build();
    const f = (runOperatingPoint(p) as OpResult).flow!;
    const [w1, w2] = Object.values(p.wires).filter((k) => k.b.kind === 'pin' && k.b.componentId === r.id && k.b.pinId === '1').map((k) => f.wires[k.id][0]);
    expect(w1 + w2).toBeCloseTo(10e-3, 9);
    expect(w1).toBeGreaterThan(w2);
  });

  it('capacitor charging current follows (V/R)·e^(−t/RC)', () => {
    const b = new ProjectBuilder('electronic', 'rc');
    const v = b.add('vdc', { x: 0, y: 15 }, { voltage: 10 });
    const r = b.add('resistor', { x: 15, y: 5 }, { resistance: 1000 });
    const c = b.add('capacitor', { x: 30, y: 15 }, { capacitance: 1e-6 }, { rotation: 90 });
    const g = b.add('ground', { x: 0, y: 30 });
    b.wire(v, '+', r, '1').wire(r, '2', c, '1').wire(c, '2', v, '-').wire(v, '-', g, '1');
    const tr = runTransient(b.build(), 5e-3, 600, undefined, true) as TranResultView;
    const i = tr.flow!.pins[pinKey(c.id, '1')];
    for (const k of [50, 200, 400]) {
      // frame current is the mean over the step that ends at this time
      const t = tr.flow!.time![k] - 5e-3 / 600 / 2;
      expect(i[k]).toBeCloseTo(0.01 * Math.exp(-t / 1e-3), 6);
    }
  });
});

describe('automatic time-step refinement', () => {
  const rlc = () => {
    const b = new ProjectBuilder('electronic', 'rlc');
    const v = b.add('vdc', { x: 0, y: 15 }, { voltage: 10 });
    const r = b.add('resistor', { x: 15, y: 5 }, { resistance: 20 });
    const l = b.add('inductor', { x: 30, y: 5 }, { inductance: 10e-3 });
    const c = b.add('capacitor', { x: 45, y: 15 }, { capacitance: 1e-6 }, { rotation: 90 });
    const pr = b.add('probe', { x: 45, y: 5 }, { name: 'C' });
    const g = b.add('ground', { x: 0, y: 30 });
    b.wire(v, '+', r, '1').wire(r, '2', l, '1').wire(l, '2', c, '1').wire(c, '2', v, '-').wire(v, '-', g, '1').wire(pr, '1', c, '1');
    return b.build();
  };
  const exact = (t: number) => {
    const a = 20 / (2 * 10e-3);
    const w = Math.sqrt(1 / (10e-3 * 1e-6) - a * a);
    return 10 * (1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t)));
  };
  const err = (r: TranResultView) => Math.max(...r.traces.find((t) => t.name === 'V(C)')!.values.map((v, i) => Math.abs(v - exact(r.time[i]))));

  it('reaches 0.1 % on a ringing circuit from a step that is far too coarse, on the requested time grid', () => {
    const coarse = runTransient(rlc(), 5e-3, 100, undefined, true) as TranResultView;
    const fine = runTransient(rlc(), 5e-3, 100, undefined, true, { refine: true }) as TranResultView;
    expect(err(coarse)).toBeGreaterThan(0.5);
    expect(fine.time.length).toBe(101);
    expect(fine.time[100]).toBeCloseTo(5e-3, 12);
    expect(fine.refinement).toBeGreaterThan(1);
    expect(fine.accuracy!.relative).toBeLessThanOrEqual(1e-3);
    expect(err(fine)).toBeLessThan(0.02); // range ≈ 17 V
  });

  it('does not refine when the entered step is already accurate', () => {
    expect((runTransient(rlc(), 5e-3, 20000, undefined, true, { refine: true }) as TranResultView).refinement).toBe(1);
  });
});
