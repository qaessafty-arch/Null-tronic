import * as THREE from 'three';

/**
 * Distance from `center` at which every corner of `box` is inside the picture, looking from the
 * direction `dir`. `margin` is the share of the half-picture left free on each side.
 */
export function fitDistance(box: THREE.Box3, center: THREE.Vector3, dir: THREE.Vector3, fovY: number, aspect: number, margin = 0.12): number {
  const f = dir.clone().normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(f);
  if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
  right.normalize();
  const up = f.clone().cross(right);
  const ty = Math.tan(fovY / 2) * (1 - margin);
  const tx = ty * aspect;
  let d = 0;
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    d = Math.max(d, p.dot(f) + Math.abs(p.dot(right)) / tx, p.dot(f) + Math.abs(p.dot(up)) / ty);
  }
  return d;
}

/**
 * Vertical plane that opens the housings of a part: it contains the part's local x axis and removes
 * the half towards the usual viewing side (+x, +z), or towards `front` for devices on a wall.
 */
export function cutPlane(center: THREE.Vector3, yaw: number, front?: THREE.Vector3): THREE.Plane {
  const n = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  if (front ? n.dot(front) < 0 : n.x * 0.4 + n.z < 0) n.negate();
  n.negate(); // a clipping plane keeps the side its normal points to
  return new THREE.Plane().setFromNormalAndCoplanarPoint(n, center);
}

/** Stack callouts without overlaps: returns y positions at least `gap` apart, as close as possible to the wanted ones. */
export function spreadLabels(ys: number[], gap: number, min: number, max: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  let prev = min - gap;
  for (const o of order) prev = o.y = Math.max(o.y, prev + gap);
  let next = max + gap;
  for (const o of [...order].reverse()) next = o.y = Math.min(o.y, next - gap);
  const out = new Array<number>(ys.length);
  order.forEach((o) => (out[o.i] = o.y));
  return out;
}
