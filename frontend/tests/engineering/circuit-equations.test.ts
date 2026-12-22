import { describe, expect, it } from 'vitest';
import { circuitEquations, type CircuitEquations } from '../../src/calculations/circuit-equations';
import { EXAMPLES } from '../../src/education/examples';
import { ProjectBuilder } from '../../src/project-model/builder';
import type { Project } from '../../src/project-model/types';

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const value = (r: CircuitEquations, name: string) => r.nodal.solution.find((s) => s.name === name)!.value;

/** Both hand methods agree with each other exactly, and with the simulator to 0.1 %. */
function agree(r: CircuitEquations, rel = 1e-3) {
  const scale = { V: 1e-9, A: 1e-12 };
  for (const q of r.rows) scale[q.unit] = Math.max(scale[q.unit], Math.abs(q.nodal));
  for (const q of r.rows) {
    if (q.mesh !== null) expect(Math.abs(q.mesh - q.nodal) / scale[q.unit], `${q.name} mesh`).toBeLessThan(1e-9);
    expect(Math.abs(q.simulator - q.nodal) / scale[q.unit], `${q.name} simulator`).toBeLessThan(rel);
  }
}

describe('step-by-step equations', () => {
  for (const id of ['ohms-law', 'series', 'parallel', 'divider', 'kirchhoff']) it(`${id}: nodal, mesh and simulator agree`, () => agree(circuitEquations(ex(id))));

  it('two-source circuit gives the textbook answer', () => {
    // 10 V –1 kΩ– A –2 kΩ– 5 V, 3 kΩ from A to ground: V_A = (10/1 + 5/2)/(1/1 + 1/2 + 1/3) = 6.8182 V
    const b = new ProjectBuilder('electronic', 'two sources');
    const v1 = b.add('vdc', { x: 0, y: 15 }, { voltage: 10 });
    const v2 = b.add('vdc', { x: 60, y: 15 }, { voltage: 5 });
    const r1 = b.add('resistor', { x: 15, y: 5 }, { resistance: 1000 });
    const r2 = b.add('resistor', { x: 45, y: 5 }, { resistance: 2000 });
    const r3 = b.add('resistor', { x: 30, y: 15 }, { resistance: 3000 }, { rotation: 90 });
    const pr = b.add('probe', { x: 30, y: 5 }, { name: 'A' });
    const g = b.add('ground', { x: 0, y: 30 });
    b.wire(v1, '+', r1, '1').wire(r1, '2', r3, '1').wire(r3, '1', r2, '1').wire(r2, '2', v2, '+').wire(v1, '-', g, '1').wire(r3, '2', g, '1').wire(v2, '-', g, '1').wire(pr, '1', r3, '1');
    const r = circuitEquations(b.build());
    expect(value(r, 'V(A)')).toBeCloseTo(12.5 / (1 + 1 / 2 + 1 / 3), 9);
    expect(r.nodal.equations).toHaveLength(1);
    expect(r.nodal.equations[0].numeric).toContain('1.833·V(A) = 12.5');
    expect(r.mesh!.equations).toHaveLength(2);
    agree(r);
  });

  function floating(): Project {
    // supernode: a 6 V source between two unknown nodes, fed by a 10 mA current source
    const b = new ProjectBuilder('electronic', 'supernode');
    const i1 = b.add('idc', { x: 0, y: 15 }, { current: 0.01 });
    const r1 = b.add('resistor', { x: 15, y: 15 }, { resistance: 1000 }, { rotation: 90 });
    const v1 = b.add('vdc', { x: 30, y: 5 }, { voltage: 6 });
    const r2 = b.add('resistor', { x: 45, y: 15 }, { resistance: 2000 }, { rotation: 90 });
    const pa = b.add('probe', { x: 15, y: 0 }, { name: 'A' });
    const pb = b.add('probe', { x: 45, y: 0 }, { name: 'B' });
    const g = b.add('ground', { x: 0, y: 30 });
    b.wire(i1, '+', r1, '1').wire(r1, '1', v1, '+').wire(v1, '-', r2, '1').wire(i1, '-', g, '1').wire(r1, '2', g, '1').wire(r2, '2', g, '1').wire(pa, '1', r1, '1').wire(pb, '1', r2, '1');
    return b.build();
  }
  it('handles a supernode and a current source', () => {
    // Va/1k + Vb/2k = 10 mA, Va − Vb = 6 → Va = 26/3 V
    const r = circuitEquations(floating());
    expect(value(r, 'V(A)')).toBeCloseTo(26 / 3, 9);
    expect(value(r, 'V(B)')).toBeCloseTo(8 / 3, 9);
    expect(r.nodal.equations).toHaveLength(1);
    expect(r.nodal.equations[0].title).toContain('Supernode');
    expect(r.mesh!.known).toHaveLength(1);
    agree(r);
  });

  it('solves an unbalanced bridge, which is not series–parallel', () => {
    const b = new ProjectBuilder('electronic', 'bridge');
    const v = b.add('vdc', { x: 0, y: 20 }, { voltage: 10 });
    const at = (x: number, y: number, o: number, rot = 90) => b.add('resistor', { x, y }, { resistance: o }, { rotation: rot as 90 });
    const [r1, r2, r3, r4] = [at(20, 10, 1000), at(50, 10, 2000), at(20, 30, 3000), at(50, 30, 1000)];
    const r5 = at(35, 20, 500, 0);
    const g = b.add('ground', { x: 0, y: 45 });
    b.wire(v, '+', r1, '1').wire(r1, '1', r2, '1').wire(r1, '2', r3, '1').wire(r2, '2', r4, '1').wire(r1, '2', r5, '1').wire(r5, '2', r2, '2').wire(r3, '2', g, '1').wire(r4, '2', g, '1').wire(v, '-', g, '1');
    const r = circuitEquations(b.build());
    expect(r.nodal.equations).toHaveLength(2);
    expect(r.mesh!.equations).toHaveLength(3);
    agree(r);
  });

  it('refuses non-linear parts and circuits without a source', () => {
    expect(() => circuitEquations(ex('led'))).toThrow(/not a linear part/);
    const b = new ProjectBuilder('electronic', 'no source');
    const r = b.add('resistor', { x: 0, y: 0 });
    const g = b.add('ground', { x: 10, y: 10 });
    b.wire(r, '1', g, '1').wire(r, '2', g, '1');
    expect(() => circuitEquations(b.build())).toThrow(/source/);
  });
});
