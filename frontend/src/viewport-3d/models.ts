import * as THREE from 'three';
import { getDef } from '../component-library/library';
import { formatSI } from '../calculations/units';
import type { ComponentInstance } from '../project-model/types';
import { at, box, circle, cut, cyl, extrude, group, helix, lathe, mat, type ModelOptions, named, own, palette, pinLeads, print, tube, V } from './kit';
import { buildInstallationModel } from './models-installation';

export { mat, type ModelOptions } from './kit';

/**
 * Parametric 3D component models. Local frame: X = symbol x, Z = symbol y (2D y-down), Y = up.
 * Lead tips / terminals are placed exactly at the library pin coordinates, so 3D connections
 * coincide with the 2D schematic pins. Units: millimetres.
 *
 * Housings are typical shapes and the internal parts show the principle of construction; they are
 * not manufacturer drawings. userData used by the scene: `cut` (opened by the cut-away view),
 * `part` (name of an internal part), `spin` (turning shaft), `light` (LED or lamp), `path` (course
 * of the current through a two-terminal part), `decal` (print, left out of STL and OBJ).
 */

/** A spinning part: the scene rotates objects carrying userData.spin (rad/s) about their local x axis. */
function spinner(o: ModelOptions): THREE.Group {
  const g = new THREE.Group();
  g.userData.spin = o.speed ?? 0;
  return g;
}

const RES_COLORS = ['#111111', '#7a4a1f', '#d42a2a', '#ef7c1a', '#f2d21b', '#2e9b3d', '#2a5bd4', '#7b3fbf', '#888888', '#f2f2f2'];

/** IEC 60062 four-band colour code (2 significant digits + multiplier + tolerance). */
export function resistorBands(ohms: number, tolerance: number): string[] {
  if (!(ohms > 0)) return ['#111111', '#111111', '#111111', '#c9a227'];
  const exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / Math.pow(10, exp));
  let e = exp;
  if (digits >= 100) {
    digits = Math.round(digits / 10);
    e += 1;
  }
  const d1 = Math.floor(digits / 10);
  const d2 = digits % 10;
  const mult = e === -1 ? '#c9a227' : e === -2 ? '#c0c0c0' : RES_COLORS[Math.min(Math.max(e, 0), 9)];
  const tol = tolerance <= 1 ? RES_COLORS[1] : tolerance <= 2 ? RES_COLORS[2] : tolerance <= 5 ? '#c9a227' : '#c0c0c0';
  return [RES_COLORS[d1], RES_COLORS[d2], mult, tol];
}

/** Three-digit capacitor marking (two digits and the number of zeros, in pF); null when it cannot be written that way. */
export function capacitorCode(farads: number): string | null {
  const pf = farads * 1e12;
  if (!(pf >= 10)) return null;
  const e = Math.floor(Math.log10(pf) + 1e-9) - 1;
  const d = pf / 10 ** e;
  if (Math.abs(d - Math.round(d)) > 1e-6 || e > 9) return null;
  return `${Math.round(d)}${e}`;
}

const LED_COLORS: Record<string, string> = { red: '#ff3b30', green: '#34c759', blue: '#2f7dff', yellow: '#ffd60a', white: '#f4f4f4' };
const LAMP_COLORS: Record<string, string> = { green: '#34c759', red: '#ff3b30', amber: '#ff9f0a', white: '#f4f4f4', blue: '#2f7dff' };

/** Course of the current through an axial part lying at height h. */
const axialPath = (c: ComponentInstance, h: number) => {
  const [a, b] = getDef(c.type).pins;
  return [V(a.x, 0.5, a.y), V(a.x * 0.98, h, a.y), V(b.x * 0.98, h, b.y), V(b.x, 0.5, b.y)];
};

function axialLeads(c: ComponentInstance, h: number, halfLen: number, R: boolean): THREE.Mesh[] {
  const { tin } = palette(R);
  return getDef(c.type).pins.map((p) => tube([V(Math.sign(p.x) * halfLen * 0.9, h, 0), V(p.x, h, p.y), V(p.x, 0, p.y)], 0.28, tin, 0.9));
}

/** Small instrument or control housing around the origin, with leads to its pins. */
function housing(c: ComponentInstance, o: ModelOptions, color: string, w: number, h: number, d: number): THREE.Group {
  const K = palette(o.realistic);
  const g = group(cut(box(w, h, d, K.m(color, { rough: 0.5, coat: 0.25 }), 0, h / 2 + 0.3, 0, 0.6)));
  pinLeads(c, 0.8, o.realistic, 0.45).forEach((l) => g.add(l));
  return g;
}

/** Contact pair with a moving bridge along z; closed = the bridge touches both contacts. */
function contactPair(o: ModelOptions, y: number, reach: number, closed: boolean, axis: 'x' | 'z'): THREE.Group {
  const K = palette(o.realistic);
  const P = (s: number, yy: number) => (axis === 'x' ? V(s, yy, 0) : V(0, yy, s));
  const g = new THREE.Group();
  for (const s of [-1, 1]) {
    g.add(named(tube([P(s * reach, 0.6), P(s * reach, y - 0.35), P(s * reach * 0.45, y - 0.35)], 0.3, K.copper, 0.4), 'Fixed contact'));
    const tip = cyl(0.55, 0.35, K.tin);
    tip.position.copy(P(s * reach * 0.45, y - 0.1));
    g.add(tip);
  }
  const L = reach * 1.25;
  const bridge = axis === 'x' ? box(L, 0.35, 1.3, K.copper) : box(1.3, 0.35, L, K.copper);
  bridge.position.set(0, closed ? y + 0.25 : y + 1.35, 0);
  g.add(named(bridge, 'Moving contact bridge'));
  return g;
}

