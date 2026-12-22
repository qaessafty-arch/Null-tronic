import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LIBRARY } from '../../src/component-library/library';
import { EXAMPLES, sampleInstallation } from '../../src/education/examples';
import { ProjectBuilder } from '../../src/project-model/builder';
import { buildNetlist } from '../../src/project-model/connectivity';
import { wirePolyline } from '../../src/project-model/geometry';
import { buildModel, capacitorCode } from '../../src/viewport-3d/models';
import { along3, courseLength, HOP_Y, WALL_DEPTH, wallMounts, WIRE_Y, wireCourses } from '../../src/viewport-3d/routing';
import { cutPlane, fitDistance, spreadLabels } from '../../src/viewport-3d/view-math';

const types = (Array.isArray(LIBRARY) ? LIBRARY : Object.values(LIBRARY)) as { type: string; model3d: string; pins: { id: string; x: number; y: number }[] }[];
const part = (type: string, props = {}) => {
  const b = new ProjectBuilder('electronic');
  const { id } = b.add(type, { x: 0, y: 0 }, props);
  return b.build().components[id];
};
const all = (o: THREE.Object3D, f: (x: THREE.Object3D) => boolean) => {
  const out: THREE.Object3D[] = [];
  o.traverse((x) => f(x) && out.push(x));
  return out;
};

describe('3D parts', () => {
  it.each(types.filter((t) => t.model3d !== 'none').map((t) => t.type))('%s: valid geometry in every look', (type) => {
    for (const realistic of [true, false]) for (const cutaway of [true, false]) {
      const m = buildModel(part(type), { realistic, cutaway, active: true, closed: true })!;
      const b = new THREE.Box3().setFromObject(m);
      expect([...b.min.toArray(), ...b.max.toArray()].every(Number.isFinite)).toBe(true);
      expect(b.isEmpty()).toBe(false);
      m.traverse((o) => {
        const p = (o as THREE.Mesh).geometry?.getAttribute('position');
        if (p) for (let i = 0; i < p.array.length; i++) if (!Number.isFinite(p.array[i])) throw new Error(`${type}: bad vertex`);
      });
    }
  });
  it.each(types.filter((t) => t.pins.length > 1 && t.model3d !== 'none').map((t) => t.type))('%s: metal reaches the board at every pin', (type) => {
    const m = buildModel(part(type), { realistic: true })!;
    m.updateMatrixWorld(true);
    const scale = type === 'motor' ? 150 : 1; // machine terminals are inside the terminal box
    const v = new THREE.Vector3();
    for (const pin of types.find((t) => t.type === type)!.pins) {
      let d = Infinity;
      m.traverse((o) => {
        const p = (o as THREE.Mesh).geometry?.getAttribute('position');
        if (p) for (let i = 0; i < p.count; i++) {
          v.fromBufferAttribute(p as THREE.BufferAttribute, i).applyMatrix4(o.matrixWorld);
          if (scale > 1 || v.y < 1.2) d = Math.min(d, Math.hypot(v.x - pin.x, v.z - pin.y));
        }
      });
      expect(d, pin.id).toBeLessThan(scale);
    }
  });
  it('the inside is built only for the cut-away view, and its parts are named', () => {
    for (const type of ['resistor', 'capacitor_polarized', 'npn', 'ic8', 'dc_motor', 'pushbutton', 'mcb', 'motor', 'water_heater']) {
      const n = (cutaway: boolean) => new Set(all(buildModel(part(type), { realistic: true, cutaway })!, (o) => !!o.userData.part).map((o) => o.userData.part)).size;
      expect(n(true), type).toBeGreaterThan(Math.max(1, n(false)));
      expect(all(buildModel(part(type), { realistic: true, cutaway: true })!, (o) => !!o.userData.cut).length, type).toBeGreaterThan(0);
    }
  });
  it('relay contact rests on NC when released and on NO when energised', () => {
    const y = (active: boolean, name: string) => {
      const m = buildModel(part('relay'), { realistic: true, active })!;
      m.updateMatrixWorld(true);
      return new THREE.Box3().setFromObject(all(m, (o) => o.name === name || o.userData.part === name)[0]);
    };
    expect(y(true, 'contact-bar').min.y - y(true, 'NO contact').max.y).toBeLessThan(0.1);
    expect(y(true, 'NC contact').min.y - y(true, 'contact-bar').max.y).toBeGreaterThan(0.5);
    expect(y(false, 'NC contact').min.y - y(false, 'contact-bar').max.y).toBeLessThan(0.1);
    expect(y(false, 'contact-bar').min.y - y(false, 'NO contact').max.y).toBeGreaterThan(0.5);
  });
  it('an operated switch changes its model', () => {
    const cap = (type: string, closed: boolean) => all(buildModel(part(type), { realistic: true, closed })!, (o) => o.name === 'button')[0].position.y;
    expect(cap('pushbutton', true)).toBeLessThan(cap('pushbutton', false));
    expect(cap('pb_nc', false)).toBeLessThan(cap('pb_nc', true)); // a break contact is open when pressed
  });
  it('capacitor marking', () => {
    expect([100e-9, 10e-12, 4.7e-9, 1e-6].map(capacitorCode)).toEqual(['104', '100', '472', '105']);
    expect(capacitorCode(123e-9)).toBeNull();
    expect(capacitorCode(1e-12)).toBeNull();
  });
});

