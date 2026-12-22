import type { Project } from '../project-model/types';
import { setProperty } from '../project-model/operations';
import { execute } from '../history/history';
import { log, store } from '../state/store';
import { runAC, runOperatingPoint, runTransient, type SimResult } from './simulate';
import type { SimRequest } from './worker';
import { prefersReducedMotion, setPlayback } from './playback';

let worker: Worker | null = null;
let seq = 0;
let running = 0;
/** Quiet runs are the automatic ones of the live view: no messages, and the open panel stays as it is. */
let quiet = false;
let busy = false;
let again = false;
/** The project revision the running simulation was started for. */
let runProject: Project | null = null;

function getWorker(): Worker | null {
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<{ id: number; result: SimResult }>) => {
      if (ev.data.id !== running) return; // stale result
      deliver(ev.data.result);
    };
    worker.onerror = (e) => {
      log('error', `Simulation worker error: ${e.message}`);
      worker = null;
      busy = false;
    };
    return worker;
  } catch {
    return null;
  }
}

function deliver(result: SimResult) {
  const s = store.get();
  busy = false;
  if (runProject && again) {
    // the circuit changed while this run was in progress: show this result, then solve the new one
    again = false;
    setTimeout(() => runSimulation(undefined, true), 0);
  }
  if (quiet) {
    store.set({ sim: { ...s.sim, result, forProject: runProject } });
    return;
  }
  setPlayback({ pos: 0, playing: !prefersReducedMotion() });
  store.set({ sim: { ...s.sim, result, forProject: runProject }, view: { ...s.view, bottom: true, bottomTab: 'simulation' } });
  if (!result.ok) log('error', `Simulation: ${result.error}`);
  else {
    const n = result.findings.filter((f) => f.status === 'error' || f.status === 'warning').length;
    log(n ? 'warn' : 'info', `Simulation (${result.kind}) complete${n ? ` with ${n} finding(s)` : ''}.`, n > 0);
  }
}

/** Run the configured analysis on the current project (Web Worker when available). */
export function runSimulation(statesOverride?: Record<string, boolean>, auto = false): void {
  const s = store.get();
  if (s.project.type === 'installation') {
    store.set({ view: { ...s.view, bottom: true, bottomTab: 'schedule' } });
    log('info', 'Installation projects are evaluated by the calculation engine (see Schedule).', true);
    return;
  }
  if (auto && busy) {
    again = true;
    return;
  }
  quiet = auto;
  busy = true;
  runProject = s.project;
  const req: SimRequest = {
    id: ++seq,
    project: s.project,
    analysis: s.sim.analysis,
    states: statesOverride ?? s.sim.states,
    tstop: s.sim.tstop,
    steps: s.sim.steps,
    uic: s.sim.uic,
    refine: true,
    fstart: s.sim.fstart,
    fstop: s.sim.fstop,
    ppd: s.sim.ppd,
  };
  running = req.id;
  const w = typeof Worker !== 'undefined' ? getWorker() : null;
  if (w) {
    w.postMessage(req);
    return;
  }
  const states = new Map(Object.entries(req.states));
  const r = req.analysis === 'op' ? runOperatingPoint(req.project, states) : req.analysis === 'tran' ? runTransient(req.project, req.tstop, req.steps, states, req.uic, { refine: req.refine }) : runAC(req.project, req.fstart, req.fstop, req.ppd);
  deliver(r);
}

/** Toggle an interactive element (switch, push button, forced PLC output) and re-run. */
export function toggleState(key: string, initial = false): void {
  const s = store.get();
  const result = s.sim.result;
  const base = result && result.ok && result.kind === 'op' ? result.states : s.sim.states;
  const states = { ...base, [key]: !(base[key] ?? initial) };
  store.set({ sim: { ...s.sim, states, analysis: s.sim.analysis } });
  runSimulation(states, s.view.live);
}

const OPERABLE = new Set(['switch', 'pushbutton', 'pb_no', 'pb_nc', 'estop', 'limit_switch', 'overload_nc', 'mcb']);

/** Operate a switch, push button or forced PLC output on the drawing (double-click). */
export function toggleDevice(id: string): boolean {
  const s = store.get();
  const c = s.project.components[id];
  if (!c || s.project.type === 'installation') return false;
  if (OPERABLE.has(c.type)) {
    if (s.sim.analysis === 'ac') store.set({ sim: { ...s.sim, analysis: 'op' } });
    toggleState(`sw:${id}`, Boolean(c.properties.closed ?? c.properties.pressed));
    return true;
  }
  if (c.type === 'plc_output') return execute(`Force ${c.ref}`, (p) => setProperty(p, id, 'state', !c.properties.state));
  return false;
}

/**
 * Keep the live view up to date: re-simulate shortly after the circuit changes. Starts once the
 * circuit has a source and a ground; before that there is nothing to solve.
 */
export function installLiveUpdates(): () => void {
  let last = store.get().project;
  let live = store.get().view.live;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return store.subscribe(() => {
    const s = store.get();
    if (s.project === last && s.view.live === live) return;
    last = s.project;
    live = s.view.live;
    // throttled, not debounced: the drawing follows while a slider is being dragged
    if (timer || !live || s.project.type === 'installation' || s.sim.analysis === 'ac') return;
    timer = setTimeout(() => {
      timer = null;
      const t = store.get();
      if (t.sim.forProject === t.project || !t.view.live || t.sim.analysis === 'ac') return;
      const types = Object.values(t.project.components).map((c) => c.type);
      if (types.includes('ground') && types.some((x) => ['vdc', 'vac', 'idc', 'fgen', 'plc_output'].includes(x))) runSimulation(undefined, true);
    }, 40);
  });
}