function dip(c: ComponentInstance, o: ModelOptions, label: string): THREE.Group {
  const K = palette(o.realistic);
  const pins = getDef(c.type).pins;
  const xs = pins.map((p) => p.x);
  const zs = pins.map((p) => p.y);
  const w = Math.max(Math.max(...xs) - Math.min(...xs) - 3.2, 6);
  const d = Math.max(...zs) - Math.min(...zs) + 3.4;
  const zc = (Math.max(...zs) + Math.min(...zs)) / 2;
  const g = new THREE.Group();
  const trap: [number, number][] = [[-w / 2 + 0.35, 0], [w / 2 - 0.35, 0], [w / 2, 1.6], [w / 2 - 0.35, 3.3], [-w / 2 + 0.35, 3.3], [-w / 2, 1.6]];
  const body = cut(extrude(trap, d, K.epoxy, [], 0.12));
  body.position.set(0, 0.9, zc);
  g.add(body);
  const notch = cyl(0.9, 0.12, K.black);
  notch.position.set(0, 4.2, zc - d / 2 + 1.1);
  const dot = cyl(0.45, 0.1, K.dark);
  dot.position.set(-w / 2 + 1.3, 4.22, zc - d / 2 + 1.3);
  g.add(notch, dot);
  // the print runs along the long side, as on a real package
  const along = d > w;
  const text = print(along ? d * 0.7 : w * 0.76, 1.9, label, { color: '#c9ced4' });
  if (text) {
    text.position.set(0, 4.24, zc + (along ? 0 : 0.7));
    if (along) text.rotation.y = -Math.PI / 2;
    g.add(text);
  }
  for (const p of pins) {
    const s = Math.sign(p.x) || 1;
    const edge = (s * w) / 2;
    g.add(box(Math.abs(p.x - edge) + 0.4, 0.28, 1.2, K.tin, (p.x + edge) / 2, 2.4, p.y), box(0.28, 1.2, 1.2, K.tin, p.x, 1.85, p.y), box(0.28, 1.4, 0.55, K.tin, p.x, 0.65, p.y));
    if (o.cutaway) {
      g.add(named(box(Math.abs(edge) - 2.4, 0.22, 0.7, K.copper, (edge + s * 2.4) / 2, 2.4, p.y), 'Lead frame'));
      g.add(named(tube([V(s * 2.6, 2.55, p.y), V(s * 1.8, 3.4, p.y * 0.7 + zc * 0.3), V(s * 1.1, 2.75, p.y * 0.4 + zc * 0.6)], 0.09, K.gold, 1), 'Bond wire'));
    }
  }
  if (o.cutaway) g.add(named(box(3.2, 0.35, Math.min(d - 1.6, 3.6), K.silicon, 0, 2.55, zc, 0), 'Silicon chip'), box(4, 0.22, Math.min(d - 1, 4.4), K.copper, 0, 2.3, zc));
  return g;
}

function resistor(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const h = 2;
  const g = new THREE.Group();
  const prof: [number, number][] = [[0, -3.3], [0.9, -3.25], [1.3, -2.9], [1.36, -2.3], [1.2, -1.75], [1.08, -1.4], [1.08, 1.4], [1.2, 1.75], [1.36, 2.3], [1.3, 2.9], [0.9, 3.25], [0, 3.3]];
  g.add(at(cut(lathe(prof, K.m('#dcc59b', { rough: 0.55, coat: 0.4 }), 'x')), 0, h, 0));
  resistorBands(Number(c.properties.resistance), Number(c.properties.tolerance ?? 5)).forEach((col, i) => {
    const x = [-2.35, -0.95, 0.05, 2.35][i];
    const r = i === 0 || i === 3 ? 1.375 : 1.095;
    g.add(at(cut(cyl(r, i === 0 || i === 3 ? 0.55 : 0.5, K.m(col, { rough: 0.5, metal: col === '#c9a227' || col === '#c0c0c0' ? 0.7 : 0.05 }), 'x')), x, h, 0));
  });
  axialLeads(c, h, 3.2, o.realistic).forEach((l) => g.add(l));
  if (o.cutaway) {
    g.add(at(named(cyl(0.72, 5.4, K.ceramic, 'x'), 'Ceramic core'), 0, h, 0));
    g.add(at(named(helix(0.78, 4.2, 6, 0.13, K.m('#5a4632', { rough: 0.4, metal: 0.5 })), 'Resistive film, cut as a helix'), 0, h, 0));
    for (const s of [-1, 1]) g.add(at(named(cyl(0.95, 0.9, K.steel, 'x'), 'End cap'), s * 2.6, h, 0));
  }
  g.userData.path = axialPath(c, h);
  return g;
}

function diode(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const h = 1.8;
  const glass = c.type === 'zener' || c.properties.model === '1N4148';
  const g = new THREE.Group();
  const body = glass ? K.m('#c8622d', { rough: 0.12, opacity: 0.62, coat: 0.8 }) : K.epoxy;
  g.add(at(cut(lathe([[0, -2.3], [0.8, -2.25], [1.1, -1.9], [1.1, 1.9], [0.8, 2.25], [0, 2.3]], body, 'x')), 0, h, 0));
  g.add(at(cut(cyl(1.12, 0.6, K.m(glass ? '#17181a' : '#cfd3d8', { rough: 0.5 }), 'x')), 1.35, h, 0));
  axialLeads(c, h, 2.2, o.realistic).forEach((l) => g.add(l));
  if (o.cutaway || glass) {
    g.add(at(named(cyl(0.6, 1.5, K.steel, 'x'), 'Anode plug'), -1.05, h, 0), at(named(cyl(0.6, 1.5, K.steel, 'x'), 'Cathode plug'), 1.05, h, 0));
    g.add(at(named(cyl(0.72, 0.36, K.silicon, 'x'), 'Silicon p–n junction'), 0, h, 0));
  }
  g.userData.path = axialPath(c, h);
  return g;
}

function electrolytic(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const C = Number(c.properties.capacitance) || 1e-4;
  const r = Math.min(4.6, Math.max(2.3, 2 + Math.log10(C / 1e-6 + 1) * 0.75));
  const h = r * 2.3;
  const y0 = 0.7;
  const g = new THREE.Group();
  const sleeve: [number, number][] = [[r * 0.82, 0], [r * 0.97, 0.12], [r, 0.45], [r, h * 0.13], [r * 0.93, h * 0.17], [r * 0.93, h * 0.2], [r, h * 0.25], [r, h - 0.4], [r * 0.95, h - 0.08], [r * 0.84, h]];
  g.add(at(cut(lathe(sleeve, K.m('#1c3568', { rough: 0.35, coat: 0.6 }))), 0, y0, 0));
  // polarity stripe on the side of the negative lead (+x)
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.008, r * 1.008, h * 0.68, 16, 1, true, Math.PI / 2 - 0.42, 0.84), K.m('#d5dbe4', { rough: 0.45 }));
  g.add(at(cut(stripe), 0, y0 + h * 0.6, 0));
  for (const k of [0.42, 0.6, 0.78]) g.add(cut(box(0.08, 0.35, r * 0.4, K.black, r * 1.008, y0 + h * k, 0)));
  const top = at(cut(cyl(r * 0.85, 0.15, K.m('#c3c9d1', { metal: 0.85, rough: 0.35 }))), 0, y0 + h - 0.05, 0);
  g.add(top, cut(box(r * 1.3, 0.03, 0.14, K.dark, 0, y0 + h + 0.04, 0)), cut(box(0.14, 0.03, r * 1.3, K.dark, 0, y0 + h + 0.04, 0)));
  pinLeads(c, y0 + 0.2, o.realistic, Math.min(0.3, (r * 0.5) / 5)).forEach((l) => g.add(l));
  if (o.cutaway) {
    const foil = K.m('#d9dee5', { metal: 0.9, rough: 0.35 });
    const paper = K.m('#c9a56a', { rough: 0.9 });
    const n = 5;
    for (let i = 0; i < n; i++) {
      const rr = r * (0.86 - (i * 0.62) / n);
      const layer = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, h * 0.7, 32, 1, true), i % 2 ? paper : foil);
      g.add(at(named(cut(layer), i % 2 ? 'Paper with electrolyte' : 'Aluminium foil (rolled)'), 0, y0 + h * 0.56, 0));
    }
    g.add(at(named(cut(cyl(r * 0.9, h * 0.14, K.black)), 'Rubber seal'), 0, y0 + h * 0.1, 0));
  }
  g.userData.path = [V(-5, 0.5, 0), V(-r * 0.4, 1, 0), V(-r * 0.4, y0 + h * 0.5, 0), V(r * 0.4, y0 + h * 0.5, 0), V(r * 0.4, 1, 0), V(5, 0.5, 0)];
  return g;
}