describe('wire routing in 3D', () => {
  const cross = [
    { id: 'a', net: 'A', pts: [{ x: 0, y: 0 }, { x: 20, y: 0 }] },
    { id: 'b', net: 'B', pts: [{ x: 10, y: -10 }, { x: 10, y: 10 }] },
  ];
  it('one of two crossing wires hops, exactly at the crossing', () => {
    const c = wireCourses(cross);
    expect(Math.max(...c.get('b')!.map((p) => p.y))).toBe(WIRE_Y);
    const hop = c.get('a')!.filter((p) => p.y === HOP_Y);
    expect(hop.length).toBe(2);
    expect(hop[0].x).toBeLessThan(10);
    expect(hop[1].x).toBeGreaterThan(10);
  });
  it('wires of one net, and wires that only touch, stay flat', () => {
    const same = wireCourses(cross.map((w) => ({ ...w, net: 'A' })));
    expect([...same.values()].flat().every((p) => p.y === WIRE_Y)).toBe(true);
    const touch = wireCourses([cross[0], { id: 'b', net: 'B', pts: [{ x: 20, y: 0 }, { x: 20, y: 10 }] }]);
    expect([...touch.values()].flat().every((p) => p.y === WIRE_Y)).toBe(true);
  });
  it('courses of every example start and end where the drawing does', () => {
    for (const e of EXAMPLES) {
      const p = e.build();
      const net = buildNetlist(p).wireNet;
      const list = Object.values(p.wires).map((w) => ({ id: w.id, net: net.get(w.id) ?? '', pts: wirePolyline(p, w) }));
      const courses = wireCourses(list);
      for (const w of list) {
        const c = courses.get(w.id)!;
        expect([c[0].x, c[0].z, c[c.length - 1].x, c[c.length - 1].z]).toEqual([w.pts[0].x, w.pts[0].y, w.pts[w.pts.length - 1].x, w.pts[w.pts.length - 1].y]);
      }
    }
  });
  it('points along a course', () => {
    const pts = [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 0, z: 4 }];
    expect(courseLength(pts)).toBe(7);
    expect(along3(pts, 5 / 7).p.z).toBeCloseTo(2);
    expect(along3(pts, 1).p).toEqual({ x: 3, y: 0, z: 4 });
  });
});

describe('floor plans in 3D', () => {
  const p = sampleInstallation();
  const mounts = wallMounts(p);
  it('wall devices are drawn on the nearest wall, on their side of it, facing the room', () => {
    for (const c of Object.values(p.components)) {
      const m = mounts.get(c.id);
      expect(!!m, c.ref).toBe(WALL_DEPTH[c.type] !== undefined);
      if (!m) continue;
      const front = { x: -Math.sin(m.yaw), y: -Math.cos(m.yaw) };
      const toSymbol = { x: c.position.x - m.x, y: c.position.y - m.y };
      const across = toSymbol.x * front.x + toSymbol.y * front.y;
      expect(Math.abs(toSymbol.x * front.y - toSymbol.y * front.x), c.ref).toBeLessThan(1e-6); // moved straight to the wall
      expect(across, c.ref).toBeGreaterThan(-1); // the symbol is in front of the device
      expect(across).toBeLessThan(700);
    }
    const so1 = Object.values(p.components).find((c) => c.ref === 'SO1')!;
    expect(mounts.get(so1.id)!.x).toBeCloseTo(75 + WALL_DEPTH.socket);
  });
});

describe('camera and callouts', () => {
  it('fitDistance brings every corner into the picture, one of them to the margin', () => {
    const box = new THREE.Box3(new THREE.Vector3(-30, 0, -10), new THREE.Vector3(50, 12, 25));
    const center = box.getCenter(new THREE.Vector3());
    for (const [aspect, dir] of [[1.6, [0.1, 0.7, 0.7]], [0.5, [1, 1, 1]], [1, [0, 1, 0.0001]]] as const) {
      const d = new THREE.Vector3(...dir).normalize();
      const cam = new THREE.PerspectiveCamera(35, aspect, 0.1, 1e4);
      cam.position.copy(center).addScaledVector(d, fitDistance(box, center, d, (35 * Math.PI) / 180, aspect, 0.1));
      cam.lookAt(center);
      cam.updateMatrixWorld();
      let far = 0;
      for (let i = 0; i < 8; i++) {
        const q = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
        far = Math.max(far, Math.abs(q.x), Math.abs(q.y));
      }
      expect(far).toBeCloseTo(0.9, 3);
    }
  });
  it('the cut removes the half towards the viewer and keeps the other', () => {
    for (const yaw of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
      const pl = cutPlane(new THREE.Vector3(5, 0, 5), yaw);
      const side = Math.abs(Math.cos(yaw)) > 0.5 ? new THREE.Vector3(5, 0, 8) : new THREE.Vector3(8, 0, 5);
      expect(pl.distanceToPoint(side)).toBeLessThan(0);
      expect(pl.distanceToPoint(new THREE.Vector3(5, 3, 5))).toBeCloseTo(0);
    }
    // on a wall, the opened side is the front
    expect(cutPlane(new THREE.Vector3(), 0, new THREE.Vector3(0, 0, -1)).distanceToPoint(new THREE.Vector3(0, 0, -5))).toBeLessThan(0);
  });
  it('callouts keep their distance and order', () => {
    const y = spreadLabels([100, 101, 300, 102], 20, 50, 400);
    const s = [y[0], y[1], y[3], y[2]];
    for (let i = 1; i < 4; i++) expect(s[i] - s[i - 1]).toBeGreaterThanOrEqual(20);
    expect(Math.max(...spreadLabels([395, 398, 399], 20, 50, 400))).toBe(400);
  });
});
