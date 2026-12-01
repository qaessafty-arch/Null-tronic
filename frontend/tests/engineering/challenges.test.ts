import { describe, expect, it } from 'vitest';
import { CHALLENGES, checkDesign, checkFault, simulateFor, startProject, type DesignChallenge, type FaultChallenge } from '../../src/education/challenges';
import { runOperatingPoint, type OpResult } from '../../src/simulation/simulate';
import { buildNetlist } from '../../src/project-model/connectivity';
import type { Project } from '../../src/project-model/types';

const set = (p: Project, ref: string, key: string, v: number) => {
  const c = Object.values(p.components).find((x) => x.ref === ref)!;
  c.properties = { ...c.properties, [key]: v };
};
const design = (id: string) => CHALLENGES.find((c) => c.id === id) as DesignChallenge;
const fault = (id: string) => CHALLENGES.find((c) => c.id === id) as FaultChallenge;
const opOf = (p: Project) => runOperatingPoint(p) as OpResult;
const q = (p: Project, r: OpResult, ref: string, k: 'voltage' | 'current') => Math.abs(r.components[Object.values(p.components).find((c) => c.ref === ref)!.id][k]!);

describe('design challenges: the unedited example fails, a hand-calculated answer passes', () => {
  it('divider 3.3 V: R1 = 20 kΩ, R2 = 10 kΩ gives 3.333 V at 0.333 mA', () => {
    const c = design('divider-3v3');
    const p = startProject(c);
    expect(checkDesign(c, p).pass).toBe(false);
    set(p, 'R1', 'resistance', 20000);
    set(p, 'R2', 'resistance', 10000);
    expect(checkDesign(c, p).pass).toBe(true);
    // changing the supply instead is rejected
    const q2 = startProject(c);
    set(q2, 'V1', 'voltage', 10 * (14.7 / 4.7) * 0.33);
    expect(checkDesign(c, q2).pass).toBe(false);
  });
  it('divider 3.3 V: the right ratio with too little resistance fails the current limit', () => {
    const c = design('divider-3v3');
    const p = startProject(c);
    set(p, 'R1', 'resistance', 2000);
    set(p, 'R2', 'resistance', 1000);
    const res = checkDesign(c, p);
    expect(res.pass).toBe(false);
    expect(res.lines[1].ok).toBe(true);
    expect(res.lines[2].ok).toBe(false);
  });
  it('LED 10 mA: R1 = 680 Ω passes', () => {
    const c = design('led-10ma');
    const p = startProject(c);
    expect(checkDesign(c, p).pass).toBe(false);
    set(p, 'R1', 'resistance', 680);
    expect(checkDesign(c, p).pass).toBe(true);
  });
  it('RC 22 ms: R1 = 220 Ω with C1 = 100 µF passes', () => {
    const c = design('rc-22ms');
    const p = startProject(c);
    expect(checkDesign(c, p).pass).toBe(false);
    set(p, 'R1', 'resistance', 220);
    expect(checkDesign(c, p).pass).toBe(true);
  });
  it('gain −4.7: Rf = 47 kΩ with Rin = 10 kΩ passes', () => {
    const c = design('gain-minus-4.7');
    const p = startProject(c);
    expect(checkDesign(c, p).pass).toBe(false);
    set(p, 'R2', 'resistance', 47000);
    expect(checkDesign(c, p).pass).toBe(true);
  });
});

describe('fault-finding: the injected fault produces the symptom in the brief', () => {
  it('series, R2 open: no current and the full 12 V across R2', () => {
    const c = fault('fault-series');
    const p = startProject(c);
    const r = opOf(p);
    expect(q(p, r, 'R1', 'current')).toBeLessThan(1e-6);
    expect(q(p, r, 'R2', 'voltage')).toBeCloseTo(12, 3);
  });
  it('divider, R2 shorted: VOUT ≈ 0 V and 1 mA from the supply', () => {
    const p = startProject(fault('fault-divider'));
    const r = opOf(p);
    expect(q(p, r, 'P1', 'voltage')).toBeLessThan(1e-5);
    expect(q(p, r, 'V1', 'current')).toBeCloseTo(1e-3, 6);
  });
  it('parallel, R1 drifted ×10: total 7.2 mA instead of 18 mA', () => {
    const p = startProject(fault('fault-parallel'));
    const r = opOf(p);
    expect(q(p, r, 'AM1', 'current')).toBeCloseTo(12 / 10000 + 12 / 2000, 6);
  });
  it('LED open: no current and 9 V across the LED', () => {
    const p = startProject(fault('fault-led'));
    const r = opOf(p);
    expect(q(p, r, 'D1', 'current')).toBeLessThan(1e-6);
    expect(q(p, r, 'R1', 'voltage')).toBeLessThan(1e-4);
  });
  it('the fault is hidden from the label (nominal value kept) and the netlist is unchanged', () => {
    const c = fault('fault-parallel');
    const p = startProject(c);
    const r1 = Object.values(p.components).find((x) => x.ref === 'R1')!;
    expect(r1.properties.resistance).toBe(1000);
    expect(buildNetlist(p).nets.length).toBeGreaterThan(0);
  });
  it('answers are marked on both part and fault type', () => {
    const c = fault('fault-series');
    expect(checkFault(c, 'R2', 'open').pass).toBe(true);
    expect(checkFault(c, 'R2', 'short').pass).toBe(false);
    expect(checkFault(c, 'R1', 'open').pass).toBe(false);
  });
  it('every challenge starts and simulates', () => {
    for (const c of CHALLENGES) expect(simulateFor(c, startProject(c)).ok, c.id).toBe(true);
  });
});

import { LESSONS } from '../../src/education/lessons/lessons';
import { STRUCTURE } from '../../src/education/lessons/structure';
describe('lesson structure', () => {
  it('every lesson has objectives, prerequisites and an application', () => {
    for (const l of LESSONS) {
      const s = STRUCTURE[l.id];
      expect(s, l.id).toBeDefined();
      expect(s.objectives.length, l.id).toBeGreaterThanOrEqual(2);
      expect(s.prerequisites.length, l.id).toBeGreaterThanOrEqual(1);
      expect(s.application.length, l.id).toBeGreaterThan(10);
    }
    expect(Object.keys(STRUCTURE).sort()).toEqual(LESSONS.map((l) => l.id).sort());
  });
  it('prerequisites never point at the lesson itself', () => {
    for (const [id, s] of Object.entries(STRUCTURE)) expect(s.prerequisites).not.toContain(id);
  });
});