function ceramicCapacitor(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(2.7, 36, 20);
  geo.scale(1, 1, 0.34);
  g.add(at(cut(new THREE.Mesh(geo, K.m('#d98a32', { rough: 0.4, coat: 0.5 }))), 0, 4.3, 0));
  const code = capacitorCode(Number(c.properties.capacitance));
  const t = code && print(2.2, 1.1, code, { color: '#3b2410' });
  if (t) {
    t.geometry.rotateX(Math.PI / 2);
    g.add(cut(at(t, 0, 4.5, 0.93)));
  }
  pinLeads(c, 3, o.realistic, 0.26).forEach((l) => g.add(l));
  if (o.cutaway) {
    g.add(at(named(cyl(2, 0.5, K.ceramic, 'z'), 'Ceramic dielectric'), 0, 4.3, 0));
    for (const s of [-1, 1]) g.add(at(named(cyl(1.75, 0.1, K.tin, 'z'), 'Metal electrode'), 0, 4.3, s * 0.32));
  }
  g.userData.path = [V(-5, 0.5, 0), V(-1.3, 1.4, 0), V(-1.3, 4.3, 0), V(1.3, 4.3, 0), V(1.3, 1.4, 0), V(5, 0.5, 0)];
  return g;
}

function inductor(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const h = 2.5;
  const g = new THREE.Group();
  g.add(at(named(lathe([[0, -3.6], [2, -3.6], [2.05, -3.45], [2.05, -2.9], [1.25, -2.7], [1.25, 2.7], [2.05, 2.9], [2.05, 3.45], [2, 3.6], [0, 3.6]], K.ferrite, 'x'), 'Ferrite core'), 0, h, 0));
  g.add(at(named(helix(1.52, 5, 14, 0.2, K.copper), 'Enamelled copper winding'), 0, h, 0));
  axialLeads(c, h, 3.7, o.realistic).forEach((l) => g.add(l));
  g.userData.path = axialPath(c, h);
  return g;
}

function battery(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const [plus, minus] = getDef(c.type).pins;
  g.add(cut(box(7.4, 6.2, 7.4, K.m('#20242a', { rough: 0.4, coat: 0.6 }), 0, 3.4, 0, 0.7)));
  g.add(cut(box(7.44, 3, 7.44, K.m('#d9862b', { rough: 0.32, metal: 0.45, coat: 0.7 }), 0, 7.7, 0, 0.6)));
  g.add(cut(box(6.6, 0.3, 6.6, K.black, 0, 9.25, 0)));
  const label = print(6.4, 2, formatSI(Number(c.properties.voltage), 'V'), { color: '#f4f6f8' });
  if (label) {
    label.geometry.rotateX(Math.PI / 2);
    g.add(cut(at(label, 0, 3.6, 3.72)));
  }
  const plusSign = print(1.6, 1.6, '+', { color: '#ff7a6e' });
  const minusSign = print(1.6, 1.6, '−', { color: '#c9d2dc' });
  if (plusSign && minusSign) g.add(at(plusSign, 2.3, 9.42, -1.9), at(minusSign, 2.3, 9.42, 1.9));
  g.add(at(cyl(1, 1, K.steel, 'y', 24), 0, 9.9, -1.9), at(cyl(1.35, 1, K.steel, 'y', 6), 0, 9.9, 1.9));
  g.add(tube([V(0, 10.3, -1.9), V(0, 11.4, -2.4), V(0, 11, plus.y - 0.6), V(0, 3, plus.y - 0.4), V(plus.x, 0, plus.y)], 0.42, K.red, 1.4));
  g.add(tube([V(0, 10.3, 1.9), V(0, 11.4, 2.4), V(0, 11, minus.y + 0.6), V(0, 3, minus.y + 0.4), V(minus.x, 0, minus.y)], 0.42, K.black, 1.4));
  if (o.cutaway) for (const x of [-1.75, 1.75]) for (const z of [-1.75, 1.75]) g.add(named(group(at(cyl(1.6, 6.8, K.m('#8d99a8', { metal: 0.6, rough: 0.4 })), x, 4.4, z), at(cyl(0.5, 0.5, K.steel), x, 8, z)), 'Cells in series'));
  g.userData.path = [V(0, 0.5, -5), V(0, 4.5, -3.4), V(0, 4.5, 3.4), V(0, 0.5, 5)];
  return g;
}

/** Bench source: the screen shows the set waveform and values. */
function source(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const pr = c.properties;
  const g = new THREE.Group();
  g.add(cut(box(9.4, 5.4, 7, K.m('#d6dbe1', { rough: 0.5, coat: 0.2 }), 0, 3, 0, 0.8)), box(9.6, 0.7, 7.2, K.black, 0, 0.5, 0, 0.3));
  const wave = c.type === 'idc' ? 'dc' : c.type === 'fgen' ? String(pr.waveform) : 'sine';
  const text = c.type === 'idc' ? formatSI(Number(pr.current), 'A') : `${formatSI(Number(pr.amplitude), 'V')} ${formatSI(Number(pr.frequency), 'Hz')}`;
  const screen = print(8, 3.4, (x, W, H) => {
    x.lineWidth = H * 0.05;
    x.beginPath();
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2;
      const f = t % 1;
      const y = wave === 'sine' ? Math.sin(2 * Math.PI * t) : wave === 'triangle' ? (f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4) : wave === 'dc' ? 0 : f < Number(pr.duty ?? 50) / 100 ? 1 : wave === 'pulse' ? 0 : -1;
      x.lineTo(W * (0.08 + (0.84 * i) / n), H * (0.34 - 0.22 * y));
    }
    x.stroke();
    x.font = `600 ${H * 0.25}px "JetBrains Mono Variable", monospace`;
    x.textAlign = 'center';
    x.fillText(text, W / 2, H * 0.9);
  }, { color: '#58e0b0', bg: '#0c1512', glow: 0.9 });
  if (screen) g.add(at(screen, 0, 5.74, -1.2));
  for (const x of [-2.8, 0, 2.8]) g.add(at(cyl(0.7, 0.8, K.black), x, 6, 2.2));
  const [a, b] = getDef(c.type).pins;
  for (const [p, m] of [[a, K.red], [b, K.black]] as const) {
    const s = Math.sign(p.y);
    g.add(at(cyl(0.75, 1.1, m, 'z'), 0, 2.4, s * 3.9), tube([V(0, 2.4, s * 4.2), V(0, 2.4, p.y), V(p.x, 0, p.y)], 0.3, K.tin, 0.6));
  }
  return g;
}

