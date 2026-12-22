import type { AppState } from '../state/store';

/**
 * Does the stored result describe the circuit on screen? True for the exact revision it was computed
 * from. With the live view on it also stays true for the moment between a value change and the
 * automatic re-run, as long as the wiring is unchanged, so readouts do not blink while a slider moves.
 */
export function resultIsCurrent(s: AppState): boolean {
  const a = s.sim.forProject;
  const b = s.project;
  if (!a) return false;
  if (a === b) return true;
  return s.view.live && s.sim.analysis !== 'ac' && s.sim.result?.kind === s.sim.analysis && a.wires === b.wires && a.junctions === b.junctions && Object.keys(a.components).length === Object.keys(b.components).length;
}
