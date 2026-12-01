/**
 * Theory vs simulation. For each worked example, the hand formulas are evaluated with the project's
 * CURRENT part values (so the comparison stays valid after a student edits the circuit) and set
 * beside the simulated value, with the difference. "exact" formulas must agree with the simulator to
 * within numerical precision; "approximation" formulas (rules of thumb such as Vf ≈ 1.9 V) are
 * expected to differ, and the table says by how much.
 */
import { formatSI } from '../calculations/units';
import type { OpResult, SimResult, TranResultView } from '../simulation/simulate';
import type { Project } from '../project-model/types';

export interface TheoryRow {
  label: string;
  formula: string;
  theory: number;
  simulated: number;
  unit: string;
  kind: 'exact' | 'approximation';
  /** |sim − theory| / |theory| */
  differencePct: number;
  /** within the tolerance expected for this kind of formula */
  agrees: boolean;
}

interface Check {
  label: string;
  unit: string;
  kind: 'exact' | 'approximation';
  /** expected agreement, % */
  tolerancePct: number;
  theory: (p: Project) => { value: number; formula: string } | null;
  simulated: (r: SimResult, p: Project) => number | null;
}

const comp = (p: Project, ref: string) => Object.values(p.components).find((c) => c.ref === ref);
const num = (p: Project, ref: string, key: string) => {
  const v = comp(p, ref)?.properties[key];
  return typeof v === 'number' ? v : NaN;
};
const op = (r: SimResult) => (r.ok && r.kind === 'op' ? (r as OpResult) : null);
const tran = (r: SimResult) => (r.ok && r.kind === 'tran' ? (r as TranResultView) : null);
const opOf = (r: SimResult, p: Project, ref: string, q: 'voltage' | 'current' | 'power') => {
  const o = op(r);
  const c = comp(p, ref);
  const v = o && c ? o.components[c.id]?.[q] : undefined;
  return v === undefined ? null : Math.abs(v);
};
const trace = (r: SimResult, name: string) => tran(r)?.traces.find((t) => t.name === name) ?? null;
const f = (v: number, u: string) => formatSI(v, u, 4);