function led(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const color = LED_COLORS[String(c.properties.color)] ?? '#ff3b30';
  const glow = o.active ? Math.min(2.5, 0.4 + (o.intensity ?? 1) * 1.5) : 0;
  const lens = own(K.m(color, { rough: 0.08, opacity: 0.62, emissive: color, ei: glow, coat: 1 }));
  const y0 = 2.4;
  const dome: [number, number][] = [[0, 0], [2.95, 0], [2.95, 0.9], [2.5, 1], [2.5, 5.2]];
  for (let i = 1; i <= 10; i++) dome.push([2.5 * Math.cos((i * Math.PI) / 20), 5.2 + 2.5 * Math.sin((i * Math.PI) / 20)]);
  const g = new THREE.Group();
  const shell = at(cut(lathe(dome, lens)), 0, y0, 0);
  shell.renderOrder = 2;
  g.add(shell);
  const die = own(K.m(color, { rough: 0.4, emissive: color, ei: glow * 2 }));
  // anode post (−x) and cathode anvil with the reflector cup (+x)
  g.add(named(box(0.7, 3.4, 0.5, K.steel, -0.95, y0 + 1.9, 0), 'Anode post'), named(box(1.5, 3, 0.5, K.steel, 0.75, y0 + 1.7, 0), 'Cathode'));
  g.add(at(named(lathe([[0.25, 0], [0.45, 0], [0.95, 0.7], [0.85, 0.72], [0.4, 0.12], [0, 0.12]], K.tin), 'Reflector cup'), 0.6, y0 + 3.2, 0));
  g.add(named(box(0.45, 0.3, 0.45, die, 0.6, y0 + 3.5, 0), 'Light-emitting chip'));
  g.add(named(tube([V(-0.95, y0 + 3.6, 0), V(-0.4, y0 + 4.5, 0), V(0.6, y0 + 3.65, 0)], 0.06, K.gold, 0.8), 'Bond wire'));
  pinLeads(c, y0 + 0.3, o.realistic, 0.22).forEach((l) => g.add(l));
  g.userData.light = { kind: 'led', color, materials: [lens, die], y: y0 + 4.5, radius: 9 };
  g.userData.path = [V(-5, 0.5, 0), V(-1, 1.2, 0), V(-0.95, y0 + 3.5, 0), V(0.6, y0 + 3.6, 0), V(1, 1.2, 0), V(5, 0.5, 0)];
  return g;
}

function transistor92(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  // D-shaped body: flat face towards +z
  const flat = Math.asin(1.5 / 2.4);
  const outline = circle(2.4, 0, 0, 28, flat, -Math.PI - flat);
  const body = extrude(outline, 4.8, K.epoxy, [], 0.12);
  body.geometry.rotateX(Math.PI / 2);
  g.add(at(cut(body), 0, 5.4, 0));
  const text = print(3, 1.2, c.type.toUpperCase(), { color: '#c9ced4' });
  if (text) {
    text.geometry.rotateX(Math.PI / 2);
    g.add(cut(at(text, 0, 5.8, 1.53)));
  }
  pinLeads(c, 3.2, o.realistic, 0.22).forEach((l) => g.add(l));
  if (o.cutaway) {
    g.add(named(box(1.7, 2.2, 0.35, K.copper, 0, 4.6, -0.3), 'Collector plate'), named(box(0.9, 0.9, 0.25, K.silicon, 0, 5, -0.05), 'Silicon chip (base, emitter, collector)'));
    for (const s of [-1, 1]) g.add(named(tube([V(s * 0.3, 5.2, 0.05), V(s * 0.9, 5.9, 0.2), V(s * 1.3, 4, 0)], 0.06, K.gold, 0.5), 'Bond wire'), box(0.45, 1.6, 0.35, K.copper, s * 1.35, 3.7, -0.1));
  }
  return g;
}

function to220(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const tab = extrude([[-5, 0], [5, 0], [5, 14], [4.2, 15], [-4.2, 15], [-5, 14]], 1.2, K.tin, [circle(1.8, 0, 11.8)], 0.1);
  g.add(at(tab, 0, 3.6, -1.5), at(cut(extrude([[-5, 0], [5, 0], [5, 8.6], [4.6, 9], [-4.6, 9], [-5, 8.6]], 3.2, K.epoxy, [], 0.2)), 0, 3.4, 0.3));
  const t = print(7, 2, c.type.toUpperCase(), { color: '#c9ced4' });
  if (t) {
    t.geometry.rotateX(Math.PI / 2);
    g.add(cut(at(t, 0, 8.6, 1.95)));
  }
  pinLeads(c, 3.8, o.realistic, 0.4, 0.38).forEach((l) => g.add(l));
  if (o.cutaway) {
    g.add(named(box(4, 4, 0.35, K.silicon, 0, 8.6, -0.7), 'Silicon chip on the drain tab'));
    for (const s of [-1, 1]) g.add(named(tube([V(s * 0.8, 8, -0.4), V(s * 1.6, 7, 0.5), V(s * 2, 5, -0.2)], 0.14, K.tin, 0.8), 'Bond wire'));
  }
  return g;
}

