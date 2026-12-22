import * as THREE from 'three';
import { getDef } from '../component-library/library';
import type { ComponentInstance } from '../project-model/types';
import { at, box, circle, cut, cyl, extrude, group, helix, lathe, type ModelOptions, named, palette, print, tube, upright, V } from './kit';

/** Building installation devices. Wall devices face local −Z; the origin is the centre of the device. */
export function buildInstallationModel(c: ComponentInstance, o: ModelOptions): THREE.Object3D | null {
  const pr = c.properties;
  const K = palette(o.realistic);
  const white = K.m('#f3f4f3', { rough: 0.4, coat: 0.25 });
  const grey = K.m('#c9ced4', { rough: 0.5 });
  switch (getDef(c.type).model3d) {
    case 'distribution-board': {
      const ways = Math.min(36, Math.max(1, Math.round(Number(pr.ways) || 12)));
      const perRow = 12;
      const rows = Math.ceil((ways + 2) / perRow);
      const h = Math.max(420, 180 + rows * 150);
      const g = group(box(420, h, 90, white, 0, 0, 10, 10), box(330, h - 110, 8, K.m('#dfe3e6', { rough: 0.5 }), 0, 0, -38, 4));
      // main switch (two modules wide) and one breaker per way
      for (let i = 0; i < ways + 1; i++) {
        const slot = i === 0 ? 0.5 : i + 1;
        const y = h / 2 - 130 - Math.floor(slot / perRow) * 150;
        const x = 143 - (slot % perRow) * 26;
        g.add(box(i === 0 ? 48 : 23, 78, 16, white, x, y, -48, 2), box(i === 0 ? 34 : 12, 22, 12, i === 0 ? K.red : K.black, x, y + 4, -60, 2));
      }
      for (let r = 0; r < rows; r++) g.add(box(330, 9, 6, K.steel, 0, h / 2 - 130 - r * 150, -40));
      const t = upright(print(150, 26, c.ref, { color: '#39424c' }));
      if (t) g.add(at(t, 0, h / 2 - 34, -35.6));
      return g;
    }
    case 'ceiling-light': {
      const lit = K.m('#fffaf0', { emissive: '#fff1d0', ei: 0.9, rough: 0.4 });
      return group(at(lathe([[0, 0], [150, 0], [158, 6], [158, 34], [150, 42], [0, 42]], white), 0, -2, 0), at(cyl(142, 6, lit, 'y', 48), 0, -3, 0), at(cyl(45, 60, white), 0, 70, 0));
    }
    case 'wall-switch': {
      const gangs = Math.min(4, Math.max(1, Math.round(Number(pr.gangs) || 1)));
      const g = group(box(86, 86, 9, white, 0, 0, 1.5, 4), box(62, 62, 3, grey, 0, 0, -3.5, 1));
      for (let i = 0; i < gangs; i++) {
        const w = 56 / gangs;
        const rocker = box(w - 2, 56, 7, white, -28 + w * (i + 0.5), 0, -6, 2);
        rocker.rotation.x = 0.07;
        g.add(rocker);
      }
      return g;
    }
    case 'socket': {
      const g = group(box(86, 86, 10, white, 0, 0, 2, 4));
      // recessed face with two contact holes and side earth clips
      const ring = lathe([[22, 6], [29, 6], [31, 3], [31, -3], [22, -3]], white, 'z', 40);
      g.add(at(ring, 0, 0, -6), at(cyl(22, 2, grey, 'z'), 0, 0, -3.6));
      for (const s of [-1, 1]) g.add(at(cyl(2.6, 1, K.black, 'z'), s * 9.5, 0, -5), box(5, 3, 8, K.tin, 0, s * 20, -6));
      return g;
    }
    case 'ac-unit': {
      const g = group(box(800, 280, 190, white, 0, 0, 5, 40), box(720, 34, 8, K.black, 0, -102, -90, 3));
      const flap = box(716, 40, 5, white, 0, -112, -104, 2);
      flap.rotation.x = 0.7;
      g.add(flap, box(780, 2, 2, grey, 0, 40, -91));
      for (let i = 0; i < 9; i++) g.add(box(700, 4, 6, grey, 0, 140, -40 + i * 14));
      return g;
    }
    case 'water-heater': {
      const shell: [number, number][] = [[0, -400], [90, -396], [180, -372], [222, -330], [225, -300], [225, 300], [222, 330], [180, 372], [90, 396], [0, 400]];
      const g = group(cut(lathe(shell, white, 'y', 48)));
      g.add(at(cyl(34, 10, K.black, 'z'), 0, -250, -228), at(cyl(26, 6, K.tin, 'z'), 0, -250, -236));
      const blue = K.m('#3a6fc0', { rough: 0.5 });
      g.add(tube([V(-90, -385, 0), V(-90, -520, 0)], 13, K.copper), tube([V(90, -385, 0), V(90, -520, 0)], 13, K.copper), at(cyl(19, 26, blue), -90, -440, 0), at(cyl(19, 26, K.red), 90, -440, 0));
      g.add(box(300, 30, 40, K.steel, 0, 200, 226, 4), box(300, 30, 40, K.steel, 0, -160, 226, 4));
      if (o.cutaway) {
        g.add(named(cut(at(cyl(185, 700, K.m('#8fa3b5', { metal: 0.6, rough: 0.4 })), 0, 0, 0)), 'Steel tank'));
        g.add(named(tube([V(-40, -380, 0), V(-40, -120, 0), V(40, -120, 0), V(40, -380, 0)], 12, K.copper, 38), 'Heating element'), named(at(cyl(14, 520, K.m('#cfd4d8', { metal: 0.6 })), 100, 60, 0), 'Magnesium anode'));
      }
      return g;
    }
    case 'motor': {
      const blue = K.m('#2f5f93', { metal: 0.25, rough: 0.45, coat: 0.4 });
      const g = new THREE.Group();
      const y = 118;
      g.add(at(cut(cyl(88, 230, blue, 'x', 48)), 0, y, 0));
      for (let i = 0; i < 26; i++) {
        const a = (i / 26) * Math.PI * 2;
        if (Math.sin(a) > 0.86 || Math.sin(a) < -0.86) continue;
        const f = cut(box(214, 16, 4, blue, 0, y + Math.sin(a) * 94, Math.cos(a) * 94));
        f.rotation.x = Math.PI / 2 - a;
        g.add(f);
      }
      g.add(at(cut(lathe([[14, 0], [40, 0], [44, -8], [98, -14], [100, -34], [86, -38]], blue, 'x', 48)), 152, y, 0), at(cut(lathe([[0, 0], [70, 0], [98, 14], [98, 66], [90, 66]], K.m('#2b3036', { rough: 0.55 }), 'x', 48)), -182, y, 0));
      g.add(box(90, 46, 78, blue, 20, y + 112, 0, 6), box(84, 6, 72, blue, 20, y + 138, 0, 2));
      for (const s of [-1, 1]) for (const e of [-1, 1]) g.add(box(46, 12, 40, blue, s * 78, 6, e * 76, 3), box(26, 40, 14, blue, s * 78, 28, e * 72, 2));
      const sp = new THREE.Group();
      sp.userData.spin = o.speed ?? 0;
      sp.position.set(0, y, 0);
      sp.add(at(named(cyl(13, 370, K.steel, 'x'), 'Shaft'), 22, 0, 0), box(44, 8, 8, K.m('#ff9f2e'), 184, 13, 0, 1));
      if (o.cutaway) {
        sp.add(named(at(cyl(46, 180, K.dark, 'x'), 0, 0, 0), 'Squirrel-cage rotor'));
        for (let i = 0; i < 14; i++) sp.add(at(cyl(4, 188, K.copper, 'x', 8), 0, 45 * Math.sin((i / 14) * 2 * Math.PI), 45 * Math.cos((i / 14) * 2 * Math.PI)));
        for (let i = 0; i < 6; i++) sp.add(rotX(box(16, 60, 30, K.black, -150, 46, 0, 2), (i * Math.PI) / 3));
        const stator = extrude(circle(84, 0, 0, 40), 170, K.m('#59626d', { metal: 0.7, rough: 0.5 }), [circle(50, 0, 0, 40)]);
        stator.geometry.rotateY(Math.PI / 2);
        g.add(at(named(cut(stator), 'Stator laminations'), 0, y, 0));
        for (const s of [-1, 1]) g.add(at(named(cut(helix(64, 18, 5, 6, K.copper, 'x')), 'Stator winding'), s * 98, y, 0));
      }
      g.add(sp);
      return g;
    }
    case 'appliance':
      return group(box(596, 850, 590, white, 0, 430, 0, 14), box(560, 90, 6, grey, 0, 800, -296, 4), box(540, 640, 10, K.m('#dfe3e6', { rough: 0.35, coat: 0.5 }), 0, 400, -296, 10), box(420, 16, 26, K.steel, 0, 700, -312, 6), at(cyl(20, 18, K.black, 'z'), 200, 800, -304), at(cyl(20, 18, K.black, 'z'), 130, 800, -304));
    case 'junction-box': {
      const g = group(box(100, 46, 100, grey, 0, 0, 0, 8), box(94, 6, 94, K.m('#dce0e4', { rough: 0.5 }), 0, 25, 0, 3));
      for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.add(at(cyl(13, 12, K.black, x ? 'x' : 'z'), x * 53, 0, z * 53));
      for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(at(cyl(4, 3, K.steel), x * 38, 29, z * 38));
      return g;
    }
    case 'cable-tray': {
      const l = Number(pr.length) || 3000;
      const w = Number(pr.width) || 200;
      const m = K.m('#aeb6bf', { metal: 0.8, rough: 0.35 });
      const g = group(box(l, 60, 3, m, 0, 30, w / 2), box(l, 60, 3, m, 0, 30, -w / 2), box(l, 3, 12, m, 0, 59, w / 2 - 5), box(l, 3, 12, m, 0, 59, -w / 2 + 5));
      const n = Math.min(80, Math.max(2, Math.round(l / 250)));
      for (let i = 0; i <= n; i++) g.add(box(24, 14, w, m, -l / 2 + 12 + ((l - 24) * i) / n, 7, 0));
      return g;
    }
    case 'earth-rod':
      return group(at(cyl(8, 1500, K.copper), 0, -750, 0), at(cyl(3, 40, K.copper, 'y', 16, 8), 0, -1520, 0), box(40, 30, 26, K.gold, 0, -30, 0, 4), at(cyl(5, 50, K.steel, 'x', 6), 0, -30, 14));
    case 'meter-box': {
      const g = group(box(300, 420, 150, white, 0, 0, 0, 12), box(210, 130, 6, K.black, 0, 90, -76, 4));
      const t = upright(print(180, 60, 'kWh', { color: '#8fe3c4' }));
      if (t) g.add(at(t, 0, 90, -79.4));
      g.add(box(220, 60, 8, grey, 0, -120, -76, 3));
      return g;
    }
    case 'inverter': {
      const g = group(box(480, 360, 160, white, 0, 0, 0, 16), box(140, 70, 5, K.black, 0, 60, -80, 4), at(cyl(9, 4, K.m('#46e07a', { emissive: '#46e07a', ei: 1.5 }), 'z'), 110, 60, -81));
      for (let i = 0; i < 12; i++) g.add(box(5, 300, 24, K.steel, -200 + i * 36, 0, 88));
      return g;
    }
    case 'generator': {
      const g = group(box(900, 60, 480, K.black, 0, 40, 0, 8), box(420, 340, 380, K.m('#e0a818', { rough: 0.4, coat: 0.4 }), -200, 250, 0, 20), at(cyl(160, 360, K.m('#8b949e', { metal: 0.6, rough: 0.4 }), 'x'), 220, 240, 0));
      for (let i = 0; i < 8; i++) g.add(box(6, 200, 4, K.black, -340 + i * 40, 250, -192));
      g.add(tube([V(-320, 420, 100), V(-320, 560, 100), V(-420, 600, 100)], 22, K.steel, 50), box(160, 120, 20, K.black, 220, 430, -60, 4));
      return g;
    }
    default:
      return null;
  }
}

function rotX(m: THREE.Mesh, a: number): THREE.Group {
  const g = group(m);
  g.rotation.x = a;
  return g;
}
