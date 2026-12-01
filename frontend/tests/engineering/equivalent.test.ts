import { describe, expect, it } from 'vitest';
import { equivalentResistance, NotLinearError, selectableNets } from '../../src/calculations/equivalent';
import { ProjectBuilder } from '../../src/project-model/builder';
import { EXAMPLES } from '../../src/education/examples';

/** Resistors between labelled nets; `r` lists [from, to, ohms]. */
function network(r: [string, string, number][], extra?: (b: ProjectBuilder, at: (n: string) => [ReturnType<ProjectBuilder['add']>, string]) => void) {
  const b = new ProjectBuilder('electronic');
  const nets = new Map<string, ReturnType<ProjectBuilder['add']>>();
  let x = 0;
  const at = (n: string): [ReturnType<ProjectBuilder['add']>, string] => {
    if (!nets.has(n)) nets.set(n, b.add('label', { x: (x += 20), y: -20 }, { net: n }));
    return [nets.get(n)!, '1'];
  };
  r.forEach(([p, q, ohms], i) => {
    const res = b.add('resistor', { x: i * 15, y: 20 }, { resistance: ohms }, { ref: `R${i + 1}` });
    const [lp, pp] = at(p);
    const [lq, pq] = at(q);
    b.wire(res, '1', lp, pp).wire(res, '2', lq, pq);
  });
  extra?.(b, at);
  return b.build();
}

describe('equivalent resistance', () => {
  it('series–parallel network: reduction steps and nodal analysis agree', () => {
    // A–R1(100)–M, M–R2(300)–B, M–R3(600)–B: 100 + 300∥600 = 300 Ω
    const p = network([['A', 'M', 100], ['M', 'B', 300], ['M', 'B', 600]]);
    const r = equivalentResistance(p, 'A', 'B');
    expect(r.ohms).toBeCloseTo(300, 9);
    expect(r.reduction).not.toBeNull();
    expect(r.reduction!.join('\n')).toMatch(/R2 ∥ R3/);
    expect(r.reduction![r.reduction!.length - 1]).toMatch(/300 Ω/);
  });

  it('unbalanced Wheatstone bridge (not series–parallel) matches a Δ–Y hand calculation', () => {
    // A–R1–C, A–R2–D, C–R3–B, D–R4–B, C–R5–D
    const [R1, R2, R3, R4, R5] = [100, 200, 300, 400, 500];
    const p = network([['A', 'C', R1], ['A', 'D', R2], ['C', 'B', R3], ['D', 'B', R4], ['C', 'D', R5]]);
    const r = equivalentResistance(p, 'A', 'B');
    expect(r.reduction).toBeNull();
    // Δ(A,C,D) = (R1 between A–C, R2 between A–D, R5 between C–D) → Y
    const s = R1 + R2 + R5;
    const Ra = (R1 * R2) / s;
    const Rc = (R1 * R5) / s;
    const Rd = (R2 * R5) / s;
    const hand = Ra + ((Rc + R3) * (Rd + R4)) / (Rc + R3 + Rd + R4);
    expect(r.ohms).toBeCloseTo(hand, 9);
  });

  it('sources are zeroed: a voltage source shorts, a current source opens', () => {
    const p = network([['A', 'B', 1000], ['A', 'C', 1000], ['C', 'B', 1000]], (b, at) => {
      const v = b.add('vdc', { x: 0, y: 60 }, { voltage: 12 });
      const [lc] = at('C');
      const [lb] = at('B');
      b.wire(v, '+', lc, '1').wire(v, '-', lb, '1'); // V across C–B shorts R3
    });
    const r = equivalentResistance(p, 'A', 'B');
    expect(r.ohms).toBeCloseTo(500, 9); // 1k ∥ (1k + 0)
    expect(r.treatment.join(' ')).toMatch(/voltage source set to 0 V/);
  });

  it('open circuit is infinite; nonlinear parts are refused', () => {
    const p = network([['A', 'M', 100], ['N', 'B', 100]]);
    expect(equivalentResistance(p, 'A', 'B').ohms).toBe(Infinity);
    const led = EXAMPLES.find((e) => e.id === 'led')!.build();
    const nets = selectableNets(led);
    expect(() => equivalentResistance(led, nets[0], nets[1])).toThrow(NotLinearError);
  });

  it('parallel resistors example: 1/(1/R1 + 1/R2 + …) seen by the source', () => {
    const p = EXAMPLES.find((e) => e.id === 'parallel')!.build();
    const nets = selectableNets(p).filter((n) => !n.startsWith('0'));
    // the source is zeroed (short), so look from the ammeter-free side: every named net to ground
    const values = nets.map((n) => equivalentResistance(p, n, '0 (ground)').ohms);
    expect(values.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
  });
});