function relay(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const R = o.realistic;
  const on = !!o.active;
  const g = new THREE.Group();
  g.add(box(15, 1.4, 17, K.m('#23272d', { rough: 0.6 }), 1, 1, 0, 0.4));
  const clear = cut(box(14.4, 12.6, 16.4, mat('#a9cdf5', { rough: 0.05, opacity: 0.16, coat: 1, realistic: R }), 1, 7.9, 0, 0.8));
  clear.renderOrder = 3;
  g.add(clear);
  // electromagnet
  const x = -2.6;
  g.add(at(named(cyl(1.3, 8, K.steel), 'Iron core'), x, 5.6, 0), at(named(helix(2.6, 5.4, 15, 0.22, K.copper, 'y'), 'Coil'), x, 5, 0), at(cyl(2.4, 5.8, K.m('#a8552a', { metal: 0.6, rough: 0.45 })), x, 5, 0));
  for (const y of [2, 8]) g.add(at(cyl(3.1, 0.4, K.white), x, y, 0));
  g.add(named(box(0.7, 9.4, 5, K.steel, x - 3.7, 6.4, 0), 'Yoke'));
  // armature: hinged on the yoke, pulled onto the core when the coil is energised
  const drop = on ? 0 : 1.1;
  const arm = named(box(7.4, 0.55, 4.6, K.steel, x + 0.2, 10 + drop * 0.6, 0), 'Armature');
  arm.name = 'armature';
  arm.rotation.z = on ? 0 : 0.13;
  const bar = named(box(6, 0.4, 2, K.copper, 4.4, 10 + drop, 0), 'Moving contact (COM)');
  bar.name = 'contact-bar';
  g.add(arm, bar, box(1.6, 0.9, 3, K.white, 1.4, 10 + drop * 0.9, 0));
  const tipY = (y: number, z: number, name: string) => named(group(at(cyl(0.7, 0.4, K.gold), 6.6, y, z)), name);
  g.add(tipY(9.6, 0, 'NO contact'), tipY(11.55, 0, 'NC contact'));
  g.add(tube([V(2.5, 0.9, -7.5), V(4.4, 5, -4.6), V(6.6, 9.3, 0)], 0.3, K.copper, 1.6), tube([V(7.5, 0.9, -7.5), V(7.5, 11.8, -4), V(6.6, 11.8, 0)], 0.3, K.copper, 1.6), tube([V(5, 0.9, 7.5), V(4.4, 6, 4.5), V(3.4, 10 + drop, 0.8)], 0.28, K.copper, 1.6));
  for (const p of getDef(c.type).pins) g.add(at(cyl(0.35, 1.8, K.tin), p.x, 0.7, p.y));
  g.add(at(cyl(0.6, 0.35, on ? K.m('#ffd60a', { emissive: '#ffc400', ei: 3 }) : K.m('#6b5a12')), x + 0.2, 1.9, 6.4));
  return g;
}

function contactor(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const dy = o.active ? 0 : 1.1;
  g.add(cut(box(9, 8.4, 7.2, K.m('#dfe3e7', { rough: 0.55 }), 0, 4.6, 0, 0.5)), cut(box(9.1, 1.6, 7.3, K.m('#3a4048', { rough: 0.6 }), 0, 1.4, 0, 0.3)));
  const arm = named(box(5, 0.7, 2.8, K.steel, 0, 8.6 + dy, 0, 0.1), 'Armature');
  arm.name = 'armature';
  const bar = named(box(0.7, 1.7, 3.2, K.copper, 2.6, 9.2 + dy, 0), 'Contact carrier');
  bar.name = 'contact-bar';
  g.add(arm, bar);
  if (o.cutaway) g.add(at(named(helix(2.3, 3.4, 10, 0.25, K.copper, 'y'), 'Coil'), 0, 4.4, 0), at(named(cyl(1.3, 5.6, K.steel), 'Iron core'), 0, 4.6, 0), named(box(7, 1, 3, K.steel, 0, 1.7, 0), 'Magnet yoke'));
  if (o.active) g.add(at(cyl(0.55, 0.3, K.m('#ffd60a', { emissive: '#ffc400', ei: 3 })), -3.2, 8.95, 2.4));
  pinLeads(c, 0.8, o.realistic, 0.6).forEach((l) => g.add(l));
  return g;
}

function transformer(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const sheet = K.m('#69727d', { metal: 0.75, rough: 0.45 });
  // laminated ring core standing on the board
  for (let i = 0; i < 9; i++) g.add(at(named(extrude([[-5.2, 0], [5.2, 0], [5.2, 10.4], [-5.2, 10.4]], 0.34, i % 2 ? sheet : K.dark, [[[-2.6, 2.4], [2.6, 2.4], [2.6, 8], [-2.6, 8]]]), 'Laminated iron core'), 0, 0.8, (i - 4) * 0.4));
  const ratio = Math.min(6, Math.max(1 / 6, Math.abs(Number(c.properties.ratio)) || 1));
  const nP = ratio >= 1 ? 12 : Math.max(2, Math.round(12 * ratio));
  const nS = ratio >= 1 ? Math.max(2, Math.round(12 / ratio)) : 12;
  for (const [x, n, name, m] of [[-3.9, nP, 'Primary winding', K.copper], [3.9, nS, 'Secondary winding', K.m('#b8432f', { metal: 0.7, rough: 0.35 })]] as const) {
    g.add(at(cyl(2.35, 5.2, K.m('#e8dcc0', { rough: 0.8 })), x, 6, 0), at(named(helix(2.6, 4.6, n, n > 8 ? 0.19 : 0.3, m, 'y'), name), x, 6, 0));
  }
  for (const p of getDef(c.type).pins) g.add(tube([V(Math.sign(p.x) * 3.9, p.y < 0 ? 8.2 : 3.8, Math.sign(p.y) * 2.6), V(p.x, p.y < 0 ? 6 : 3, p.y), V(p.x, 0, p.y)], 0.27, K.copper, 1));
  g.add(box(11.4, 0.6, 5, K.black, 0, 0.5, 0, 0.2));
  return g;
}

