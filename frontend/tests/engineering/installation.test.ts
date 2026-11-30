import { describe, expect, it } from 'vitest';
import { adiabaticK, adiabaticKFormula, ambientFactor, calculateCircuit, calculateInstallation, groupingFactor, suggestBreaker, voltageDrop } from '../../src/calculations/installation';
import { buildBom } from '../../src/calculations/bom';
import { validateProject, overallStatus } from '../../src/calculations/validation';
import { ProjectBuilder } from '../../src/project-model/builder';
import { addCircuit, updateCircuit, updateSettings } from '../../src/project-model/operations';
import { planCircuit } from '../../src/project-model/installation';
import { sampleInstallation } from '../../src/education/examples';

function oneLoad(powerW: number, distanceMm: number, csa: number | null) {
  const b = new ProjectBuilder('installation');
  const db = b.add('db', { x: 0, y: 0 }, {}, { elevation: 2900 });
  const ld = b.add('water_heater', { x: distanceMm, y: 0 }, { power: powerW, powerFactor: 1 }, { elevation: 2900 });
  let p = b.build();
  const pc = planCircuit(p, db.id, [ld.id], { cable: { material: 'Cu', csaMm2: csa, hasNeutral: true, hasPE: true, insulation: 'PVC', installationMethod: 'B1' } });
  pc.cables.forEach((c) => (c.routeElevation = 2900));
  p = addCircuit(p, pc.circuit, pc.cables);
  return { p, circuit: p.circuits[pc.circuit.id] };
}

