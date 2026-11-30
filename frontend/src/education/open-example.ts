import { loadProject } from '../history/history';
import { store } from '../state/store';
import { runSimulation } from '../simulation/run';
import type { ExampleDef } from './examples';

/** Load an example as an editable project and run its recommended analysis. */
export function openExample(ex: ExampleDef): void {
  loadProject(ex.build(), `${ex.id}.ntcs.json`);
  const a = ex.analysis;
  store.set({ dialog: null, sim: { ...store.get().sim, analysis: a.kind, ...(a.kind === 'tran' ? { tstop: a.tstop, steps: a.steps, uic: !!a.uic } : {}), ...(a.kind === 'ac' ? { fstart: a.fstart, fstop: a.fstop, ppd: a.ppd } : {}) } });
  if (ex.type !== 'installation') setTimeout(() => runSimulation(), 50);
  else store.set({ view: { ...store.get().view, bottom: true, bottomTab: 'schedule' } });
}
