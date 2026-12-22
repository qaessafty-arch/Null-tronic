import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseProgress, quizPassed } from '../../src/education/progress';
import { EXAMPLES } from '../../src/education/examples';
import { execute, loadProject, redo, undo } from '../../src/history/history';
import { pinWorldPosition } from '../../src/project-model/geometry';
import { setProperty } from '../../src/project-model/operations';
import { resultIsCurrent } from '../../src/simulation/current';
import { installLiveUpdates, toggleDevice } from '../../src/simulation/run';
import { advancePlayback, frameAt, getPlayback, PLAY_SECONDS, setPlayback } from '../../src/simulation/playback';
import { store } from '../../src/state/store';
import { alongPath, dotSpeed, flowPaths, voltageColor } from '../../src/viewport-2d/live';
import { canTune, tunePos, tuneValue } from '../../src/workspace/TuneSlider';

const part = (ref: string) => Object.values(store.get().project.components).find((c) => c.ref === ref)!;
const setR = (v: number, group?: string) => execute(`R1 = ${v}`, (p) => setProperty(p, part('R1').id, 'resistance', v), group);

beforeEach(() => {
  vi.useFakeTimers();
  store.set({ view: { ...store.get().view, live: true }, sim: { ...store.get().sim, analysis: 'op' } });
  loadProject(EXAMPLES.find((e) => e.id === 'ohms-law')!.build(), 'x');
});

describe('slider edits', () => {
  it('one drag is one undo step, the next drag another', () => {
    for (const v of [1100, 1200, 1300]) setR(v, 'a');
    setR(1400, 'b');
    expect(store.get().past).toHaveLength(2);
    undo();
    expect(part('R1').properties.resistance).toBe(1300);
    undo();
    expect(part('R1').properties.resistance).toBe(1000);
    redo();
    expect(part('R1').properties.resistance).toBe(1300);
  });
  it('spans one decade either way and round-trips', () => {
    expect(tuneValue('resistance', 1000, 0)).toBe(100);
    expect(tuneValue('resistance', 1000, 1000)).toBe(10000);
    expect(tuneValue('voltage', -5, 1000)).toBe(-50);
    expect(tuneValue('position', 0.5, 250)).toBe(0.25);
    for (const pos of [0, 130, 500, 870, 1000]) expect(Math.abs(tunePos('resistance', 4700, tuneValue('resistance', 4700, pos)) - pos)).toBeLessThanOrEqual(2);
    expect(canTune('voltage', 0)).toBe(false);
    expect(canTune('powerRating', 0.25)).toBe(false);
  });
});

describe('live updates', () => {
  it('solves again after an edit, keeps readouts meanwhile, and stops when live is off', () => {
    const stop = installLiveUpdates();
    setR(1000.5);
    vi.advanceTimersByTime(60);
    expect(resultIsCurrent(store.get())).toBe(true);
    setR(500);
    expect(store.get().sim.forProject).not.toBe(store.get().project);
    expect(resultIsCurrent(store.get())).toBe(true); // same wiring, re-run on its way
    vi.advanceTimersByTime(60);
    const r = store.get().sim.result;
    expect(store.get().sim.forProject).toBe(store.get().project);
    expect(r?.ok && r.kind === 'op' && r.flow!.maxCurrent).toBeCloseTo(9 / 500, 6);
    store.set({ view: { ...store.get().view, live: false } });
    setR(250);
    vi.advanceTimersByTime(200);
    expect(resultIsCurrent(store.get())).toBe(false);
    stop();
  });
  it('operates a switch on the drawing, starting from its drawn position', () => {
    loadProject(EXAMPLES.find((e) => e.id === 'relay')!.build(), 'x');
    const sw = Object.values(store.get().project.components).find((c) => ['switch', 'pushbutton'].includes(c.type))!;
    expect(toggleDevice(sw.id)).toBe(true);
    expect(store.get().sim.states[`sw:${sw.id}`]).toBe(!(sw.properties.closed ?? sw.properties.pressed));
    expect(toggleDevice(Object.values(store.get().project.components).find((c) => c.type === 'ground')!.id)).toBe(false);
  });
});

describe('drawing of current', () => {
  it('dots leave the + pin of the source and travel towards the load', () => {
    const stop = installLiveUpdates();
    setR(1000.5);
    vi.advanceTimersByTime(60);
    const r = store.get().sim.result;
    const flow = r?.ok && r.kind === 'op' ? r.flow! : null;
    const p = store.get().project;
    const plus = pinWorldPosition(part('V1'), '+');
    const w = flowPaths(p, flow!).find((f) => p.wires[f.key] && Math.hypot(f.pts[0].x - plus.x, f.pts[0].y - plus.y) < 1e-6)!;
    expect(dotSpeed(w.current[0], flow!.maxCurrent)).toBeGreaterThan(0.9);
    stop();
  });
  it('speed follows the square root of the current and keeps its sign', () => {
    expect(dotSpeed(-0.25, 1)).toBeCloseTo(-0.5);
    expect(dotSpeed(1e-6, 1)).toBe(0);
    expect(alongPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 15).p).toEqual({ x: 10, y: 5 });
    const pal = { muted: '#808080', warn: '#ff0000', select: '#0000ff' };
    expect(voltageColor(0, 10, pal)).toBe('rgb(128,128,128)');
    expect(voltageColor(10, 10, pal)).toBe('rgb(255,0,0)');
    expect(voltageColor(-10, 10, pal)).toBe('rgb(0,0,255)');
  });
  it('playback loops, and frames cover the whole record', () => {
    setPlayback({ pos: 0.9, playing: true, speed: 1 });
    advancePlayback(PLAY_SECONDS * 0.2);
    expect(getPlayback().pos).toBeCloseTo(0.1);
    const flow = { time: new Float64Array(101), frames: 101 } as Parameters<typeof frameAt>[0];
    expect([frameAt(flow, 0), frameAt(flow, 0.5), frameAt(flow, 1)]).toEqual([0, 50, 100]);
  });
});

describe('saved progress', () => {
  it('ignores damaged data and applies the 70 % pass mark', () => {
    expect(parseProgress('{oops').lessons).toEqual([]);
    expect(parseProgress('null').challenges).toEqual([]);
    const p = parseProgress(JSON.stringify({ lessons: ['a', 3], quizzes: { a: { best: 7, total: 10 }, b: { best: 6, total: 10 }, c: { best: 'x' } }, challenges: 'no' }));
    expect(p.lessons).toEqual(['a']);
    expect(p.challenges).toEqual([]);
    expect([quizPassed(p, 'a'), quizPassed(p, 'b'), quizPassed(p, 'c')]).toEqual([true, false, false]);
  });
});
