import { useMemo, useState } from 'react';
import { circuitEquations, type CircuitEquations, type MethodResult } from '../calculations/circuit-equations';
import { formatSI } from '../calculations/units';
import { Dialog } from '../components/Dialog';
import { useStore } from '../state/store';

function Method({ r }: { r: MethodResult }) {
  return (
    <>
      {r.known.length > 0 && <><h4>Known at the start</h4><ul>{r.known.map((t) => <li key={t}>{t}</li>)}</ul></>}
      {r.equations.length > 0 ? (
        <>
          <h4>{r.equations.length === 1 ? 'One equation' : `${r.equations.length} equations`}</h4>
          <ol className="eq-list">
            {r.equations.map((e) => (
              <li key={e.title}>
                <span>{e.title}</span>
                <span className="mono eq">{e.symbolic}</span>
                <span className="mono eq muted">{e.numeric}</span>
              </li>
            ))}
          </ol>
        </>
      ) : <p>Nothing left to solve: the sources fix every value.</p>}
      <h4>Solution</h4>
      <ul className="eq-solution">{r.solution.map((s) => <li key={s.name} className="mono">{s.text}</li>)}</ul>
    </>
  );
}

/** Node-voltage and mesh-current equations for the circuit on screen. */
export function SolverDialog() {
  const project = useStore((s) => s.project);
  const [tab, setTab] = useState<'nodal' | 'mesh'>('nodal');
  const { res, err } = useMemo((): { res: CircuitEquations | null; err: string } => {
    try {
      return { res: circuitEquations(project), err: '' };
    } catch (e) {
      return { res: null, err: (e as Error).message };
    }
  }, [project]);
  const scale = { V: 0, A: 0 };
  for (const q of res?.rows ?? []) scale[q.unit] = Math.max(scale[q.unit], Math.abs(q.nodal));
  const worst = Math.max(0, ...(res?.rows ?? []).map((q) => Math.abs(q.nodal - q.simulator) / (scale[q.unit] || 1)));
  const cell = (v: number | null, unit: string, max: number) => (v === null ? '—' : formatSI(Math.abs(v) < 1e-9 * max ? 0 : v, unit, 5));
  return (
    <Dialog title="Solve step by step" wide>
      {err && <div className="finding st-error"><span>{err}</span></div>}
      {res && (
        <>
          <div className="seg" role="group" aria-label="Method">
            <button className={tab === 'nodal' ? 'on' : ''} aria-pressed={tab === 'nodal'} onClick={() => setTab('nodal')}>Node voltages (KCL)</button>
            <button className={tab === 'mesh' ? 'on' : ''} aria-pressed={tab === 'mesh'} onClick={() => setTab('mesh')}>Mesh currents (KVL)</button>
          </div>
          {res.assumptions.length > 0 && <details className="lesson-structure"><summary>Simplifications ({res.assumptions.length})</summary><ul>{res.assumptions.map((t) => <li key={t}>{t}</li>)}</ul></details>}
          {tab === 'nodal' ? <Method r={res.nodal} /> : res.mesh ? <Method r={res.mesh} /> : <p>There is no closed loop, so no current flows.</p>}
          <h4>Check against the simulator</h4>
          <table className="grid-table">
            <thead><tr><th>Quantity</th><th>Nodes</th><th>Meshes</th><th>Simulator</th></tr></thead>
            <tbody>
              {res.rows.map((q) => (
                <tr key={q.name}>
                  <td className="mono">{q.name}</td>
                  <td className="mono">{cell(q.nodal, q.unit, scale[q.unit])}</td>
                  <td className="mono">{cell(q.mesh, q.unit, scale[q.unit])}</td>
                  <td className="mono">{cell(q.simulator, q.unit, scale[q.unit])}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {worst > 0.01 && <div className="finding st-warning"><span>The simulated circuit differs from the hand calculation by up to {(worst * 100).toFixed(1)} %. Check for a switched contact, or a fault if this is a fault-finding challenge.</span></div>}
          <p className="note">Nodes without a probe or label are named after a pin: N_R1_2 is the node at pin 2 of R1. Resistor currents are positive from the first pin to the second. The two methods are solved separately. The simulator also includes small contact and leakage resistances, so its last digits can differ.</p>
        </>
      )}
    </Dialog>
  );
}
