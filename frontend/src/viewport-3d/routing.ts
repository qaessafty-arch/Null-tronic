import type { Id, Project, Vec2 } from '../project-model/types';
import { wallBoxes, wallSegments } from './walls';

export interface P3 {
  x: number;
  y: number;
  z: number;
}

/** Height of a wire on the board, and of the hop over a wire of another net (mm). */
export const WIRE_Y = 0.55;
export const HOP_Y = 2;
const HOP_HALF = 1.7;

/**
 * 3D course of each wire. Two wires of different nets that cross in the drawing do not touch: one
 * of them hops over the other, as an insulated jumper does. Wires of the same net stay flat.
 */
export function wireCourses(wires: { id: Id; net: string; pts: Vec2[] }[]): Map<Id, P3[]> {
  const out = new Map<Id, P3[]>();
  wires.forEach((w, wi) => {
    const course: P3[] = [];
    for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1];
      const b = w.pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L = Math.hypot(dx, dy);
      if (i === 1) course.push({ x: a.x, y: WIRE_Y, z: a.y });
      if (L < 1e-9) continue;
      const hops: number[] = [];
      wires.forEach((o, oi) => {
        if (oi <= wi || o.net === w.net) return; // the earlier wire hops, the later one stays down
        for (let j = 1; j < o.pts.length; j++) {
          const c = o.pts[j - 1];
          const ex = o.pts[j].x - c.x;
          const ey = o.pts[j].y - c.y;
          const det = dx * ey - dy * ex;
          if (Math.abs(det) < 1e-9) continue;
          const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / det;
          const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / det;
          if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) hops.push(t * L);
        }
      });
      hops.sort((p, q) => p - q);
      const at = (s: number, y: number) => course.push({ x: a.x + (dx * s) / L, y, z: a.y + (dy * s) / L });
      // hops closer together than one hop length are taken in a single arch
      for (let k = 0; k < hops.length; k++) {
        const from = hops[k];
        while (k + 1 < hops.length && hops[k + 1] - hops[k] < 2 * HOP_HALF) k++;
        const s0 = Math.max(0, from - HOP_HALF);
        const s1 = Math.min(L, hops[k] + HOP_HALF);
        if (s0 > 1e-6) at(s0, WIRE_Y);
        at(s0 + (from - s0) * 0.45, HOP_Y);
        at(s1 - (s1 - hops[k]) * 0.45, HOP_Y);
        if (s1 < L - 1e-6) at(s1, WIRE_Y);
      }
      course.push({ x: b.x, y: WIRE_Y, z: b.y });
    }
    out.set(w.id, course);
  });
  return out;
}

/** Devices fixed to a wall, with the distance from the wall face to the centre of their model (mm). */
export const WALL_DEPTH: Record<string, number> = { socket: 7, switch_1way: 6, db: 55, ac_unit: 100, water_heater: 245, grid_supply: 80, solar_input: 90 };

export interface Mount {
  /** Position of the model centre in plan (mm). */
  x: number;
  y: number;
  /** Rotation about the vertical that turns the front (local −Z) into the room. */
  yaw: number;
  /** Point on the wall face behind the device; its cable runs there, half sunk into the plaster. */
  wall: { x: number; y: number };
}

/**
 * On a floor plan the symbol stands beside its wall. In 3D the device is drawn on that wall: the
 * nearest one within `reach`, facing the side the symbol is on. The stored position is not changed.
 */
export function wallMounts(p: Project, reach = 700): Map<Id, Mount> {
  const out = new Map<Id, Mount>();
  const byRoom = wallSegments(Object.values(p.rooms));
  const all = [...byRoom.values()].flat();
  const walls = Object.values(p.rooms).flatMap((r) => wallBoxes(byRoom.get(r.id) ?? [], r.wallThickness, all));
  for (const c of Object.values(p.components)) {
    const depth = WALL_DEPTH[c.type];
    if (depth === undefined) continue;
    let best: { d: number; m: Mount } | null = null;
    for (const w of walls) {
      const ux = Math.cos(w.angle);
      const uy = Math.sin(w.angle);
      const rx = c.position.x - w.cx;
      const ry = c.position.y - w.cy;
      const along = rx * ux + ry * uy;
      if (Math.abs(along) > w.length / 2) continue;
      let nx = -uy;
      let ny = ux;
      let d = rx * nx + ry * ny;
      if (d < 0) {
        d = -d;
        nx = -nx;
        ny = -ny;
      }
      if (d > reach || (best && d >= best.d)) continue;
      const off = w.thickness / 2 + depth;
      best = { d, m: { x: w.cx + ux * along + nx * off, y: w.cy + uy * along + ny * off, yaw: Math.atan2(-nx, -ny), wall: { x: w.cx + ux * along + nx * (w.thickness / 2 - 4), y: w.cy + uy * along + ny * (w.thickness / 2 - 4) } } };
    }
    if (best) out.set(c.id, best.m);
  }
  return out;
}

/** Point at distance `s` along a 3D course (scaled to the course length), with the direction there. */
export function along3(pts: P3[], share: number): { p: P3; d: P3 } {
  let L = 0;
  const seg = pts.slice(1).map((q, i) => {
    const l = Math.hypot(q.x - pts[i].x, q.y - pts[i].y, q.z - pts[i].z);
    L += l;
    return l;
  });
  let s = Math.min(1, Math.max(0, share)) * L;
  for (let i = 0; i < seg.length; i++) {
    if ((s <= seg[i] && seg[i] > 0) || i === seg.length - 1) {
      const a = pts[i];
      const b = pts[i + 1];
      const l = seg[i] || 1;
      const t = Math.min(1, s / l);
      return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }, d: { x: (b.x - a.x) / l, y: (b.y - a.y) / l, z: (b.z - a.z) / l } };
    }
    s -= seg[i];
  }
  return { p: pts[0], d: { x: 1, y: 0, z: 0 } };
}
export const courseLength = (pts: P3[]): number => pts.slice(1).reduce((L, q, i) => L + Math.hypot(q.x - pts[i].x, q.y - pts[i].y, q.z - pts[i].z), 0);