describe('installation calculations (independent hand calculation)', () => {
  it('voltage drop formula, single-phase, unity power factor', () => {
    // u = 2 · (1.25 · 0.017241 / 2.5) · 20 m · 8.6957 A = 2.9984 V
    const u = voltageDrop({ material: 'Cu', csaMm2: 2.5, lengthM: 20, currentA: 2000 / 230, powerFactor: 1, threePhase: false });
    expect(u).toBeCloseTo(2 * ((1.25 * 0.017241) / 2.5) * 20 * (2000 / 230), 9);
    expect(u).toBeCloseTo(2.9984, 3);
  });

  it('voltage drop includes reactance term when cos φ < 1', () => {
    const u = voltageDrop({ material: 'Cu', csaMm2: 2.5, lengthM: 30, currentA: 10, powerFactor: 0.8, threePhase: false });
    const expected = 2 * (((1.25 * 0.017241) / 2.5) * 30 * 0.8 + 0.00008 * 30 * 0.6) * 10;
    expect(u).toBeCloseTo(expected, 12);
  });

  it('circuit current, length from route, drop and suggested breaker', () => {
    const { p, circuit } = oneLoad(2000, 20000, 2.5);
    const r = calculateCircuit(p, circuit);
    expect(r.ibA).toBeCloseTo(2000 / 230, 9);
    expect(r.totalLengthM).toBeCloseTo(20, 9);
    expect(r.dropPct).toBeCloseTo((100 * 2.99837) / 230, 3);
    expect(r.breakerA).toBe(10); // smallest IEC 60898-1 rating >= 8.70 A
    expect(r.breakerSource).toBe('suggested');
    expect(r.izSource).toBe('not-evaluated');
  });

  it('vertical drops are added to cable length', () => {
    const b = new ProjectBuilder('installation');
    const db = b.add('db', { x: 0, y: 0 }, {}, { elevation: 1500 });
    const s = b.add('socket', { x: 5000, y: 0 }, {}, { elevation: 300 });
    let p = b.build();
    const pc = planCircuit(p, db.id, [s.id]);
    pc.cables[0].routeElevation = 2900;
    p = addCircuit(p, pc.circuit, pc.cables);
    const r = calculateCircuit(p, p.circuits[pc.circuit.id]);
    expect(r.totalLengthM).toBeCloseTo(5 + 1.4 + 2.6, 9);
  });

  it('suggests a larger conductor when the drop limit is exceeded', () => {
    const { p, circuit } = oneLoad(3000, 60000, null);
    const r = calculateCircuit(p, circuit);
    // 3000 W at 60 m: 2.5 mm² gives 2·0.00862·60·13.04 = 13.5 V = 5.87 % > 5 %  -> 4 mm²
    expect(r.csaMm2).toBe(4);
    expect(r.dropPct).toBeLessThanOrEqual(5);
  });

  it('reports a breaker below Ib as an error', () => {
    const { p, circuit } = oneLoad(3000, 10000, 2.5);
    const p2 = updateCircuit(p, circuit.id, { protection: { ...circuit.protection, ratingA: 10 } });
    const r = calculateCircuit(p2, p2.circuits[circuit.id]);
    expect(r.findings.find((f) => f.code === 'BREAKER_LT_IB')?.status).toBe('error');
  });

  it('uses the ampacity table only when the user provides it', () => {
    const { p, circuit } = oneLoad(3000, 10000, 1.5);
    const p2 = updateSettings(p, { ampacityTable: [{ csaMm2: 1.5, material: 'Cu', insulation: 'PVC', installationMethod: 'B1', ampacityA: 13.5, source: 'user test row' }] });
    const r = calculateCircuit(p2, p2.circuits[circuit.id]);
    expect(r.izA).toBe(13.5);
    expect(r.breakerA).toBe(16);
    expect(r.findings.find((f) => f.code === 'IN_GT_IZ')?.status).toBe('error');
  });

  it('missing PE is an error', () => {
    const { p, circuit } = oneLoad(1000, 5000, 2.5);
    const p2 = updateCircuit(p, circuit.id, { cable: { ...circuit.cable, hasPE: false } });
    expect(calculateCircuit(p2, p2.circuits[circuit.id]).findings.some((f) => f.code === 'NO_PE' && f.status === 'error')).toBe(true);
  });

  it('IEC 60898-1 breaker selection', () => {
    expect(suggestBreaker(0.5)).toBe(6);
    expect(suggestBreaker(16)).toBe(16);
    expect(suggestBreaker(16.1)).toBe(20);
    expect(suggestBreaker(200)).toBeNull();
  });

  it('sample flat: every circuit calculated, never labelled safe', () => {
    const p = sampleInstallation();
    const rep = calculateInstallation(p);
    expect(rep.circuits).toHaveLength(6);
    for (const c of rep.circuits) {
      expect(c.ibA).toBeGreaterThan(0);
      expect(c.totalLengthM).toBeGreaterThan(0);
      expect(c.findings.some((f) => f.code === 'SC_NE')).toBe(true);
    }
    const status = overallStatus(validateProject(p));
    expect(status.label.toLowerCase()).not.toContain('safe');
    const board = rep.boards[0];
    expect(board.totalDemandVA).toBeCloseTo(rep.circuits.reduce((a, c) => a + c.demandVA, 0), 6);
  });

  it('BOM counts devices and cable lengths, prices only from the table', () => {
    const p = sampleInstallation();
    const bom = buildBom(p);
    const lights = bom.lines.filter((l) => l.key.startsWith('light:')).reduce((a, l) => a + l.quantity, 0);
    expect(lights).toBe(6);
    expect(bom.lines.some((l) => l.unit === 'm' && l.quantity > 0)).toBe(true);
    expect(bom.total).toBeNull();
    const lightKey = bom.lines.find((l) => l.key.startsWith('light:'))!.key;
    const priced = buildBom(updateSettings(p, { unitPrices: { [lightKey]: 10 } }));
    expect(priced.lines.find((l) => l.key === lightKey)!.total).toBe(10 * priced.lines.find((l) => l.key === lightKey)!.quantity);
  });

  it('earth-fault loop: Zs = Ze + R1+R2 and TN disconnection condition (hand calculation)', () => {
    // 2.5 mm² / 1.5 mm² PE, 20 m: R1+R2 = 20·1.25·0.017241·(1/2.5 + 1/1.5) = 0.45976 Ω
    const { p, circuit } = oneLoad(2000, 20000, 2.5);
    let q = updateCircuit(p, circuit.id, { cable: { ...circuit.cable, peCsaMm2: 1.5 }, protection: { ...circuit.protection, ratingA: 16, curve: 'B' } });
    q = updateSettings(q, { externalLoopImpedance: 0.35, earthingSystem: 'TN-C-S' });
    const r = calculateCircuit(q, q.circuits[circuit.id]);
    const r1r2 = 20 * 1.25 * 0.017241 * (1 / 2.5 + 1 / 1.5);
    expect(r.faultLoop!.r1r2).toBeCloseTo(r1r2, 9);
    expect(r.faultLoop!.zs).toBeCloseTo(0.35 + r1r2, 9);
    expect(r.faultLoop!.ia).toBe(80); // 5 × 16 A
    expect(r.faultLoop!.maxZs).toBeCloseTo(230 / 80, 9); // 2.875 Ω
    expect(r.findings.some((f) => f.code === 'ZS_HIGH')).toBe(false);
  });

  it('long circuit on curve C fails the Zs limit', () => {
    const { p, circuit } = oneLoad(1000, 120000, 1.5);
    let q = updateCircuit(p, circuit.id, { protection: { ...circuit.protection, ratingA: 20, curve: 'C' } });
    q = updateSettings(q, { externalLoopImpedance: 0.8 });
    const r = calculateCircuit(q, q.circuits[circuit.id]);
    // Zs ≈ 0.8 + 120·1.25·0.017241·(2/1.5) = 4.25 Ω > 230/200 = 1.15 Ω
    expect(r.findings.find((f) => f.code === 'ZS_HIGH')?.status).toBe('error');
  });

  it('without Ze the disconnection check is not evaluated, never passed', () => {
    const { p, circuit } = oneLoad(1000, 10000, 2.5);
    const r = calculateCircuit(p, circuit);
    expect(r.findings.find((f) => f.code === 'ZE_NE')?.status).toBe('not-evaluated');
    expect(r.faultLoop!.zs).toBeNull();
  });

  it('TT system needs an RCD and RA·IΔn ≤ 50 V', () => {
    const { p, circuit } = oneLoad(1000, 10000, 2.5);
    const tt = updateSettings(p, { earthingSystem: 'TT' });
    expect(calculateCircuit(tt, tt.circuits[circuit.id]).findings.some((f) => f.code === 'TT_NO_RCD')).toBe(true);
    const withRcd = updateCircuit(tt, circuit.id, { protection: { kind: 'RCBO', curve: 'B', ratingA: 16, residualmA: 30 } });
    expect(calculateCircuit(withRcd, withRcd.circuits[circuit.id]).findings.some((f) => f.code === 'TT_RA_NE')).toBe(true);
  });

  it('breaking capacity below prospective fault current is an error', () => {
    const { p, circuit } = oneLoad(1000, 10000, 2.5);
    let q = updateCircuit(p, circuit.id, { protection: { ...circuit.protection, breakingCapacitykA: 6 } });
    q = updateSettings(q, { externalLoopImpedance: 0.02 }); // 230/0.02 = 11.5 kA
    expect(calculateCircuit(q, q.circuits[circuit.id]).findings.find((f) => f.code === 'ICN_LOW')?.status).toBe('error');
  });
});

