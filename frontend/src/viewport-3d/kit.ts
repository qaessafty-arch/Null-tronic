import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getDef } from '../component-library/library';
import type { ComponentInstance } from '../project-model/types';

/** Building blocks for the parametric 3D parts. Units: millimetres; Y is up. */

export interface ModelOptions {
  realistic: boolean;
  /** Simulation state used for visual feedback (LED glow, coil energised). */
  active?: boolean;
  intensity?: number;
  /** Visual rotation rate of a motor shaft, rad/s (already capped for display; 0 = still). */
  speed?: number;
  /** Contact position of switches; defaults to the drawn one. */
  closed?: boolean;
  /** Add the internal construction and mark the housings that the cut-away view opens. */
  cutaway?: boolean;
}

export interface MatOptions {
  metal?: number;
  rough?: number;
  emissive?: string;
  ei?: number;
  opacity?: number;
  realistic?: boolean;
  /** Clear lacquer or glossy plastic, 0…1. */
  coat?: number;
}

const matCache = new Map<string, THREE.Material>();
export function mat(color: string | number, opts: MatOptions = {}): THREE.Material {
  const key = JSON.stringify([color, opts]);
  let m = matCache.get(key);
  if (!m) {
    const common = { color, emissive: opts.emissive ?? '#000000', emissiveIntensity: opts.ei ?? 0, transparent: opts.opacity !== undefined, opacity: opts.opacity ?? 1, depthWrite: opts.opacity === undefined || opts.opacity > 0.6 };
    if (opts.realistic === false) m = new THREE.MeshLambertMaterial(common);
    else if (opts.coat) m = new THREE.MeshPhysicalMaterial({ ...common, metalness: opts.metal ?? 0, roughness: opts.rough ?? 0.5, clearcoat: opts.coat, clearcoatRoughness: 0.15 });
    else m = new THREE.MeshStandardMaterial({ ...common, metalness: opts.metal ?? 0.05, roughness: opts.rough ?? 0.6 });
    matCache.set(key, m);
  }
  return m;
}
/** A private copy of a cached material, for parts whose look changes on every frame. Freed with the part. */
export function own<T extends THREE.Material>(m: T): T {
  const c = m.clone() as T;
  c.userData.own = true;
  return c;
}

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** The usual engineering materials, in the realistic or the simplified look. */
export function palette(realistic: boolean) {
  const m = (color: string, o: MatOptions = {}) => mat(color, { ...o, realistic });
  return {
    m,
    tin: m('#d3d7dc', { metal: 0.95, rough: 0.28 }),
    steel: m('#b4bac2', { metal: 0.9, rough: 0.35 }),
    dark: m('#7d858f', { metal: 0.85, rough: 0.45 }),
    copper: m('#d07a3e', { metal: 0.95, rough: 0.3 }),
    gold: m('#e0b354', { metal: 1, rough: 0.25 }),
    ferrite: m('#3a3d42', { rough: 0.75 }),
    epoxy: m('#1c1e22', { rough: 0.62 }),
    black: m('#24272c', { rough: 0.5 }),
    white: m('#f1f2f0', { rough: 0.45, coat: 0.3 }),
    ceramic: m('#efe9dc', { rough: 0.7 }),
    silicon: m('#5b6f94', { metal: 0.7, rough: 0.2 }),
    red: m('#c9302c', { rough: 0.42, coat: 0.5 }),
  };
}

/** Marks a housing (or a layer) that the cut-away view opens. */
export function cut<T extends THREE.Object3D>(o: T): T {
  o.traverse((x) => (x.userData.cut = true));
  return o;
}
/** Names an internal part; the name is shown beside it in the cut-away view. */
export function named<T extends THREE.Object3D>(o: T, name: string): T {
  o.userData.part = name;
  return o;
}
export function at<T extends THREE.Object3D>(o: T, x: number, y: number, z: number): T {
  o.position.set(x, y, z);
  return o;
}

