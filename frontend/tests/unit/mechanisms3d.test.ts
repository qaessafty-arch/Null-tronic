import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildModel } from '../../src/viewport-3d/models';
import { visualSpeed } from '../../src/viewport-3d/scene3d';
import { ProjectBuilder } from '../../src/project-model/builder';

const part = (type: string, props: Record<string, number> = {}) => {
  const b = new ProjectBuilder('electronic');
  const id = b.add(type, { x: 0, y: 0 }, props);
  return b.build().components[id.id];
};
const find = (o: THREE.Object3D, pred: (x: THREE.Object3D) => boolean) => {
  let hit: THREE.Object3D | undefined;
  o.traverse((x) => { if (!hit && pred(x)) hit = x; });
  return hit;
};

describe('3D mechanisms follow the simulation state', () => {
  it('relay armature is pulled in when energised', () => {
    const off = buildModel(part('relay'), { realistic: false, active: false })!;
    const on = buildModel(part('relay'), { realistic: false, active: true })!;
    const yOff = find(off, (x) => x.name === 'armature')!.position.y;
    const yOn = find(on, (x) => x.name === 'armature')!.position.y;
    expect(yOn).toBeLessThan(yOff);
  });
  it('DC motor shaft carries the display speed; a stopped motor does not spin', () => {
    const run = buildModel(part('dc_motor'), { realistic: false, speed: 3 })!;
    const stop = buildModel(part('dc_motor'), { realistic: false, speed: 0 })!;
    expect(find(run, (x) => x.userData.spin !== undefined)!.userData.spin).toBe(3);
    expect(find(stop, (x) => x.userData.spin !== undefined)!.userData.spin).toBe(0);
  });
  it('display speed is the true rate up to 2 rev/s and capped above, keeping the direction', () => {
    expect(visualSpeed(0)).toBe(0);
    expect(visualSpeed(5)).toBe(5);
    expect(visualSpeed(300)).toBeCloseTo(4 * Math.PI, 9);
    expect(visualSpeed(-300)).toBeCloseTo(-4 * Math.PI, 9);
  });
  it('potentiometer knob turns with the wiper; sensors build without errors', () => {
    const a = buildModel(part('potentiometer', { position: 0 }), { realistic: false })!;
    const b = buildModel(part('potentiometer', { position: 1 }), { realistic: false })!;
    const ka = find(a, (x) => x instanceof THREE.Mesh && (x as THREE.Mesh).geometry.type === 'CylinderGeometry')!;
    const kb = find(b, (x) => x instanceof THREE.Mesh && (x as THREE.Mesh).geometry.type === 'CylinderGeometry')!;
    expect(ka.rotation.y).not.toBeCloseTo(kb.rotation.y, 3);
    expect(buildModel(part('ldr'), { realistic: false })).toBeTruthy();
    expect(buildModel(part('ntc'), { realistic: false })).toBeTruthy();
  });
});