function dcMotor(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  const h = 7.6;
  const can = K.m('#c3c9d0', { metal: 0.85, rough: 0.32 });
  g.add(at(cut(lathe([[2, -8.6], [6.4, -8.6], [6.8, -8.2], [6.8, 7.4], [6.2, 8], [2.2, 8], [2.2, 9.4], [0.7, 9.4]], can, 'x', 48)), 0, h, 0));
  g.add(at(cut(cyl(6.6, 0.6, K.black, 'x')), -8.7, h, 0));
  g.add(cut(box(12, 1, 9, K.black, 0, 0.6, 0, 0.3)), cut(box(9, 1.6, 6, K.black, 0, 1.4, 0, 0.3)));
  const sp = spinner(o);
  sp.position.set(0, h, 0);
  sp.add(at(named(cyl(0.7, 21, K.steel, 'x'), 'Shaft'), 3.5, 0, 0));
  // flag on the shaft makes the rotation visible
  sp.add(at(cyl(2.4, 0.9, K.m('#e8eaec', { rough: 0.5 }), 'x'), 13, 0, 0), box(0.95, 2.1, 0.8, K.m('#ff9f2e', { rough: 0.5 }), 13.02, 1.3, 0));
  if (o.cutaway) {
    for (let i = 0; i < 3; i++) {
      const pole = named(group(box(9, 2.6, 1.6, K.dark, 0, 2.2, 0), box(9, 0.6, 4.2, K.dark, 0, 4, 0, 0.2)), 'Rotor');
      const coil = named(new THREE.Group(), 'Rotor winding');
      for (let k = 0; k < 5; k++) coil.add(tube([V(-4.9, 1.6 + k * 0.42, -1.1), V(4.9, 1.6 + k * 0.42, -1.1), V(4.9, 1.6 + k * 0.42, 1.1), V(-4.9, 1.6 + k * 0.42, 1.1), V(-4.9, 1.6 + k * 0.42, -1.1)], 0.2, K.copper, 0.5, 6));
      const arm = group(pole, coil);
      arm.rotation.x = (i * 2 * Math.PI) / 3;
      sp.add(arm);
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 1.8, 10, 1, false, (i * 2 * Math.PI) / 3 + 0.12, (2 * Math.PI) / 3 - 0.24), K.copper);
      seg.geometry.rotateZ(-Math.PI / 2);
      sp.add(at(named(seg, 'Commutator'), -6.6, 0, 0));
    }
    for (const s of [-1, 1]) {
      const mag = new THREE.Mesh(new THREE.CylinderGeometry(6.1, 6.1, 11, 24, 1, true, (s > 0 ? 0 : Math.PI) - 1, 2), s > 0 ? K.m('#b8392f') : K.m('#2f5fb8'));
      mag.geometry.rotateZ(-Math.PI / 2);
      g.add(at(named(cut(mag), s > 0 ? 'Permanent magnet (N)' : 'Permanent magnet (S)'), 0, h, 0));
      g.add(named(box(1.2, 1, 1.4, K.black, -6.6, h, s * 2.2), 'Carbon brush'));
    }
  }
  g.add(sp);
  const [a, b] = getDef(c.type).pins;
  for (const [p, m] of [[a, K.red], [b, K.black]] as const) g.add(tube([V(-9, h, Math.sign(p.y) * 3), V(-10.4, h * 0.6, p.y), V(-6, 1, p.y * 1.35), V(p.x, 0, p.y)], 0.36, m, 1.6));
  return g;
}

function potentiometer(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  // the knob turns with the wiper position (270° travel)
  const angle = (0.5 - Math.min(1, Math.max(0, Number(c.properties.position) || 0))) * 1.5 * Math.PI;
  const knob = lathe([[0, 0], [2.6, 0], [2.6, 0.5], [2.3, 0.8], [2.1, 3.6], [1.8, 3.9], [0, 3.9]], K.m('#2a2f36', { rough: 0.5, coat: 0.3 }));
  knob.name = 'knob';
  knob.position.y = 6.2;
  knob.rotation.y = angle;
  knob.add(box(0.35, 0.12, 2, K.white, 0, 3.95, -1));
  for (let i = 0; i < 14; i++) knob.add(box(0.22, 2.8, 0.3, K.black, 2.25 * Math.cos((i * Math.PI) / 7), 2.1, 2.25 * Math.sin((i * Math.PI) / 7)));
  g.add(knob, at(cut(cyl(4.1, 3, K.m('#b7bdc5', { metal: 0.8, rough: 0.35 }))), 0, 2.4, 0), at(cyl(1.6, 2.6, K.gold), 0, 5, 0), at(cyl(2.4, 0.5, K.steel, 'y', 6), 0, 4.3, 0));
  if (o.cutaway) {
    const track = circle(3.1, 0, 0, 30, -Math.PI * 1.25, Math.PI * 0.25).map(([x, z]) => V(x, 2.6, z));
    g.add(named(tube(track, 0.4, K.m('#17181a', { rough: 0.9 })), 'Carbon track'));
    const w = named(box(0.6, 0.3, 3.1, K.copper, 0, 0, -1.55), 'Wiper');
    const arm = group(w);
    arm.position.y = 3.05;
    arm.rotation.y = angle;
    g.add(arm);
  }
  pinLeads(c, 1.4, o.realistic, 0.7).forEach((l) => g.add(l));
  return g;
}

function ldr(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const zig: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) for (const s of i % 2 ? [1, -1] : [-1, 1]) zig.push(V(s * Math.sqrt(Math.max(0.2, 4 - (i * 0.42 - 1.68) ** 2)) * 0.8, 4.05, i * 0.42 - 1.68));
  const g = group(at(cyl(2.6, 1.4, K.m('#e7dfcf', { rough: 0.6 })), 0, 3.2, 0), named(tube(zig, 0.13, K.m('#b5472a', { rough: 0.5 }), 0.15, 6), 'Light-sensitive CdS track'), at(cyl(2.45, 0.06, mat('#ffffff', { rough: 0.05, opacity: 0.18, coat: 1, realistic: o.realistic })), 0, 4.25, 0));
  pinLeads(c, 2.6, o.realistic, 0.24).forEach((l) => g.add(l));
  return g;
}

function ntc(c: ComponentInstance, o: ModelOptions): THREE.Group {
  const K = palette(o.realistic);
  const bead = lathe([[0, -2.1], [0.6, -1.9], [1.5, -0.9], [1.8, 0], [1.5, 1], [0.8, 1.6], [0, 1.8]], K.m('#23303a', { rough: 0.3, coat: 0.8 }));
  const g = group(at(cut(bead), 0, 4, 0));
  if (o.cutaway) g.add(at(named(cyl(1.15, 0.7, K.m('#6a5d4e', { rough: 0.8 }), 'z'), 'Metal-oxide ceramic'), 0, 4, 0));
  pinLeads(c, 3, o.realistic, 0.14).forEach((l) => g.add(l));
  return g;
}