/** Box with its centre at (x, y, z); `r` rounds the edges. */
export function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = h / 2, z = 0, r = 0): THREE.Mesh {
  const geo = r > 0 ? new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.01, h / 2.01, d / 2.01)) : new THREE.BoxGeometry(w, h, d);
  return at(new THREE.Mesh(geo, m), x, y, z);
}

export function cyl(r: number, len: number, m: THREE.Material, axis: 'x' | 'y' | 'z' = 'y', seg = 32, r2 = r): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(r2, r, len, seg);
  if (axis === 'x') geo.rotateZ(-Math.PI / 2);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  return new THREE.Mesh(geo, m);
}

/** Turned part: profile of [radius, height] pairs, revolved about the chosen axis. */
export function lathe(profile: [number, number][], m: THREE.Material, axis: 'x' | 'y' | 'z' = 'y', seg = 36): THREE.Mesh {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), seg);
  if (axis === 'x') geo.rotateZ(-Math.PI / 2);
  if (axis === 'z') geo.rotateX(Math.PI / 2);
  return new THREE.Mesh(geo, m);
}

/** Flat outline extruded by `depth` along z, centred on z = 0. */
export function extrude(outline: [number, number][], depth: number, m: THREE.Material, holes: [number, number][][] = [], bevel = 0): THREE.Mesh {
  const s = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  const geo = new THREE.ExtrudeGeometry(s, { depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 12 });
  geo.translate(0, 0, -depth / 2 + bevel);
  return new THREE.Mesh(geo, m);
}
export const circle = (r: number, cx = 0, cy = 0, n = 24, a0 = 0, a1 = Math.PI * 2): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });

/** Replace sharp bends of a polyline by short arcs. */
export function roundCorners(pts: THREE.Vector3[], r: number, steps = 5): THREE.Vector3[] {
  if (pts.length < 3 || r <= 0) return pts.map((p) => p.clone());
  const out = [pts[0].clone()];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1].clone().sub(pts[i]);
    const b = pts[i + 1].clone().sub(pts[i]);
    const la = a.length();
    const lb = b.length();
    if (la < 1e-6 || lb < 1e-6) continue;
    a.divideScalar(la);
    b.divideScalar(lb);
    if (a.dot(b) < -0.9999) {
      out.push(pts[i].clone());
      continue;
    }
    const k = Math.min(r, la * 0.49, lb * 0.49);
    const p0 = pts[i].clone().addScaledVector(a, k);
    const p1 = pts[i].clone().addScaledVector(b, k);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      out.push(p0.clone().multiplyScalar((1 - t) ** 2).addScaledVector(pts[i], 2 * t * (1 - t)).addScaledVector(p1, t * t));
    }
  }
  out.push(pts[pts.length - 1].clone());
  return out;
}

/** Curve through given points without resampling, so a straight run needs a single tube segment. */
class PointCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private pts: THREE.Vector3[]) {
    super();
  }
  private i(u: number) {
    return Math.min(this.pts.length - 1, Math.max(0, Math.round(u * (this.pts.length - 1))));
  }
  override getPointAt(u: number, target = new THREE.Vector3()) {
    return target.copy(this.pts[this.i(u)]);
  }
  override getPoint(u: number, target = new THREE.Vector3()) {
    return this.getPointAt(u, target);
  }
  override getTangentAt(u: number, target = new THREE.Vector3()) {
    const i = this.i(u);
    return target.copy(this.pts[Math.min(i + 1, this.pts.length - 1)]).sub(this.pts[Math.max(i - 1, 0)]).normalize();
  }
}
/** Round wire through the given points. */
export function tube(pts: THREE.Vector3[], r: number, m: THREE.Material, bend = 0, seg = 10): THREE.Mesh {
  const p = roundCorners(pts, bend).filter((q, i, a) => i === 0 || q.distanceToSquared(a[i - 1]) > 1e-10);
  if (p.length < 2) return new THREE.Mesh(new THREE.SphereGeometry(r, seg, 6), m);
  return new THREE.Mesh(new THREE.TubeGeometry(new PointCurve(p), p.length - 1, r, seg, false), m);
}
/** Helical winding about a local axis, centred on the origin. */
export function helix(r: number, len: number, turns: number, wire: number, m: THREE.Material, axis: 'x' | 'y' | 'z' = 'x'): THREE.Mesh {
  const n = Math.ceil(turns * 18);
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * turns * Math.PI * 2;
    const s = -len / 2 + (i / n) * len;
    const u = r * Math.cos(a);
    const w = r * Math.sin(a);
    return axis === 'x' ? V(s, u, w) : axis === 'y' ? V(u, s, w) : V(u, w, s);
  });
  return tube(pts, wire, m, 0, 7);
}

