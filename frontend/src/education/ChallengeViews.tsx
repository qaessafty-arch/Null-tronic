/**
 * Challenge UI: a dialog to pick a challenge, and a card at the top of the Simulation tab that stays
 * visible while the student works on the circuit (brief, hint, automatic check or fault diagnosis).
 */
import { useState } from 'react';
import { Dialog, Field } from '../components/Dialog';
import { loadProject } from '../history/history';
import { challengeDone } from './progress';
import { runSimulation } from '../simulation/run';
import { store, useStore } from '../state/store';
import { CHALLENGES, FAULT_LABEL, challengeById, checkDesign, checkFault, exampleOf, startProject, type Challenge, type CheckResult, type FaultType } from './challenges';

const FILE_PREFIX = 'challenge-';

export function openChallenge(c: Challenge): void {
  loadProject(startProject(c), `${FILE_PREFIX}${c.id}.ntcs.json`);
  const a = exampleOf(c).analysis;
  store.set({ dialog: null, view: { ...store.get().view, bottom: true, bottomTab: 'simulation', ...(c.kind === 'fault' ? { live: false } : {}) }, sim: { ...store.get().sim, analysis: a.kind, ...(a.kind === 'tran' ? { tstop: a.tstop, steps: a.steps, uic: !!a.uic } : {}) } });
  setTimeout(() => runSimulation(), 50);
}

/** The active challenge, identified by the file name it was opened under. */
export function useActiveChallenge(): Challenge | null {
  const fileName = useStore((s) => s.fileName);
  if (!fileName.startsWith(FILE_PREFIX)) return null;
  return challengeById(fileName.slice(FILE_PREFIX.length).replace(/\.ntcs\.json$/, '')) ?? null;
}

export function ChallengesDialog() {
  const [sel, setSel] = useState(CHALLENGES[0].id);
  const c = challengeById(sel)!;
  return (
    <Dialog title="Practical challenges" wide footer={<><button className="btn" onClick={() => store.set({ dialog: null })}>Close</button><button className="btn btn-primary" onClick={() => openChallenge(c)}>Start challenge</button></>}>
      <div className="examples">
        <select className="list-picker" aria-label="Challenge" value={sel} onChange={(e) => setSel(e.target.value)}>
          {CHALLENGES.map((x) => <option key={x.id} value={x.id}>{x.kind === 'fault' ? 'Fault finding' : 'Design'} — {x.title}</option>)}
        </select>
        <ul className="ex-list">
          {CHALLENGES.map((x) => (
            <li key={x.id} className={x.id === sel ? 'on' : ''}>
              <button aria-current={x.id === sel} onClick={() => setSel(x.id)} onDoubleClick={() => openChallenge(x)}>
                <b>{x.title}</b>
                <span className="muted">{x.kind === 'fault' ? 'Fault finding' : `Design · ${x.topic}`}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="ex-detail">
          <h3>{c.title}</h3>
          <p>{c.brief}</p>
          <p className="note">
            {c.kind === 'design'
              ? `Starts from the "${exampleOf(c).title}" example. Edit part values, then press Check: the circuit is simulated as it stands and compared with the target.`
              : `Starts from the "${exampleOf(c).title}" example with one hidden fault, and with the live view off so that it does not give the answer away. The labels show the nominal values. Measure with the multimeter or oscilloscope, then name the faulty part and the fault.`}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

function Result({ r }: { r: CheckResult }) {
  return (
    <ul className="challenge-result" aria-live="polite">
      {r.lines.map((l) => (
        <li key={l.text} className={l.ok ? 'st-ok' : 'st-error'}>{l.ok ? '✓' : '✗'} {l.text}</li>
      ))}
    </ul>
  );
}

export function ChallengeCard() {
  const c = useActiveChallenge();
  const project = useStore((s) => s.project);
  const [hint, setHint] = useState(false);
  const [res, setRes] = useState<CheckResult | null>(null);
  const refs = Object.values(project.components).map((x) => x.ref).filter((r) => !/^(GND|G|P|PR|L)\d/.test(r)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const [part, setPart] = useState('');
  const [type, setType] = useState<FaultType>('open');
  if (!c) return null;
  const onCheck = () => {
    const r = c.kind === 'design' ? checkDesign(c, store.get().project) : checkFault(c, part || refs[0], type);
    setRes(r);
    if (r.pass) challengeDone(c.id);
    if (c.kind === 'design') runSimulation();
  };
  return (
    <section className="challenge-card" aria-label="Challenge">
      <header>
        <b>{c.kind === 'fault' ? 'Fault finding' : 'Design challenge'}: {c.title}</b>
        <button className="btn btn-sm" onClick={() => setHint((h) => !h)} aria-expanded={hint}>{hint ? 'Hide hint' : 'Hint'}</button>
      </header>
      <p>{c.brief}</p>
      {hint && <p className="note">{c.hint}</p>}
      {c.kind === 'fault' && (
        <div className="row2">
          <Field label="Faulty part"><select value={part || refs[0]} onChange={(e) => setPart(e.target.value)}>{refs.map((r) => <option key={r}>{r}</option>)}</select></Field>
          <Field label="Fault"><select value={type} onChange={(e) => setType(e.target.value as FaultType)}>{(Object.keys(FAULT_LABEL) as FaultType[]).map((k) => <option key={k} value={k}>{FAULT_LABEL[k]}</option>)}</select></Field>
        </div>
      )}
      <div className="challenge-actions">
        <button className="btn btn-primary btn-sm" onClick={onCheck}>{c.kind === 'design' ? 'Check' : 'Submit diagnosis'}</button>
        <button className="btn btn-sm" onClick={() => { setRes(null); openChallenge(c); }}>Restart</button>
      </div>
      {res && <Result r={res} />}
      {res?.pass && c.kind === 'fault' && <p className="note">{c.explanation}</p>}
    </section>
  );
}