describe('derating and short-circuit thermal withstand', () => {
  it('adiabatic k reproduces IEC 60364-4-43 Table 43A (115 / 143 / 76 / 94)', () => {
    expect(Math.round(adiabaticK('Cu', 'PVC'))).toBe(115);
    expect(Math.round(adiabaticK('Cu', 'XLPE'))).toBe(143);
    expect(Math.round(adiabaticK('Al', 'PVC'))).toBe(76);
    expect(Math.round(adiabaticK('Al', 'XLPE'))).toBe(94);
    // the adiabatic formula (IEC 60364-5-54 Annex A) reproduces the table within its rounding
    for (const m of ['Cu', 'Al'] as const) for (const i of ['PVC', 'XLPE'] as const) expect(Math.abs(adiabaticKFormula(m, i) - adiabaticK(m, i))).toBeLessThan(1);
  });

  it('ambient factors reproduce IEC 60364-5-52 Tables B.52.14 (air) and B.52.15 (ground)', () => {
    // air, PVC (70 °C): 10…60 °C
    expect([10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60].map((t) => ambientFactor('PVC', t, 'B1'))).toEqual([1.22, 1.17, 1.12, 1.06, 1, 0.94, 0.87, 0.79, 0.71, 0.61, 0.5]);
    // air, XLPE (90 °C)
    expect([20, 40, 50, 60].map((t) => ambientFactor('XLPE', t, 'C'))).toEqual([1.08, 0.91, 0.82, 0.71]);
    // ground (method D), reference 20 °C, PVC
    expect([10, 20, 25, 30].map((t) => ambientFactor('PVC', t, 'D1'))).toEqual([1.1, 1, 0.95, 0.89]);
    expect(ambientFactor('PVC', 75, 'B1')).toBe(0);
  });

  it('grouping factors (Table B.52.17 item 1), next larger count between rows', () => {
    expect([1, 2, 3, 4, 5, 6, 9, 20].map(groupingFactor)).toEqual([1, 0.8, 0.7, 0.65, 0.6, 0.57, 0.5, 0.38]);
    expect(groupingFactor(10)).toBe(0.45);
    expect(groupingFactor(30)).toBe(0.38);
  });

  it('derated Iz is used for In ≤ Iz: 16 A on 2.5 mm² passes alone, fails at 40 °C with 3 circuits', () => {
    const { p, circuit } = oneLoad(2000, 15000, 2.5);
    const row = { csaMm2: 2.5, material: 'Cu' as const, insulation: 'PVC' as const, installationMethod: 'B1', ampacityA: 24, source: 'user test row' };
    let q = updateSettings(p, { ampacityTable: [row] });
    q = updateCircuit(q, circuit.id, { protection: { ...q.circuits[circuit.id].protection, ratingA: 16 } });
    const alone = calculateCircuit(q, q.circuits[circuit.id]);
    expect(alone.izA).toBe(24);
    expect(alone.findings.some((f) => f.code === 'IN_GT_IZ')).toBe(false);
    const hot = updateCircuit(q, circuit.id, { cable: { ...q.circuits[circuit.id].cable, ambientC: 40, groupedCircuits: 3 } });
    const r = calculateCircuit(hot, hot.circuits[circuit.id]);
    expect(r.izA).toBeCloseTo(24 * 0.87 * 0.7, 9); // 14.6 A
    expect(r.findings.find((f) => f.code === 'IN_GT_IZ')?.status).toBe('error');
    expect(r.formulae).toContain('Iz = Iz(table) · Ca · Cg');
  });

  it('k²S² check: 1.5 mm² at a stiff supply is flagged for review with the clearing time it needs; 2.5 mm² at Ze = 1 Ω passes', () => {
    const { p, circuit } = oneLoad(1000, 10000, 1.5);
    let q = updateCircuit(p, circuit.id, { protection: { ...circuit.protection, ratingA: 10, curve: 'B' } });
    q = updateSettings(q, { externalLoopImpedance: 0.1, earthingSystem: 'TN-C-S' });
    const r = calculateCircuit(q, q.circuits[circuit.id]);
    const f = r.findings.find((x) => x.code === 'K2S2');
    expect(f?.status).toBe('review');
    // I = 2300 A; k²S² = 115²·1.5² = 29.8 kA²s → clearing within 29.8e3 / 2300² s = 5.6 ms
    const k2s2 = adiabaticK('Cu', 'PVC') ** 2 * 1.5 ** 2;
    expect(f!.message).toContain(`${((1000 * k2s2) / 2300 ** 2).toFixed(0)} ms`);
    const { p: p2, circuit: c2 } = oneLoad(1000, 10000, 2.5);
    let q2 = updateCircuit(p2, c2.id, { protection: { ...c2.protection, ratingA: 16, curve: 'B' } });
    q2 = updateSettings(q2, { externalLoopImpedance: 1.0, earthingSystem: 'TN-C-S' });
    const r2 = calculateCircuit(q2, q2.circuits[c2.id]);
    // I = 230 A ≥ Ia = 80 A; I²·0.1 = 5.29 kA²s < k²S² = 82.7 kA²s
    expect(r2.findings.some((x) => x.code === 'K2S2')).toBe(false);
    expect(r2.formulae.some((x) => x.startsWith('k²S² ≥ I²t'))).toBe(true);
  });
});