/** Leads from the body (at `fromY`, `spread` of the way out to the pin) down to each pin. */
export function pinLeads(c: ComponentInstance, fromY: number, realistic: boolean, spread = 0.3, r = 0.27): THREE.Mesh[] {
  const { tin } = palette(realistic);
  return getDef(c.type).pins.map((p) => tube([V(p.x * spread, fromY, p.y * spread), V(p.x * spread, Math.max(0.9, fromY * 0.45), p.y * spread), V(p.x, Math.max(0.7, fromY * 0.35), p.y), V(p.x, 0, p.y)], r, tin, 0.7));
}

export interface TextOptions {
  color?: string;
  bg?: string;
  font?: string;
  align?: 'center' | 'left';
}
/** Printed text or a small drawing on a plane facing +Y (text reads along +X). Null outside a browser. */
export function print(w: number, h: number, draw: string | ((g: CanvasRenderingContext2D, W: number, H: number) => void), o: TextOptions & { glow?: number } = {}): THREE.Mesh | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  const px = Math.min(512, Math.max(64, Math.round(Math.max(w / h, 1) * 96)));
  cv.width = px;
  cv.height = Math.max(16, Math.round((px * h) / w));
  const g = cv.getContext('2d');
  if (!g) return null;
  if (o.bg) {
    g.fillStyle = o.bg;
    g.fillRect(0, 0, cv.width, cv.height);
  }
  g.fillStyle = o.color ?? '#e8ecef';
  g.strokeStyle = g.fillStyle;
  if (typeof draw === 'string') {
    const lines = draw.split('\n');
    const longest = Math.max(...lines.map((l) => l.length), 1);
    const size = Math.min((cv.height * 0.86) / lines.length, (cv.width * 0.94) / (longest * 0.6));
    g.font = `600 ${size}px ${o.font ?? '"JetBrains Mono Variable", ui-monospace, monospace'}`;
    g.textAlign = o.align ?? 'center';
    g.textBaseline = 'middle';
    lines.forEach((l, i) => g.fillText(l, o.align === 'left' ? 2 : cv.width / 2, cv.height / 2 + (i - (lines.length - 1) / 2) * size * 1.05));
  } else draw(g, cv.width, cv.height);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map: tex, transparent: !o.bg, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  if (o.glow) {
    m.emissive.set('#ffffff');
    m.emissiveMap = tex;
    m.emissiveIntensity = o.glow;
  }
  m.userData.own = true;
  const geo = new THREE.PlaneGeometry(w, h);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, m);
  mesh.userData.decal = true;
  return mesh;
}
/** Turn a print made with {@link print} upright so that it faces −Z (wall-mounted devices) or +Z. */
export function upright(m: THREE.Mesh | null, facing: '-z' | '+z' = '-z'): THREE.Mesh | null {
  if (m) {
    m.geometry.rotateX(Math.PI / 2);
    if (facing === '-z') m.geometry.rotateY(Math.PI);
  }
  return m;
}

/** Group that ignores missing (null) children. */
export function group(...parts: (THREE.Object3D | null | undefined | false)[]): THREE.Group {
  const g = new THREE.Group();
  for (const p of parts) if (p) g.add(p);
  return g;
}

export function disposeTree(o: THREE.Object3D) {
  o.traverse((n) => {
    const m = n as THREE.Mesh;
    m.geometry?.dispose();
    // cached materials are shared and stay; private copies are freed with their part
    for (const mm of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      if (!mm.userData.own) continue;
      (mm as THREE.MeshStandardMaterial).map?.dispose();
      mm.dispose();
    }
  });
}