function toggle(c: ComponentInstance, o: ModelOptions, closed: boolean): THREE.Group {
  const K = palette(o.realistic);
  const g = group(cut(box(8.2, 5, 5, K.m('#2b4f86', { rough: 0.5 }), 0, 2.9, 0, 0.4)), box(8.4, 0.5, 5.2, K.steel, 0, 5.5, 0, 0.1));
  g.add(at(cyl(1.6, 1.8, K.tin), 0, 6.5, 0), at(cyl(2.1, 0.6, K.steel, 'y', 6), 0, 6.1, 0));
  const lever = group(at(lathe([[0, 0], [0.55, 0], [0.75, 4.6], [0.95, 5.4], [0.7, 6], [0, 6.1]], K.tin), 0, 0, 0));
  lever.position.y = 7;
  lever.rotation.z = closed ? -0.4 : 0.4;
  g.add(lever);
  const on = print(1.7, 0.9, 'ON', { color: '#1a1d21' });
  if (on) g.add(at(on, 3, 5.77, 1.6));
  if (o.cutaway) {
    for (const s of [-1, 1]) g.add(named(box(1.4, 0.4, 1.8, K.copper, s * 3, 1.4, 0), 'Fixed contact'));
    // rocker: rests on both contacts when closed, on one of them when open
    const blade = named(box(6.8, 0.35, 1.5, K.copper), 'Moving contact');
    blade.position.set(0, closed ? 1.8 : 2.45, 0);
    blade.rotation.z = closed ? 0 : 0.2;
    g.add(blade, at(cyl(0.5, 2.6, K.white), 0, 3.4, 0));
  }
  pinLeads(c, 0.9, o.realistic, 0.75, 0.32).forEach((l) => g.add(l));
  g.userData.path = [V(-5, 0.5, 0), V(-3, 1.8, 0), V(3, 1.8, 0), V(5, 0.5, 0)];
  return g;
}

function pushButton(c: ComponentInstance, o: ModelOptions, closed: boolean): THREE.Group {
  const K = palette(o.realistic);
  const pins = getDef(c.type).pins;
  const axis = pins[0].x ? 'x' : 'z';
  const nc = c.type === 'pb_nc';
  const pressed = nc ? !closed : closed;
  const col = nc ? '#cf3d38' : '#2fa35a';
  const g = group(cut(box(6.6, 3.4, 6.6, K.m('#2a2e34', { rough: 0.55 }), 0, 2.1, 0, 0.4)), box(6.4, 0.35, 6.4, K.steel, 0, 3.95, 0, 0.1));
  const cap = at(lathe([[0, 0], [2.1, 0], [2.1, 2], [1.9, 2.3], [0, 2.45]], K.m(col, { rough: 0.4, coat: 0.6 })), 0, pressed ? 3.4 : 4.4, 0);
  cap.name = 'button';
  g.add(cap, at(lathe([[2.25, 0], [2.7, 0], [2.7, 0.5], [2.25, 0.5]], K.tin), 0, 4.1, 0));
  if (o.cutaway) g.add(contactPair(o, 1.5, 3, closed, axis), at(named(helix(0.7, 1.4, 4, 0.1, K.steel, 'y'), 'Return spring'), 0, 3.2, 0));
  pinLeads(c, 0.8, o.realistic, 0.62).forEach((l) => g.add(l));
  g.userData.path = axis === 'x' ? [V(-5, 0.5, 0), V(-3, 1.6, 0), V(3, 1.6, 0), V(5, 0.5, 0)] : [V(0, 0.5, -5), V(0, 1.6, -3), V(0, 1.6, 3), V(0, 0.5, 5)];
  return g;
}

function mcb(c: ComponentInstance, o: ModelOptions, closed: boolean): THREE.Group {
  const K = palette(o.realistic);
  const g = new THREE.Group();
  // stepped DIN-rail profile, seen from the side
  const prof: [number, number][] = [[-4.4, 0], [4.4, 0], [4.4, 7], [2.3, 7], [2.3, 9.6], [-2.3, 9.6], [-2.3, 7], [-4.4, 7]];
  const body = extrude(prof, 5.2, K.m('#eef0f0', { rough: 0.5, coat: 0.2 }), [], 0.15);
  body.geometry.rotateY(Math.PI / 2);
  g.add(at(cut(body), 0, 0.4, 0));
  const tog = box(1.7, 2.6, 1.3, K.m(closed ? '#2e9b3d' : '#1d2126', { rough: 0.45, coat: 0.4 }), 0, 10.6, closed ? -0.7 : 0.7, 0.3);
  tog.rotation.x = closed ? -0.45 : 0.45;
  g.add(tog);
  for (const s of [-1, 1]) g.add(at(cyl(0.8, 0.3, K.steel), 0, 7.6, s * 3.4));
  if (o.cutaway) {
    g.add(at(named(helix(1, 2.6, 6, 0.22, K.copper, 'z'), 'Magnetic trip coil'), 0, 5.4, -2.2), named(box(1.2, 3.6, 0.3, K.m('#c98b4a', { metal: 0.8, rough: 0.35 }), 0, 4.4, 2.6), 'Bimetal strip (thermal trip)'));
    for (let i = 0; i < 6; i++) g.add(named(box(2.6, 0.16, 2, K.steel, 0, 1.2 + i * 0.4, 0.3), 'Arc chute'));
    g.add(named(box(0.8, 0.4, 2, K.copper, 0, closed ? 4.2 : 5, 0.6), 'Moving contact'));
  }
  pinLeads(c, 1.2, o.realistic, 0.86).forEach((l) => g.add(l));
  return g;
}

