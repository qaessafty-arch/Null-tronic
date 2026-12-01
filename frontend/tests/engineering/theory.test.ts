import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../src/education/examples';
import { compareTheory, hasTheory } from '../../src/education/theory';
import { runOperatingPoint, runTransient } from '../../src/simulation/simulate';
import { setProperty } from '../../src/project-model/operations';

const run = (id: string, p = EXAMPLES.find((e) => e.id === id)!.build()) => {
  const e = EXAMPLES.find((x) => x.id === id)!;
  const a = e.analysis;
  return { p, r: a.kind === 'op' ? runOperatingPoint(p) : a.kind === 'tran' ? runTransient(p, a.tstop, a.steps, undefined, a.uic) : runOperatingPoint(p) };
};

describe('theory vs simulation for the worked examples', () => {
  const ids = EXAMPLES.map((e) => e.id).filter(hasTheory);

  it('covers the DC, transient and amplifier examples', () => {
    expect(ids).toEqual(expect.arrayContaining(['ohms-law', 'series', 'parallel', 'divider', 'kirchhoff', 'led', 'rc', 'rectifier', 'bjt-switch', 'inverting-amp']));
  });

  for (const id of ['ohms-law', 'series', 'parallel', 'divider', 'kirchhoff', 'led', 'rc', 'rectifier', 'bjt-switch', 'inverting-amp'])
    it(`${id}: every row is evaluated and agrees within its stated tolerance`, () => {
      const { p, r } = run(id);
      const rows = compareTheory(id, p, r);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.agrees, `${row.label}: theory ${row.theory} vs sim ${row.simulated} (${row.differencePct.toFixed(3)} %)`).toBe(true);
      // exact formulas really agree to numerical precision
      for (const row of rows.filter((x) => x.kind === 'exact')) expect(row.differencePct).toBeLessThan(0.5);
    });

  it('the textbook numbers come out: VA = 75/11 V, Vout = 3.197 V, Av = −10', () => {
    expect(compareTheory('kirchhoff', ...Object.values(run('kirchhoff')) as [never, never])[0].theory).toBeCloseTo(75 / 11, 9);
    expect(compareTheory('divider', ...Object.values(run('divider')) as [never, never])[0].theory).toBeCloseTo(3.197, 3);
    expect(compareTheory('inverting-amp', ...Object.values(run('inverting-amp')) as [never, never])[0].theory).toBe(-10);
  });

  it('follows edited part values', () => {
    const base = EXAMPLES.find((e) => e.id === 'ohms-law')!.build();
    const r1 = Object.values(base.components).find((c) => c.ref === 'R1')!;
    const p = setProperty(base, r1.id, 'resistance', 2200);
    const { r } = run('ohms-law', p);
    const row = compareTheory('ohms-law', p, r)[0];
    expect(row.theory).toBeCloseTo(9 / 2200, 12);
    expect(row.agrees).toBe(true);
  });
});