const CHECKS: Record<string, Check[]> = {
  'ohms-law': [
    { label: 'Current', unit: 'A', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R = num(p, 'R1', 'resistance'); return { value: V / R, formula: `I = V/R = ${f(V, 'V')} / ${f(R, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'AM1', 'current') },
    { label: 'Power in R1', unit: 'W', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R = num(p, 'R1', 'resistance'); return { value: (V * V) / R, formula: `P = V²/R = ${f(V, 'V')}² / ${f(R, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'R1', 'power') },
  ],
  series: [
    { label: 'Loop current', unit: 'A', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R = num(p, 'R1', 'resistance') + num(p, 'R2', 'resistance') + num(p, 'R3', 'resistance'); return { value: V / R, formula: `I = V/(R1+R2+R3) = ${f(V, 'V')} / ${f(R, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'R1', 'current') },
    { label: 'Voltage at A', unit: 'V', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R1 = num(p, 'R1', 'resistance'); const R = R1 + num(p, 'R2', 'resistance') + num(p, 'R3', 'resistance'); return { value: V - (V / R) * R1, formula: `V(A) = V − I·R1 = ${f(V, 'V')} − ${f(V / R, 'A')}·${f(R1, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'P1', 'voltage') },
  ],
  parallel: [
    { label: 'Total current', unit: 'A', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R1 = num(p, 'R1', 'resistance'); const R2 = num(p, 'R2', 'resistance'); return { value: V / R1 + V / R2, formula: `I = V/R1 + V/R2 = ${f(V / R1, 'A')} + ${f(V / R2, 'A')}` }; }, simulated: (r, p) => opOf(r, p, 'AM1', 'current') },
  ],
  divider: [
    { label: 'Output voltage', unit: 'V', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R1 = num(p, 'R1', 'resistance'); const R2 = num(p, 'R2', 'resistance'); return { value: (V * R2) / (R1 + R2), formula: `Vout = Vin·R2/(R1+R2) = ${f(V, 'V')}·${f(R2, 'Ω')}/${f(R1 + R2, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'P1', 'voltage') },
  ],
  kirchhoff: [
    { label: 'Node voltage VA', unit: 'V', kind: 'exact', tolerancePct: 0.01, theory: (p) => { const [V1, V2] = [num(p, 'V1', 'voltage'), num(p, 'V2', 'voltage')]; const [R1, R2, R3] = ['R1', 'R2', 'R3'].map((r) => num(p, r, 'resistance')); return { value: (V1 / R1 + V2 / R2) / (1 / R1 + 1 / R2 + 1 / R3), formula: `KCL: (V1−VA)/R1 + (V2−VA)/R2 = VA/R3 ⇒ VA = (V1/R1 + V2/R2)/(1/R1 + 1/R2 + 1/R3)` }; }, simulated: (r, p) => opOf(r, p, 'P1', 'voltage') },
  ],
  led: [
    { label: 'LED current', unit: 'A', kind: 'approximation', tolerancePct: 5, theory: (p) => { const V = num(p, 'V1', 'voltage'); const R = num(p, 'R1', 'resistance'); const vf = num(p, 'D1', 'vf'); return { value: (V - vf) / R, formula: `I ≈ (Vs − Vf)/R = (${f(V, 'V')} − ${f(vf, 'V')}) / ${f(R, 'Ω')}  (Vf taken as constant)` }; }, simulated: (r, p) => opOf(r, p, 'D1', 'current') },
  ],
  rc: [
    { label: 'Capacitor voltage at t = τ', unit: 'V', kind: 'exact', tolerancePct: 0.5, theory: (p) => { const V = num(p, 'V1', 'voltage'); const tau = num(p, 'R1', 'resistance') * num(p, 'C1', 'capacitance'); return { value: V * (1 - Math.exp(-1)), formula: `vC(τ) = V·(1 − e⁻¹), τ = R·C = ${f(tau, 's')}` }; }, simulated: (r, p) => { const t = trace(r, 'V(VC)'); const tr = tran(r); if (!t || !tr) return null; const tau = num(p, 'R1', 'resistance') * num(p, 'C1', 'capacitance'); return interp(tr.time, t.values, tau); } },
  ],
  rectifier: [
    { label: 'Peak output', unit: 'V', kind: 'approximation', tolerancePct: 5, theory: (p) => { const A = num(p, 'V1', 'amplitude'); return { value: A - 0.7, formula: `Vout(peak) ≈ Vpk − 0.7 V = ${f(A, 'V')} − 0.7 V` }; }, simulated: (r) => { const t = trace(r, 'V(VOUT)'); return t ? Math.max(...Array.from(t.values.slice(Math.floor(t.values.length / 2)))) : null; } },
    { label: 'Ripple', unit: 'V', kind: 'approximation', tolerancePct: 25, theory: (p) => { const A = num(p, 'V1', 'amplitude'); const fr = num(p, 'V1', 'frequency'); const R = num(p, 'R1', 'resistance'); const C = num(p, 'C1', 'capacitance'); const I = (A - 0.7) / R; return { value: I / (fr * C), formula: `ΔV ≈ I/(f·C) = ${f(I, 'A')} / (${f(fr, 'Hz')}·${f(C, 'F')})` }; }, simulated: (r) => { const t = trace(r, 'V(VOUT)'); if (!t) return null; const last = Array.from(t.values.slice(Math.floor(t.values.length / 2))); return Math.max(...last) - Math.min(...last); } },
  ],
  'bjt-switch': [
    { label: 'Base current', unit: 'A', kind: 'approximation', tolerancePct: 5, theory: (p) => { const V = num(p, 'V2', 'voltage'); const R = num(p, 'R1', 'resistance'); return { value: (V - 0.7) / R, formula: `IB ≈ (Vin − 0.7 V)/Rb = (${f(V, 'V')} − 0.7 V) / ${f(R, 'Ω')}` }; }, simulated: (r, p) => opOf(r, p, 'R1', 'current') },
  ],
  'inverting-amp': [
    { label: 'Voltage gain', unit: '', kind: 'exact', tolerancePct: 0.5, theory: (p) => { const Rin = num(p, 'R1', 'resistance'); const Rf = num(p, 'R2', 'resistance'); return { value: -Rf / Rin, formula: `Av = −Rf/Rin = −${f(Rf, 'Ω')} / ${f(Rin, 'Ω')}` }; }, simulated: (r) => { const vi = trace(r, 'V(VIN)'); const vo = trace(r, 'V(VOUT)'); if (!vi || !vo) return null; const i = vi.values.reduce((b, v, k, a) => (Math.abs(v) > Math.abs(a[b]) ? k : b), 0); return vo.values[i] / vi.values[i]; } },
  ],
};

function interp(x: ArrayLike<number>, y: ArrayLike<number>, at: number): number | null {
  for (let i = 1; i < x.length; i++)
    if (x[i] >= at) {
      const k = (at - x[i - 1]) / (x[i] - x[i - 1]);
      return y[i - 1] + k * (y[i] - y[i - 1]);
    }
  return null;
}

export const hasTheory = (exampleId: string) => !!CHECKS[exampleId];

/** Rows for an example's current project and simulation result (rows that cannot be evaluated are left out). */
export function compareTheory(exampleId: string, project: Project, result: SimResult): TheoryRow[] {
  const rows: TheoryRow[] = [];
  for (const c of CHECKS[exampleId] ?? []) {
    const t = c.theory(project);
    const s = c.simulated(result, project);
    if (!t || s === null || !Number.isFinite(t.value) || !Number.isFinite(s)) continue;
    const diff = Math.abs(t.value) > 0 ? (100 * Math.abs(s - t.value)) / Math.abs(t.value) : Math.abs(s) * 100;
    rows.push({ label: c.label, formula: t.formula, theory: t.value, simulated: s, unit: c.unit, kind: c.kind, differencePct: diff, agrees: diff <= c.tolerancePct });
  }
  return rows;
}