export function buildModel(c: ComponentInstance, o: ModelOptions): THREE.Object3D | null {
  const def = getDef(c.type);
  const pr = c.properties;
  const R = o.realistic;
  const K = palette(R);
  const closed = o.closed ?? Boolean(pr.closed ?? pr.pressed);
  switch (def.model3d) {
    case 'none':
      return null;
    case 'axial-resistor':
      return resistor(c, o);
    case 'axial-diode':
      return diode(c, o);
    case 'inductor':
      return inductor(c, o);
    case 'ceramic-capacitor':
      return ceramicCapacitor(c, o);
    case 'electrolytic-capacitor':
      return electrolytic(c, o);
    case 'battery':
      return battery(c, o);
    case 'source-box':
      return source(c, o);
    case 'led':
      return led(c, o);
    case 'to92':
      return transistor92(c, o);
    case 'to220':
      return to220(c, o);
    case 'dip8':
    case 'dip14':
    case 'dip28':
      return dip(c, o, String(pr.part ?? (c.type === 'opamp' ? 'OP-AMP' : c.type.startsWith('gate_') ? c.type.slice(5).toUpperCase() : c.ref)));
    case 'toggle-switch':
      return toggle(c, o, closed);
    case 'pushbutton':
      return pushButton(c, o, closed);
    case 'relay':
      return relay(c, o);
    case 'contactor':
      return contactor(c, o);
    case 'transformer':
      return transformer(c, o);
    case 'ground-post': {
      const g = group(at(lathe([[0, 0], [1.5, 0], [1.5, 0.5], [0.8, 0.8], [0.8, 2.6], [1.3, 2.8], [1.3, 3.8], [1, 4.1], [0, 4.1]], K.tin), 0, 0, 0));
      [3.2, 2, 0.9].forEach((w, i) => g.add(box(w, 0.08, 0.32, K.white, 0, 0.08, 2.4 + i * 0.75)));
      return g;
    }
    case 'terminal-block': {
      const green = K.m('#2f8f4a', { rough: 0.5, coat: 0.3 });
      return group(box(5, 5.6, 5.4, green, 0, 3, 0, 0.4), at(cyl(1.4, 0.5, K.steel), 0, 5.7, 0), box(2.4, 0.14, 0.4, K.black, 0, 5.98, 0), box(2.6, 1.8, 0.3, K.black, 0, 2, 2.65), at(cyl(0.35, 1.4, K.tin), 0, 0.5, 0));
    }
    case 'header2': {
      const g = group(box(2.5, 2.5, 5.2, K.black, -5, 1.4, 0, 0.15));
      for (const p of def.pins) g.add(box(0.64, 9, 0.64, K.gold, p.x, 4.4, p.y, 0.1));
      return g;
    }
    case 'probe': {
      if (c.type === 'ammeter') {
        const g = group(at(cyl(3.3, 2.4, K.black), 0, 1.6, 0), at(cyl(3.05, 0.1, K.white), 0, 2.85, 0));
        const face = print(2.6, 2.6, 'A', { color: '#1a1d21' });
        if (face) g.add(at(face, 0, 2.93, 0));
        pinLeads(c, 1, R, 0.62).forEach((l) => g.add(l));
        g.userData.path = [V(-5, 0.5, 0), V(5, 0.5, 0)];
        return g;
      }
      // test probe: metal tip exactly on the pin, handle leaning back
      const g = group(at(lathe([[0, 0], [0.12, 0.1], [0.35, 1.6], [0.35, 3], [0.9, 3.1], [0.95, 4], [0.75, 4.6], [0.85, 10], [0.6, 10.6], [0, 10.7]], K.red), 0, 0, 0), at(lathe([[0, 0], [0.14, 0.1], [0.38, 1.6], [0.38, 3.05]], K.tin), 0, 0, 0));
      g.rotation.set(-0.35, 0, -0.35);
      return group(g);
    }
    case 'dc-motor':
      return dcMotor(c, o);
    case 'potentiometer':
      return potentiometer(c, o);
    case 'ldr':
      return ldr(c, o);
    case 'ntc':
      return ntc(c, o);
    // ----- control panel devices -----
    case 'estop': {
      const g = housing(c, o, '#f0c419', 7.4, 5, 7.4);
      g.add(at(cyl(1.7, 1.6, K.dark), 0, 5.9, 0), at(lathe([[0, 0], [2.4, 0], [3.3, 0.6], [3.4, 1.3], [2.9, 2], [1.6, 2.4], [0, 2.5]], K.red), 0, 6.1, 0));
      if (o.cutaway) g.add(contactPair(o, 2.2, 3, true, 'z'));
      return g;
    }
    case 'pilot-lamp': {
      const col = LAMP_COLORS[String(pr.color)] ?? '#34c759';
      const g = housing(c, o, '#2c3036', 6.2, 3.8, 6.2);
      const lens = own(K.m(col, { rough: 0.15, emissive: col, ei: o.active ? 2 : 0, opacity: 0.8, coat: 1 }));
      const dome = at(lathe([[0, 0], [2.2, 0], [2.2, 1.6], [1.9, 2.5], [1.1, 3.1], [0, 3.3]], lens), 0, 4.5, 0);
      dome.renderOrder = 2;
      g.add(at(lathe([[2.3, 0], [2.9, 0], [2.9, 0.7], [2.3, 0.7]], K.tin), 0, 4.1, 0), dome);
      g.userData.light = { kind: 'lamp', color: col, materials: [lens], y: 6.2, radius: 10 };
      return g;
    }
    case 'limit-switch': {
      const g = housing(c, o, '#3f6fae', 6.6, 6, 6.6);
      const lever = group(box(0.7, 0.5, 5.6, K.steel, 0, 0, -2.4, 0.1), at(cyl(1.1, 0.8, K.white, 'x'), 0, 0.2, -5));
      lever.position.set(0, 7.2, 1.6);
      lever.rotation.x = closed ? -0.05 : 0.28;
      g.add(at(cyl(0.9, 1, K.steel), 0, 6.7, 1.6), lever);
      if (o.cutaway) g.add(contactPair(o, 2.4, 3, closed, 'z'));
      return g;
    }
    case 'overload': {
      const g = housing(c, o, '#8f99a5', 7, 6, 7);
      g.add(at(cyl(1.6, 0.4, K.white), -1.2, 6.5, 0), box(0.3, 0.14, 2.4, K.black, -1.2, 6.75, 0), at(cyl(0.7, 0.8, K.m('#2f6fd0', { coat: 0.5 })), 2.1, 6.5, 0));
      if (o.cutaway) for (const x of [-2, 0, 2]) g.add(named(box(0.3, 3.8, 1.2, K.m('#c98b4a', { metal: 0.8, rough: 0.35 }), x, 3, -1), 'Bimetal strip'), at(named(helix(0.8, 2.6, 5, 0.12, K.copper, 'y'), 'Heater winding'), x, 3, -1));
      return g;
    }
    case 'mcb':
      return mcb(c, o, closed);
    case 'plc-module': {
      const p = def.pins[0];
      const s = Math.sign(p.x);
      const g = group(cut(box(8, 7, 7, K.m('#4a525c', { rough: 0.6 }), 0, 3.9, 0, 0.4)), box(8.1, 1.2, 7.1, K.m('#2f8f7a', { rough: 0.5 }), 0, 6.4, 0, 0.3));
      const t = print(6, 1.7, String(pr.address ?? c.ref), { color: '#eef2f4' });
      if (t) g.add(at(t, 0, 7.46, 1));
      g.add(at(cyl(0.45, 0.2, o.active ? K.m('#46e07a', { emissive: '#46e07a', ei: 2.5 }) : K.m('#24523a')), 0, 7.1, -2));
      g.add(box(1.4, 2.6, 3.4, K.m('#2f8f4a', { rough: 0.5 }), s * 4.2, 2, 0, 0.2), tube([V(s * 4.4, 1.2, 0), V(p.x, 1, p.y), V(p.x, 0, p.y)], 0.3, K.tin, 0.3));
      if (o.cutaway) g.add(named(box(6.6, 0.3, 5.8, K.m('#1c6b3e', { rough: 0.6 }), 0, 2.4, 0), 'Circuit board'), named(box(2, 0.8, 2.4, K.epoxy, 0.6, 3, 0), c.type === 'plc_input' ? 'Optocoupler' : 'Output driver'));
      return g;
    }
    default:
      return buildInstallationModel(c, o) ?? housing(c, o, '#6b7684', 6, 4, 6);
  }
}
