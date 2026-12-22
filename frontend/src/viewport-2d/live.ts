import { getDef } from '../component-library/library';
import { pinKey } from '../project-model/connectivity';
import { pinWorldPosition, wirePolyline } from '../project-model/geometry';
import type { Project, Vec2 } from '../project-model/types';
import { carriesCurrent, type FlowData } from '../simulation/flow';
import type { Palette, View2D } from './render';

/**
 * Live schematic: wires coloured by voltage, dots moving with conventional current, and light from
 * LEDs and lamps. Everything drawn comes from the solved circuit (simulation/flow.ts).
 */

export interface FlowPath {
  /** history key for the dot phase */
  key: string;
  pts: Vec2[];
  length: number;
  current: Float64Array;
}

const pathCache = new WeakMap<FlowData, { project: Project; paths: FlowPath[] }>();

/** Wires, plus the straight run through two-terminal parts and into the centre of transistors. */
export function flowPaths(p: Project, flow: FlowData): FlowPath[] {
  const hit = pathCache.get(flow);
  if (hit && hit.project === p) return hit.paths;
  const paths: FlowPath[] = [];
  const add = (key: string, pts: Vec2[], current: Float64Array | undefined) => {
    if (!current || pts.length < 2) return;
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (length > 0) paths.push({ key, pts, length, current });
  };
  for (const w of Object.values(p.wires)) add(w.id, wirePolyline(p, w), flow.wires[w.id]);
  for (const c of Object.values(p.components)) {
    const pins = getDef(c.type).pins;
    if (pins.length === 2) add(c.id, [pinWorldPosition(c, pins[0].id), pinWorldPosition(c, pins[1].id)], flow.pins[pinKey(c.id, pins[0].id)]);
    else if (['npn', 'pnp', 'nmos', 'pmos'].includes(c.type)) for (const pd of pins) add(`${c.id}:${pd.id}`, [pinWorldPosition(c, pd.id), c.position], flow.pins[pinKey(c.id, pd.id)]);
  }
  pathCache.set(flow, { project: p, paths });
  return paths;
}

/** Point at distance `s` along a polyline, with the direction of travel. */
export function alongPath(pts: Vec2[], s: number): { p: Vec2; angle: number } {
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    const dy = pts[i].y - pts[i - 1].y;
    const l = Math.hypot(dx, dy);
    if (s <= l || i === pts.length - 1) {
      const t = l > 0 ? Math.min(1, s / l) : 0;
      return { p: { x: pts[i - 1].x + dx * t, y: pts[i - 1].y + dy * t }, angle: Math.atan2(dy, dx) };
    }
    s -= l;
  }
  return { p: pts[0], angle: 0 };
}

/** Currents below this share of the largest one are drawn as "no current". */
export const VISIBLE_SHARE = 1e-4;

/** Signed dot speed, 0…1: the square root of the relative current, so small branches still move visibly. */
export function dotSpeed(i: number, max: number): number {
  if (!(max > 0)) return 0;
  const r = Math.abs(i) / max;
  return r < VISIBLE_SHARE ? 0 : Math.sign(i) * Math.max(0.06, Math.sqrt(Math.min(1, r)));
}

const rgbCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let v = rgbCache.get(hex);
  if (!v) {
    const n = /^#([0-9a-f]{6})$/i.exec(hex);
    const x = n ? parseInt(n[1], 16) : 0x808080;
    v = [(x >> 16) & 255, (x >> 8) & 255, x & 255];
    rgbCache.set(hex, v);
  }
  return v;
}
/** Blue (negative) – grey (0 V) – amber (positive); readable with the common colour-vision deficiencies. */
export function voltageColor(v: number, max: number, pal: Pick<Palette, 'muted' | 'warn' | 'select'>): string {
  const t = max > 0 ? Math.min(1, Math.abs(v) / max) : 0;
  const a = rgb(pal.muted);
  const b = rgb(v >= 0 ? pal.warn : pal.select);
  const k = Math.sqrt(t);
  return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(',')})`;
}

const LED_RGB: Record<string, string> = { red: '#ff4d4d', green: '#3ddc84', blue: '#4d8dff', yellow: '#ffd24d', white: '#f4f7ff', orange: '#ff9340', amber: '#ffb547' };

const phases = new Map<string, number>();
let lastT = 0;
/** Advance the dots; called once per animation frame while the live view is running. */
export function advanceDots(p: Project, flow: FlowData, frame: number, now: number): number {
  const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
  lastT = now;
  if (!carriesCurrent(flow)) return dt;
  for (const f of flowPaths(p, flow)) phases.set(f.key, (phases.get(f.key) ?? 0) + dt * dotSpeed(f.current[frame], flow.maxCurrent) * 70);
  if (phases.size > 20000) phases.clear();
  return dt;
}
/** Distance a dot stream has moved, in 2D pixels; the 3D view scales it to millimetres. */
export const dotPhase = (key: string): number => phases.get(key) ?? 0;
export const resetDotClock = (): void => {
  lastT = 0;
};

export function drawLive(ctx: CanvasRenderingContext2D, v: View2D, p: Project, flow: FlowData, frame: number, pal: Palette, still: boolean): void {
  const S = (q: Vec2) => ({ x: (q.x - v.cx) * v.scale + v.w / 2, y: (q.y - v.cy) * v.scale + v.h / 2 });
  if (!carriesCurrent(flow)) return;
  ctx.setLineDash([]);
  // light output, relative to 20 mA for LEDs and to the largest current in the circuit for lamps
  for (const c of Object.values(p.components)) {
    if (c.type !== 'led' && c.type !== 'lamp') continue;
    const pins = getDef(c.type).pins;
    const i = flow.pins[pinKey(c.id, pins[0].id)]?.[frame] ?? 0;
    const level = c.type === 'led' ? Math.max(0, i) / 0.02 : Math.min(1, Math.abs(i) / Math.max(flow.maxCurrent, 1e-9));
    const a = Math.min(1, Math.sqrt(Math.max(0, level)));
    if (a < 0.05) continue;
    const q = S(c.position);
    const r = 6 * v.scale;
    const [cr, cg, cb] = rgb(c.type === 'led' ? LED_RGB[String(c.properties.color)] ?? '#ffb547' : '#ffd27a');
    const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r);
    g.addColorStop(0, `rgba(${cr},${cg},${cb},${0.65 * a})`);
    g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(q.x - r, q.y - r, 2 * r, 2 * r);
  }
  const gap = Math.min(26, Math.max(11, 3 * v.scale));
  const size = Math.min(3.4, Math.max(1.6, 0.32 * v.scale));
  ctx.fillStyle = pal.ink;
  for (const f of flowPaths(p, flow)) {
    const s = dotSpeed(f.current[frame], flow.maxCurrent);
    if (s === 0) continue;
    const L = f.length * v.scale;
    const phase = still ? gap / 2 : (((phases.get(f.key) ?? 0) % gap) + gap) % gap;
    for (let d = phase; d < L; d += gap) {
      const { p: q, angle } = alongPath(f.pts, d / v.scale);
      const c = S(q);
      ctx.beginPath();
      if (still) {
        // reduced motion: arrowheads give the direction instead of movement
        const a = s > 0 ? angle : angle + Math.PI;
        const k = size * 1.7;
        ctx.moveTo(c.x + k * Math.cos(a), c.y + k * Math.sin(a));
        ctx.lineTo(c.x + k * Math.cos(a + 2.4), c.y + k * Math.sin(a + 2.4));
        ctx.lineTo(c.x + k * Math.cos(a - 2.4), c.y + k * Math.sin(a - 2.4));
      } else ctx.arc(c.x, c.y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
