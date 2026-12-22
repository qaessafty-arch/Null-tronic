import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { formatSI } from '../calculations/units';
import { getDef } from '../component-library/library';
import { buildNetlist, pinKey } from '../project-model/connectivity';
import { pinWorldPosition, wirePolyline } from '../project-model/geometry';
import type { Id, Project } from '../project-model/types';
import { carriesCurrent, type FlowData } from '../simulation/flow';
import { advancePlayback, frameAt, getPlayback, prefersReducedMotion } from '../simulation/playback';
import type { SimResult } from '../simulation/simulate';
import { advanceDots, dotPhase, dotSpeed, resetDotClock, voltageColor } from '../viewport-2d/live';
import { disposeTree, own, print, tube, V } from './kit';
import { buildModel, mat } from './models';
import { along3, courseLength, type P3, wallMounts, WIRE_Y, wireCourses } from './routing';
import { cutPlane, fitDistance } from './view-math';
import { wallBoxes, wallSegments } from './walls';

/**
 * Display rate for a shaft turning at ω rad/s: the true rate up to 2 rev/s, capped above that (a
 * faster spin would only strobe on screen). Still when the system asks for reduced motion.
 */
export function visualSpeed(w: number): number {
  if (!Number.isFinite(w) || Math.abs(w) < 1e-3) return 0;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  return Math.sign(w) * Math.min(Math.abs(w), 4 * Math.PI);
}

/**
 * Three.js scene synchronised incrementally from the authoritative project.
 * Every object carries userData.entityId so picking maps straight back to the model.
 * Mapping: 2D (x, y) → 3D (X = x, Z = y), Y = elevation. All units millimetres.
 */

export interface SyncOptions {
  realistic: boolean;
  exploded: number;
  hidden: Set<Id>;
  section: number | null;
  sim: SimResult | null;
  selection: Set<Id>;
  cutaway: boolean;
  labels: boolean;
  walls: 'auto' | 'full' | 'low';
  /** Operated switches and contacts (`sw:<id>`). */
  states: Record<string, boolean>;
  /** Solved currents and voltages for the live view; null when it is off. */
  flow: FlowData | null;
}

/** Text shown over the 3D picture. `part` tags are drawn as callouts with a leader line. */
export interface Tag {
  key: string;
  text: string;
  pos: THREE.Vector3;
  kind: 'reading' | 'room' | 'part';
}

interface Light {
  kind: 'led' | 'lamp';
  color: string;
  materials: THREE.MeshStandardMaterial[];
  y: number;
  radius: number;
}
interface Entry {
  hash: string;
  obj: THREE.Object3D;
}

const NET_COLORS = ['#25d9a0', '#4d9eff', '#ffb547', '#c084fc', '#f472b6', '#22d3ee', '#a3e635', '#fb923c'];
const LIVE_COLORS = { muted: '#7f8a96', warn: '#ffab2e', select: '#4d9eff' };
const DOT_GAP = 3.4;
const DOT_MM_PER_PX = 0.15;
const LOW_WALL = 120;
const hashStr = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
};
const inside = (poly: { x: number; y: number }[], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};

/** Floor finishes. They only help to tell rooms apart: wet rooms and kitchens get tiles, the others boards. */
const floors = new Map<string, THREE.Texture | null>();
function floorTexture(kind: 'tile' | 'wood'): THREE.Texture | null {
  if (floors.has(kind)) return floors.get(kind)!;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d');
  if (!g) return null;
  if (kind === 'tile') {
    g.fillStyle = '#b9c0c6';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      g.fillStyle = ['#dfe3e6', '#d9dee2', '#e4e7ea'][(i * 3 + j * 2) % 3];
      g.fillRect(i * 128 + 2, j * 128 + 2, 124, 124);
    }
  } else {
    const shades = ['#c9a57a', '#c29d71', '#cfac83', '#bd976a', '#c8a377', '#d0ae86', '#c39f74', '#cba87e'];
    for (let r = 0; r < 8; r++) {
      const off = (r * 197) % 512;
      for (let k = -1; k < 2; k++) {
        g.fillStyle = shades[(r * 3 + k + 9) % 8];
        g.fillRect(off + k * 512, r * 64, 510, 62);
        g.strokeStyle = 'rgba(90,60,30,0.10)';
        for (let l = 1; l < 5; l++) {
          g.beginPath();
          g.moveTo(off + k * 512, r * 64 + l * 12);
          g.bezierCurveTo(off + k * 512 + 170, r * 64 + l * 12 + 4, off + k * 512 + 340, r * 64 + l * 12 - 4, off + k * 512 + 510, r * 64 + l * 12);
          g.stroke();
        }
      }
      g.fillStyle = 'rgba(70,45,20,0.55)';
      g.fillRect(0, r * 64 + 62, 512, 2);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.repeat.setScalar(1 / (kind === 'tile' ? 1800 : 1600));
  floors.set(kind, t);
  return t;
}
let haloTexture: THREE.Texture | null = null;
function halo(): THREE.Texture | null {
  if (haloTexture) return haloTexture;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  if (!g) return null;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  r.addColorStop(0.6, 'rgba(255,255,255,0.1)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return (haloTexture = new THREE.CanvasTexture(cv));
}

export class Scene3D {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  root = new THREE.Group();
  perspective: THREE.PerspectiveCamera;
  ortho: THREE.OrthographicCamera;
  camera: THREE.Camera;
  controls: OrbitControls;
  transform: TransformControls;
  /** Called after each drawn frame, to place the text over the picture. */
  onDraw: (() => void) | null = null;
  measureLine: THREE.Line | null = null;

  private entries = new Map<Id, Entry>();
  private ground = new THREE.Group();
  private groundKey = '';
  private markers = new THREE.Group();
  private hoverId: Id | null = null;
  private selection = new Set<Id>();
  private sun: THREE.DirectionalLight;
  private env: THREE.Texture;
  private clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e9);
  private lastProject: Project | null = null;
  private raycaster = new THREE.Raycaster();
  private opts: SyncOptions | null = null;
  private dark = true;

  // live view
  private liveGroup = new THREE.Group();
  private dots: THREE.InstancedMesh | null = null;
  private streams: { key: string; pts: P3[]; length: number; current: Float64Array }[] = [];
  private wireMats = new Map<Id, { mat: THREE.MeshStandardMaterial; net: string }>();
  private lights: { id: Id; light: Light; sprite: THREE.Sprite; lamp: THREE.PointLight | null }[] = [];
  private frame = 0;
  private walls: { mesh: THREE.Mesh; normal: THREE.Vector3 | null; height: number }[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.localClippingEnabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.03).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.55;
    this.perspective = new THREE.PerspectiveCamera(35, 1, 0.1, 1e6);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.camera = this.perspective;
    this.perspective.position.set(9, 70, 72);
    this.controls = new OrbitControls(this.perspective, canvas);
    this.controls.enableDamping = true;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('start', () => (this.flight = null));
    this.transform = new TransformControls(this.perspective, canvas);
    this.transform.setSize(0.75);
    this.scene.add(this.transform.getHelper());
    // gizmo drags and hover highlights change the picture without moving the camera
    this.transform.addEventListener('change', () => this.invalidate());
    this.transform.addEventListener('objectChange', () => this.updateMarkers());
    this.scene.add(this.root, this.ground, this.markers, this.liveGroup);
    this.sun = new THREE.DirectionalLight('#fff6e8', 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 4;
    const fill = new THREE.DirectionalLight('#cfe0ff', 0.5);
    fill.position.set(-1, 0.6, -0.8);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#5a6068', 0.55), this.sun, this.sun.target, fill);
  }

  setBackground(color: string) {
    const c = new THREE.Color(color);
    this.scene.background = c;
    this.dark = c.getHSL({ h: 0, s: 0, l: 0 }).l < 0.5;
    this.groundKey = '';
    if (this.lastProject) this.updateGround(this.lastProject);
    this.invalidate();
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    this.perspective.aspect = w / Math.max(h, 1);
    this.perspective.updateProjectionMatrix();
    this.updateOrtho(w, h);
    this.invalidate();
  }

  private updateOrtho(w = this.canvas.clientWidth, h = this.canvas.clientHeight) {
    const dist = this.perspective.position.distanceTo(this.controls.target);
    const halfH = Math.tan((this.perspective.fov * Math.PI) / 360) * dist;
    const halfW = halfH * (w / Math.max(h, 1));
    Object.assign(this.ortho, { left: -halfW, right: halfW, top: halfH, bottom: -halfH });
    this.ortho.updateProjectionMatrix();
  }

  setOrtho(on: boolean) {
    this.flight = null;
    const target = this.controls.target.clone();
    const from = this.camera;
    const to = on ? this.ortho : this.perspective;
    to.position.copy(from.position);
    to.quaternion.copy(from.quaternion);
    this.camera = to;
    this.controls.object = to;
    this.transform.camera = to;
    this.controls.target.copy(target);
    if (on) this.updateOrtho();
    this.controls.update();
    this.invalidate();
  }

  /** Request a redraw on the next frame (scene content, materials or size changed). */
  invalidate() {
    this.dirty = true;
  }
  private dirty = true;
  private lastSpin: number | null = null;
  private lastFrame = 0;
  private lastView = new Float64Array(20);
  private lastCount = -1;
  private flight: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; start: number | null } | null = null;

  /** Move the camera smoothly; at once when the system asks for reduced motion. */
  private flyTo(position: THREE.Vector3, target: THREE.Vector3, instant = false) {
    if (instant || prefersReducedMotion()) {
      this.flight = null;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.invalidate();
    } else this.flight = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: position, t1: target, start: null };
  }

  /**
   * Draw only when something changed: damping or controls moved the camera, the camera was moved
   * directly, objects were added or removed, current is flowing, or {@link invalidate} was called. A
   * redraw once a second is a safety net for changes made without invalidating. Returns true if a
   * frame was drawn.
   */
  render(now = performance.now()): boolean {
    if (this.flight) {
      const f = this.flight;
      f.start ??= now;
      const k = Math.min(1, (now - f.start) / 420);
      const e = 1 - (1 - k) ** 3;
      // turn about the target rather than cutting through it
      const s0 = new THREE.Spherical().setFromVector3(f.p0.clone().sub(f.t0));
      const s1 = new THREE.Spherical().setFromVector3(f.p1.clone().sub(f.t1));
      let dTheta = s1.theta - s0.theta;
      if (Math.abs(dTheta) > Math.PI) dTheta -= Math.sign(dTheta) * 2 * Math.PI;
      const s = new THREE.Spherical(s0.radius + (s1.radius - s0.radius) * e, s0.phi + (s1.phi - s0.phi) * e, s0.theta + dTheta * e);
      this.controls.target.lerpVectors(f.t0, f.t1, e);
      this.camera.position.setFromSpherical(s).add(this.controls.target);
      if (k >= 1) this.flight = null;
      this.dirty = true;
    }
    const moved = this.controls.update();
    if (this.camera === this.ortho) {
      // keep orthographic frustum in step with orbit distance
      this.perspective.position.copy(this.ortho.position);
      this.updateOrtho();
    }
    const v = this.lastView;
    const p = this.camera.position;
    const q = this.camera.quaternion;
    const t = this.controls.target;
    const view = [p.x, p.y, p.z, q.x, q.y, q.z, q.w, t.x, t.y, t.z];
    let camChanged = false;
    for (let i = 0; i < view.length; i++) if (v[i] !== view[i]) camChanged = true;
    let count = 0;
    const spinning: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      count++;
      if (o.userData.spin) spinning.push(o);
    });
    // motor shafts turn continuously while the simulation says they run
    if (spinning.length) {
      const dt = this.lastSpin === null ? 0 : Math.min(0.1, (now - this.lastSpin) / 1000);
      for (const o of spinning) o.rotation.x += (o.userData.spin as number) * dt;
      this.lastSpin = now;
      this.dirty = true;
    } else this.lastSpin = null;
    this.tickLive(now);
    if (!(moved || camChanged || this.dirty || count !== this.lastCount || now - this.lastFrame > 1000)) return false;
    view.forEach((x, i) => (v[i] = x));
    this.lastCount = count;
    this.dirty = false;
    this.lastFrame = now;
    // depth range follows the zoom: precise enough far out, and close-ups are not clipped
    const dist = this.camera.position.distanceTo(t);
    this.perspective.near = Math.max(0.05, dist * 0.03);
    this.perspective.far = dist * 4 + this.extent * 8;
    this.perspective.updateProjectionMatrix();
    this.updateWalls();
    this.renderer.render(this.scene, this.camera);
    this.onDraw?.();
    return true;
  }

  // ------------------------------------------------------------ live current

  /** Playback and dot movement share their clock with the 2D view, so both show the same instant. */
  private tickLive(now: number) {
    const flow = this.opts?.flow;
    if (!flow || !this.lastProject) return;
    const pb = getPlayback();
    const running = !prefersReducedMotion() && (flow.time ? pb.playing : carriesCurrent(flow));
    if (running) {
      const dt = advanceDots(this.lastProject, flow, frameAt(flow, pb.pos), now);
      if (flow.time) advancePlayback(dt);
      this.dirty = true;
    } else if (flow.time) resetDotClock();
    const f = frameAt(flow, getPlayback().pos);
    if (f !== this.frame || running) {
      this.frame = f;
      this.applyLive();
      this.dirty = true;
    }
  }

  /** Index of the instant on screen. */
  get liveFrame() {
    return this.frame;
  }

  private rebuildLive() {
    const { opts, lastProject: p } = this;
    for (const l of this.lights) {
      l.sprite.material.dispose();
      l.lamp?.dispose();
    }
    this.lights = [];
    this.streams = [];
    if (this.dots) {
      this.dots.geometry.dispose();
      (this.dots.material as THREE.Material).dispose();
      this.dots.dispose();
      this.dots = null;
    }
    this.liveGroup.clear();
    if (!opts || !p) return;
    const flow = opts.flow;
    for (const [id, e] of this.entries) {
      const light = findData<Light>(e.obj, 'light');
      const map = light && halo();
      if (light && map) {
        const pos = new THREE.Vector3(0, light.y, 0).applyMatrix4(e.obj.matrixWorld);
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: light.color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
        sprite.position.copy(pos);
        sprite.scale.setScalar(light.radius * 2.4);
        sprite.raycast = () => undefined;
        const lamp = this.lights.length < 6 ? new THREE.PointLight(light.color, 0, light.radius * 6, 1.4) : null;
        lamp?.position.copy(pos);
        this.liveGroup.add(sprite);
        if (lamp) this.liveGroup.add(lamp);
        this.lights.push({ id, light, sprite, lamp });
      }
      if (!flow || !carriesCurrent(flow)) continue;
      const kind = e.obj.userData.kind;
      if (kind === 'wire' && flow.wires[id]) this.addStream(id, e.obj.userData.course as P3[], flow.wires[id]);
      if (kind === 'component') {
        const c = p.components[id];
        const pins = c ? getDef(c.type).pins : [];
        const i = pins.length === 2 ? flow.pins[pinKey(id, pins[0].id)] : undefined;
        if (!i) continue;
        const local = findData<THREE.Vector3[]>(e.obj, 'path') ?? pins.map((q) => V(q.x, WIRE_Y, q.y));
        this.addStream(id, local.map((q) => q.clone().applyMatrix4(e.obj.matrixWorld)), i);
      }
    }
    const n = Math.min(6000, this.streams.reduce((s, x) => s + Math.ceil(x.length / DOT_GAP) + 1, 0));
    if (n) {
      const still = prefersReducedMotion();
      const geo = still ? new THREE.ConeGeometry(0.75, 1.8, 12).rotateZ(-Math.PI / 2) : new THREE.SphereGeometry(0.62, 14, 10);
      this.dots = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: this.dark ? 0.55 : 0.2, roughness: 0.4 }), n);
      this.dots.frustumCulled = false;
      this.dots.raycast = () => undefined;
      this.liveGroup.add(this.dots);
    }
    this.frame = flow ? frameAt(flow, getPlayback().pos) : 0;
    this.applyLive();
  }
  private addStream(key: string, pts: P3[], current: Float64Array) {
    const length = courseLength(pts);
    if (length > 0) this.streams.push({ key, pts, length, current });
  }

  private applyLive() {
    const { opts, frame } = this;
    if (!opts) return;
    const flow = opts.flow;
    if (flow) for (const w of this.wireMats.values()) w.mat.color.set(voltageColor(flow.nets[w.net]?.[frame] ?? 0, flow.maxVoltage, LIVE_COLORS));
    for (const l of this.lights) {
      const level = this.lightLevel(l.id, l.light.kind);
      for (const m of l.light.materials) m.emissiveIntensity = level * (l.light.kind === 'led' ? 0.85 : 1.1);
      l.sprite.material.opacity = level * (this.dark ? 0.8 : 0.35);
      l.sprite.visible = level > 0.02;
      if (l.lamp) l.lamp.intensity = level * (l.light.kind === 'led' ? 55 : 80);
    }
    const mesh = this.dots;
    if (!mesh || !flow) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1);
    const ex = new THREE.Vector3(1, 0, 0);
    let k = 0;
    for (const s of this.streams) {
      const sp = dotSpeed(s.current[frame], flow.maxCurrent);
      if (sp === 0) continue;
      const phase = prefersReducedMotion() ? DOT_GAP / 2 : (((dotPhase(s.key) * DOT_MM_PER_PX) % DOT_GAP) + DOT_GAP) % DOT_GAP;
      for (let d = phase; d < s.length && k < mesh.instanceMatrix.count; d += DOT_GAP) {
        const { p, d: dir } = along3(s.pts, d / s.length);
        q.setFromUnitVectors(ex, new THREE.Vector3(dir.x, dir.y, dir.z).multiplyScalar(Math.sign(sp)));
        mesh.setMatrixAt(k++, m.compose(new THREE.Vector3(p.x, p.y, p.z), q, one));
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Light output 0…1: relative to 20 mA for LEDs, to the largest current in the circuit for lamps (as in 2D). */
  private lightLevel(id: Id, kind: 'led' | 'lamp'): number {
    const c = this.lastProject?.components[id];
    const { flow, sim } = this.opts!;
    if (!c) return 0;
    let i = 0;
    let max = 0;
    if (flow) {
      i = flow.pins[pinKey(id, getDef(c.type).pins[0].id)]?.[this.frame] ?? 0;
      max = flow.maxCurrent;
    } else if (sim?.ok && sim.kind === 'op') {
      i = sim.components[id]?.current ?? 0;
      max = Math.max(...Object.values(sim.components).map((r) => Math.abs(r.current ?? 0)), 0);
    }
    const level = kind === 'led' ? Math.max(0, i) / 0.02 : Math.abs(i) / Math.max(max, 1e-9);
    const a = Math.min(1, Math.sqrt(Math.max(0, level)));
    return a < 0.05 ? 0 : a;
  }

  // ------------------------------------------------------------ synchronisation

  /** Incremental synchronisation: only changed entities are rebuilt. */
  sync(project: Project, opts: SyncOptions) {
    this.invalidate();
    const wanted = new Map<Id, { hash: string; build: () => THREE.Object3D | null }>();
    const isInst = project.type === 'installation';
    const simOp = opts.sim && opts.sim.ok && opts.sim.kind === 'op' ? opts.sim : null;
    const netlist = isInst ? null : buildNetlist(project);
    const mounts = isInst ? wallMounts(project) : null;
    const look = [opts.realistic, opts.section !== null];

    // components
    let k = 0;
    for (const c of Object.values(project.components)) {
      if (opts.hidden.has(c.id) || c.hidden) continue;
      const res = simOp?.components[c.id];
      const active = c.type === 'relay' || c.type === 'coil' ? !!res?.state : c.type.startsWith('plc_') ? Boolean(res?.state ?? c.properties.state) : false;
      const motorRes = c.type === 'dc_motor' ? Number(res?.extra?.['speed (rad/s)'] ?? 0) : c.type === 'motor' && Math.abs(res?.current ?? 0) > 1e-3 ? 2 * Math.PI : 0;
      const speed = visualSpeed(motorRes);
      const closed = opts.states[`sw:${c.id}`] ?? Boolean(c.properties.closed ?? c.properties.pressed);
      const lift = opts.exploded * (isInst ? 0 : 12 + (k++ % 3) * 6);
      const mount = mounts?.get(c.id);
      const hash = JSON.stringify([c.type, c.ref, c.position, c.rotation, c.mirror, c.elevation, c.properties, look, opts.cutaway, active, closed, lift, Math.round(speed * 10), mount]);
      wanted.set(c.id, {
        hash,
        build: () => {
          const m = buildModel(c, { realistic: opts.realistic, active, speed, closed, cutaway: opts.cutaway });
          if (!m) return null;
          const g = new THREE.Group();
          g.add(m);
          g.position.set(c.position.x, c.elevation + lift, c.position.y);
          if (mount) {
            // wall devices sit on their wall; the group origin stays at the stored position
            m.position.set(mount.x - c.position.x, 0, mount.y - c.position.y);
            m.rotation.y = mount.yaw;
          } else {
            g.rotation.y = (-c.rotation * Math.PI) / 180;
            if (c.mirror) g.scale.x = -1;
          }
          const def = getDef(c.type);
          const nets = netlist ? def.pins.map((p) => `${p.id}:${netlist.pinNet.get(pinKey(c.id, p.id)) ?? ''}`) : [];
          g.userData = { entityId: c.id, kind: 'component', ref: c.ref, type: c.type, name: def.name, nets, properties: c.properties };
          if (mount) g.userData.front = V(-Math.sin(mount.yaw), 0.45, -Math.cos(mount.yaw)).normalize();
          g.name = c.ref;
          return g;
        },
      });
    }
    // wires
    if (netlist) {
      const list = Object.values(project.wires)
        .map((w) => ({ id: w.id, net: netlist.wireNet.get(w.id) ?? '', pts: wirePolyline(project, w) }))
        .filter((w) => w.pts.length >= 2);
      const courses = wireCourses(list);
      for (const w of list) {
        const net = netlist.byName.get(w.net);
        const color = net?.isGround ? '#8f9aa6' : NET_COLORS[hashStr(w.net) % NET_COLORS.length];
        const course = courses.get(w.id)!;
        wanted.set(w.id, {
          hash: JSON.stringify([course, color, w.net, look, !!opts.flow]),
          build: () => {
            const m = own(mat(color, { rough: 0.38, coat: 0.5, realistic: opts.realistic }));
            const pts = course.map((q) => V(q.x, q.y, q.z));
            const g = new THREE.Group();
            g.add(tube(pts, 0.46, m, 1.1, 12));
            for (const end of [pts[0], pts[pts.length - 1]]) {
              const cap = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 8), m);
              cap.position.copy(end);
              g.add(cap);
            }
            g.userData = { entityId: w.id, kind: 'wire', net: w.net, course };
            return g;
          },
        });
      }
    }
    if (isInst) this.planInstallation(project, opts, wanted, look, mounts!);

    // apply diff
    let changed = false;
    for (const [id, e] of this.entries) {
      const w = wanted.get(id);
      if (!w || w.hash !== e.hash) {
        this.root.remove(e.obj);
        disposeTree(e.obj);
        this.entries.delete(id);
        this.wireMats.delete(id);
        this.walls = this.walls.filter((x) => x.mesh.userData.entityId !== id);
        changed = true;
      }
    }
    for (const [id, w] of wanted) {
      if (this.entries.has(id)) continue;
      const obj = w.build();
      if (!obj) continue;
      obj.updateMatrixWorld(true);
      this.finish(obj, opts, project.components[id] ? cutPlane((obj.children[0] ?? obj).getWorldPosition(new THREE.Vector3()), obj.rotation.y + (obj.children[0]?.rotation.y ?? 0), obj.userData.front) : null);
      this.root.add(obj);
      this.entries.set(id, { hash: w.hash, obj });
      if (obj.userData.kind === 'wire') this.wireMats.set(id, { mat: (obj.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial, net: obj.userData.net });
      changed = true;
    }
    this.clip.constant = opts.section ?? 1e9;
    const flowChanged = this.opts?.flow !== opts.flow || this.opts?.sim !== opts.sim;
    this.opts = opts;
    this.lastProject = project;
    this.selection = opts.selection;
    if (changed || flowChanged) this.rebuildLive();
    this.updateGround(project);
    this.updateMarkers();
  }

  /** Shadows, picking identity and clipping for a freshly built object. */
  private finish(obj: THREE.Object3D, opts: SyncOptions, plane: THREE.Plane | null) {
    obj.traverse((o) => {
      if (!o.userData.entityId) o.userData.entityId = obj.userData.entityId;
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = mesh.material as THREE.Material;
      mesh.castShadow = !o.userData.decal && !(m.transparent && m.opacity < 0.7) && obj.userData.kind !== 'room';
      mesh.receiveShadow = true;
      const planes = [...(opts.section !== null ? [this.clip] : []), ...(opts.cutaway && plane && o.userData.cut ? [plane] : [])];
      if (!planes.length) return;
      const c = m.userData.own ? m : own(m);
      c.clippingPlanes = planes;
      c.clipShadows = true;
      c.side = THREE.DoubleSide;
      mesh.material = c;
    });
  }

  private planInstallation(project: Project, opts: SyncOptions, wanted: Map<Id, { hash: string; build: () => THREE.Object3D | null }>, look: unknown[], mounts: ReturnType<typeof wallMounts>) {
    // walls de-duplicated along shared edges
    const rooms = Object.values(project.rooms);
    const wallsByRoom = wallSegments(rooms);
    const allSegs = [...wallsByRoom.values()].flat();
    for (const r of rooms) {
      const segs = wallsByRoom.get(r.id) ?? [];
      wanted.set(r.id, {
        hash: JSON.stringify([r.polygon, r.height, r.wallThickness, r.name, allSegs, look]),
        build: () => {
          const g = new THREE.Group();
          const shape = new THREE.Shape(r.polygon.map((q) => new THREE.Vector2(q.x, -q.y)));
          const wet = /bath|kitchen|wc|toilet|shower|laundry|utility/i.test(r.name);
          const map = opts.realistic ? floorTexture(wet ? 'tile' : 'wood') : null;
          const floorMat = map ? own(new THREE.MeshStandardMaterial({ color: '#c4c4c4', roughness: wet ? 0.35 : 0.6 })) : own(mat('#c9ccd0', { rough: 0.9, realistic: opts.realistic }));
          if (map) (floorMat as THREE.MeshStandardMaterial).map = map;
          const floor = new THREE.Mesh(new THREE.ShapeGeometry(shape), floorMat);
          floor.geometry.rotateX(-Math.PI / 2);
          floor.userData.floor = true;
          g.add(floor);
          const wallMat = mat('#dcdad5', { rough: 0.95, realistic: opts.realistic });
          const innerMat = mat('#efede8', { rough: 0.9, realistic: opts.realistic, opacity: 0.4 });
          for (const b of wallBoxes(segs, r.wallThickness, allSegs)) {
            const nx = -Math.sin(b.angle);
            const ny = Math.cos(b.angle);
            const side = (s: number) => rooms.some((q) => inside(q.polygon, b.cx + nx * s, b.cy + ny * s));
            const t = b.thickness;
            const [plus, minus] = [side(t), side(-t)];
            const normal = plus && minus ? null : new THREE.Vector3(nx, 0, ny).multiplyScalar(plus ? -1 : 1);
            const geo = new THREE.BoxGeometry(b.length, r.height, b.thickness).translate(0, r.height / 2, 0);
            const wall = new THREE.Mesh(geo, wallMat);
            wall.position.set(b.cx, 0, b.cy);
            wall.rotation.y = -b.angle;
            wall.userData = { wall: true, solid: wallMat, clear: innerMat };
            g.add(wall);
            this.walls.push({ mesh: wall, normal, height: r.height });
          }
          g.userData = { entityId: r.id, kind: 'room', name: r.name };
          return g;
        },
      });
    }
    const cc = project.settings.conductorColors;
    for (const cb of Object.values(project.cables)) {
      const circuit = project.circuits[cb.circuitId];
      const from = project.components[cb.fromId];
      const to = project.components[cb.toId];
      if (!circuit || !from || !to || !cb.path.length) continue;
      const color = circuit.phase === 'L123' ? '#e5534b' : cc[circuit.phase];
      // drops run down the wall to devices that are mounted on it
      const start = mounts.get(from.id)?.wall ?? cb.path[0];
      const end = mounts.get(to.id)?.wall ?? cb.path[cb.path.length - 1];
      const e = cb.routeElevation;
      const pts = [V(start.x, from.elevation, start.y), V(start.x, e, start.y), ...cb.path.map((q) => V(q.x, e, q.y)), V(end.x, e, end.y), V(end.x, to.elevation, end.y)].filter((q, i, a) => i === 0 || q.distanceTo(a[i - 1]) > 1);
      wanted.set(cb.id, {
        hash: JSON.stringify([pts, color, look]),
        build: () => {
          const mesh = tube(pts, 13, mat(color, { rough: 0.45, coat: 0.3, realistic: opts.realistic }), 70, 10);
          mesh.userData = { entityId: cb.id, kind: 'cable', circuit: circuit.name, phase: circuit.phase };
          return mesh;
        },
      });
    }
  }

  /** Walls between the viewer and the rooms are lowered, so the inside stays in view. */
  private updateWalls() {
    const mode = this.opts?.walls ?? 'auto';
    const cam = this.camera.position;
    for (const w of this.walls) {
      let low = mode === 'low';
      let clear = false;
      if (mode === 'auto') {
        if (w.normal) low = w.normal.dot(new THREE.Vector3(cam.x - w.mesh.position.x, 0, cam.z - w.mesh.position.z)) > 0;
        else clear = true;
      }
      w.mesh.scale.y = low ? LOW_WALL / w.height : 1;
      const own = w.mesh.material as THREE.Material;
      if (!own.clippingPlanes?.length) w.mesh.material = clear && !low ? w.mesh.userData.clear : w.mesh.userData.solid;
      w.mesh.castShadow = !clear;
    }
  }

  /** Run `fn` with every wall at its true height (used for exports). */
  async withFullWalls<T>(fn: () => T | Promise<T>): Promise<T> {
    for (const w of this.walls) w.mesh.scale.y = 1;
    this.root.updateMatrixWorld(true);
    try {
      return await fn();
    } finally {
      this.invalidate();
    }
  }

  // ------------------------------------------------------------ board, floor and light

  private updateGround(project: Project) {
    const isInst = project.type === 'installation';
    const box = new THREE.Box3();
    const labels: { text: string; x: number; z: number; w: number }[] = [];
    const pads: [number, number][] = [];
    const parts: { text: string; w: number; b: THREE.Box3 }[] = [];
    if (isInst) box.setFromObject(this.root);
    else {
      for (const c of Object.values(project.components)) {
        const e = this.entries.get(c.id);
        const pins = getDef(c.type).pins.map((p) => pinWorldPosition(c, p.id));
        for (const q of pins) {
          box.expandByPoint(V(q.x, 0, q.y));
          if (e) pads.push([q.x, q.y]);
        }
        if (!e) continue;
        const b = new THREE.Box3().setFromObject(e.obj);
        box.expandByPoint(V(b.min.x, 0, b.min.z)).expandByPoint(V(b.max.x, 0, b.max.z));
        if (!this.opts?.labels || c.type === 'ground') continue;
        const text = [c.ref, getDef(c.type).valueLabel?.(c.properties)].filter(Boolean).join('  ');
        const w = text.length * 1.12;
        parts.push({ text, w, b });
      }
      const lines = Object.values(project.wires).map((w) => wirePolyline(project, w));
      for (const l of lines) for (const q of l) box.expandByPoint(V(q.x, 0, q.y));
      labels.push(...placeLabels(parts, lines));
      for (const l of labels) box.expandByPoint(V(l.x + l.w / 2, 0, l.z + 1)).expandByPoint(V(l.x - l.w / 2, 0, l.z));
    }
    if (box.isEmpty()) box.set(V(-40, 0, -30), V(40, 4, 30));
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const junctions = isInst ? [] : Object.values(project.junctions).map((j) => [j.position.x, j.position.y] as [number, number]);
    const key = JSON.stringify([isInst, this.dark, this.opts?.realistic, box.min.toArray().map(Math.round), box.max.toArray().map(Math.round), labels, pads, junctions]);
    if (this.groundKey === key) return;
    this.groundKey = key;
    this.ground.children.slice().forEach((o) => {
      this.ground.remove(o);
      disposeTree(o);
    });
    const R = this.opts?.realistic ?? true;
    const extent = Math.max(size.x, size.z) * 6 + (isInst ? 20000 : 200);
    const floorY = isInst ? -40 : -1.75;
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(extent, extent).rotateX(-Math.PI / 2), own(new THREE.ShadowMaterial({ opacity: this.dark ? 0.45 : 0.22 })));
    shadow.position.set(center.x, floorY, center.z);
    shadow.receiveShadow = true;
    this.ground.add(shadow);
    if (isInst) {
      const n = Math.min(120, Math.ceil((Math.max(size.x, size.z) * 1.5 + 2000) / 500));
      const grid = new THREE.GridHelper(n * 500, n, this.dark ? '#33404f' : '#c3cad2', this.dark ? '#222c38' : '#d3d9df');
      grid.position.set(Math.round(center.x / 500) * 500, floorY - 1, Math.round(center.z / 500) * 500);
      this.ground.add(grid);
    } else {
      const m = 7;
      const [x0, x1, z0, z1] = [box.min.x - m, box.max.x + m, box.min.z - m, box.max.z + m];
      const r = 3;
      const s = new THREE.Shape();
      // shape is drawn in (x, −z) and laid flat
      s.moveTo(x0 + r, -z0).lineTo(x1 - r, -z0).quadraticCurveTo(x1, -z0, x1, -z0 - r).lineTo(x1, -z1 + r).quadraticCurveTo(x1, -z1, x1 - r, -z1).lineTo(x0 + r, -z1).quadraticCurveTo(x0, -z1, x0, -z1 + r).lineTo(x0, -z0 - r).quadraticCurveTo(x0, -z0, x0 + r, -z0);
      const holes = [[x0 + 3.6, z0 + 3.6], [x1 - 3.6, z0 + 3.6], [x0 + 3.6, z1 - 3.6], [x1 - 3.6, z1 - 3.6]];
      for (const [hx, hz] of holes) s.holes.push(new THREE.Path().absarc(hx, -hz, 1.5, 0, Math.PI * 2, true));
      const geo = new THREE.ExtrudeGeometry(s, { depth: 1.6, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2).translate(0, -1.62, 0);
      const board = new THREE.Mesh(geo, [mat('#114a36', { rough: 0.8, realistic: R }), mat('#b9a56c', { rough: 0.8, realistic: R })]);
      board.name = 'board';
      board.receiveShadow = true;
      board.castShadow = true;
      this.ground.add(board);
      const gold = mat('#e3b964', { metal: 1, rough: 0.28, realistic: R });
      for (const [hx, hz] of holes) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(1.5, 2.5, 32).rotateX(-Math.PI / 2), gold);
        ring.position.set(hx, 0, hz);
        this.ground.add(ring);
      }
      // plated pads with solder at every pin
      if (pads.length) {
        const pad = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.15, 1.15, 0.08, 24), gold, pads.length);
        const joint = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.95, 0.6, 20), mat('#dfe3e8', { metal: 0.95, rough: 0.22, realistic: R }), pads.length);
        pads.forEach(([x, z], i) => {
          pad.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0.02, z));
          joint.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0.32, z));
        });
        pad.receiveShadow = joint.receiveShadow = true;
        this.ground.add(pad, joint);
      }
      for (const [x, z] of junctions) {
        const j = new THREE.Mesh(new THREE.SphereGeometry(0.95, 16, 10).scale(1, 0.75, 1), mat('#dfe3e8', { metal: 0.95, rough: 0.25, realistic: R }));
        j.position.set(x, WIRE_Y, z);
        this.ground.add(j);
      }
      for (const l of labels) {
        const t = print(l.w, 1.9, l.text, { color: '#eef4ef' });
        if (!t) continue;
        t.position.set(l.x, 0.03, l.z);
        t.receiveShadow = true;
        this.ground.add(t);
      }
    }
    // the light covers just the model, so shadows stay sharp
    const tall = new THREE.Box3().setFromObject(this.root);
    if (!tall.isEmpty()) box.union(tall);
    const reach = box.getSize(new THREE.Vector3()).length() * 0.62 + (isInst ? 500 : 12);
    this.sun.position.set(center.x - reach * 0.55, reach * 1.5, center.z + reach * 0.45);
    this.sun.target.position.copy(center);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: reach * 0.1, far: reach * 4 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.normalBias = reach / 1800;
    this.sun.shadow.bias = -0.0004;
    this.scene.traverse((o) => {
      if (o instanceof THREE.GridHelper) o.raycast = () => undefined;
    });
  }

  // ------------------------------------------------------------ selection and text

  setHover(id: Id | null) {
    if (id === this.hoverId) return;
    this.hoverId = id;
    this.updateMarkers();
  }

  /** Corner brackets around the selected and the hovered object. */
  private updateMarkers() {
    this.markers.children.slice().forEach((o) => {
      this.markers.remove(o);
      (o as THREE.LineSegments).geometry.dispose();
    });
    const ids = new Set(this.selection);
    if (this.hoverId) ids.add(this.hoverId);
    for (const id of ids) {
      const e = this.entries.get(id);
      if (!e || e.obj.userData.kind === 'room') continue;
      e.obj.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(e.obj);
      const s = b.getSize(new THREE.Vector3());
      b.expandByScalar(Math.max(s.x, s.y, s.z) * 0.03);
      const k = Math.min(...b.getSize(s).toArray()) * 0.28;
      const pts: THREE.Vector3[] = [];
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const c = V(x, y, z);
        pts.push(c, V(x + (x === b.min.x ? k : -k), y, z), c, V(x, y + (y === b.min.y ? k : -k), z), c, V(x, y, z + (z === b.min.z ? k : -k)));
      }
      const on = this.selection.has(id);
      this.markers.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), on ? SELECTED : HOVERED));
    }
    this.invalidate();
  }

  /** Texts for the current picture: probe readings, room names, and the parts inside an opened component. */
  tags(): Tag[] {
    const { opts, lastProject: p } = this;
    const out: Tag[] = [];
    if (!opts || !p) return out;
    if (opts.labels) {
      if (opts.flow) {
        const netlist = buildNetlistOnce(p);
        for (const c of Object.values(p.components)) {
          const e = this.entries.get(c.id);
          if (!e || (c.type !== 'probe' && c.type !== 'ammeter')) continue;
          const i = opts.flow.pins[pinKey(c.id, '+')]?.[this.frame];
          const v = opts.flow.nets[netlist.pinNet.get(pinKey(c.id, '1')) ?? '']?.[this.frame];
          const text = c.type === 'probe' ? (v === undefined ? null : `${c.ref}  ${formatSI(Math.abs(v) < 1e-9 ? 0 : v, 'V', 3)}`) : i === undefined ? null : `${c.ref}  ${formatSI(Math.abs(i) < 1e-12 ? 0 : i, 'A', 3)}`;
          if (text) out.push({ key: c.id, text, kind: 'reading', pos: new THREE.Vector3(e.obj.position.x, new THREE.Box3().setFromObject(e.obj).max.y + 1.5, e.obj.position.z) });
        }
      }
      if (!opts.cutaway || this.selection.size !== 1) for (const r of Object.values(p.rooms)) {
        const n = r.polygon.length || 1;
        out.push({ key: r.id, text: r.name, kind: 'room', pos: V(r.polygon.reduce((s, q) => s + q.x, 0) / n, 0, r.polygon.reduce((s, q) => s + q.y, 0) / n) });
      }
    }
    const only = this.selection.size === 1 ? this.entries.get([...this.selection][0]) : undefined;
    if (opts.cutaway && only?.obj.userData.kind === 'component') {
      const seen = new Set<string>();
      only.obj.traverse((o) => {
        const name = o.userData.part as string | undefined;
        if (!name || seen.has(name)) return;
        seen.add(name);
        out.push({ key: `part:${name}`, text: name, kind: 'part', pos: partAnchor(o) });
      });
    }
    return out;
  }
  boundsOf(id: Id): THREE.Box3 | null {
    const e = this.entries.get(id);
    return e ? new THREE.Box3().setFromObject(e.obj) : null;
  }

  /** Position of a world point in the picture, in pixels; null when it is behind the camera. */
  toScreen(p: THREE.Vector3): { x: number; y: number } | null {
    const v = p.clone().project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return { x: ((v.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - v.y) / 2) * this.canvas.clientHeight };
  }

  /** Attach move gizmo to a single selected component. */
  attachTransform(id: Id | null) {
    const e = id ? this.entries.get(id) : undefined;
    if (e && e.obj.userData.kind === 'component') this.transform.attach(e.obj);
    else this.transform.detach();
  }

  pick(ndcX: number, ndcY: number): { id: Id; point: THREE.Vector3 } | { id: null; point: THREE.Vector3 } | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.raycaster.intersectObjects([this.root, this.ground], true);
    for (const h of hits) {
      const m = (h.object as THREE.Mesh).material;
      const planes = Array.isArray(m) ? null : m?.clippingPlanes;
      if (planes?.some((pl) => pl.distanceToPoint(h.point) < 0)) continue; // cut away: not there to click on
      if (h.object.userData.wall && m === h.object.userData.clear) continue; // see-through walls
      const id = h.object.userData.entityId as Id | undefined;
      return { id: id ?? null, point: h.point } as { id: Id; point: THREE.Vector3 };
    }
    return null;
  }

  fit(selection?: Set<Id>, instant = false) {
    const box = new THREE.Box3();
    if (selection?.size) for (const id of selection) {
      const e = this.entries.get(id);
      if (e) box.expandByObject(e.obj);
    }
    if (box.isEmpty()) box.copy(this.contentBox());
    if (box.isEmpty()) box.set(V(-50, 0, -50), V(50, 10, 50));
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 0.5) dir.set(0.09, 0.7, 0.72).normalize();
    // a wall device is looked at from the room, not through its wall
    const front = selection?.size === 1 ? (this.entries.get([...selection][0])?.obj.userData.front as THREE.Vector3 | undefined) : undefined;
    if (front && front.dot(dir) < 0.5) dir.copy(front);
    this.frameBox(box, dir, selection?.size ? 0.45 : 0.13, instant);
  }

  private extent = 200;
  /** Everything worth seeing: the parts, and the board they sit on. */
  private contentBox(): THREE.Box3 {
    const b = new THREE.Box3().setFromObject(this.root);
    const board = this.ground.getObjectByName('board');
    return board && !b.isEmpty() ? b.expandByObject(board) : b;
  }

  private frameBox(box: THREE.Box3, dir: THREE.Vector3, margin: number, instant = false) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length();
    const d = Math.max(fitDistance(box, center, dir, (this.perspective.fov * Math.PI) / 180, this.perspective.aspect, margin), size * 0.6);
    const whole = this.contentBox().getSize(new THREE.Vector3()).length() || size;
    this.extent = whole;
    this.flyTo(center.clone().addScaledVector(dir, d), center, instant);
  }

  preset(view: 'top' | 'front' | 'side' | 'iso') {
    const dirs = { top: [0, 1, 0.0001], front: [0, 0.0001, 1], side: [1, 0.0001, 0], iso: [1, 1, 1] } as const;
    const box = this.contentBox();
    if (box.isEmpty()) box.set(V(-50, 0, -50), V(50, 10, 50));
    this.frameBox(box, new THREE.Vector3(...dirs[view]).normalize(), 0.16);
  }

  /** The picture as shown, without text overlays. */
  snapshot(): Promise<Blob | null> {
    const gizmo = this.transform.getHelper();
    const seen = gizmo.visible;
    gizmo.visible = false;
    this.renderer.render(this.scene, this.camera);
    gizmo.visible = seen;
    this.invalidate();
    return new Promise((done) => this.canvas.toBlob(done, 'image/png'));
  }

  dispose() {
    for (const e of this.entries.values()) disposeTree(e.obj);
    disposeTree(this.ground);
    this.env.dispose();
    this.controls.dispose();
    this.transform.dispose();
    this.renderer.dispose();
  }

  get project() {
    return this.lastProject;
  }
}

/** Put each name where it covers no wire, no other part and no other name: below, right, above or left of its part. */
function placeLabels(parts: { text: string; w: number; b: THREE.Box3 }[], lines: { x: number; y: number }[][]): { text: string; x: number; z: number; w: number }[] {
  const out: { text: string; x: number; z: number; w: number }[] = [];
  const pts = lines.flatMap((l) => l.slice(1).flatMap((q, i) => {
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - l[i].x, q.y - l[i].y)));
    return Array.from({ length: n + 1 }, (_, k) => ({ x: l[i].x + ((q.x - l[i].x) * k) / n, z: l[i].y + ((q.y - l[i].y) * k) / n }));
  }));
  for (const p of parts) {
    const cx = (p.b.min.x + p.b.max.x) / 2;
    const cz = (p.b.min.z + p.b.max.z) / 2;
    const spots = [
      { x: cx, z: p.b.max.z + 1.7 },
      { x: p.b.max.x + p.w / 2 + 1, z: cz },
      { x: p.b.max.x + p.w / 2 + 1, z: p.b.max.z - 1 },
      { x: cx, z: p.b.min.z - 1.7 },
      { x: p.b.min.x - p.w / 2 - 1, z: cz },
      { x: cx, z: p.b.max.z + 4.2 },
    ];
    let best = spots[0];
    let cost = Infinity;
    spots.forEach((s, i) => {
      const [x0, x1, z0, z1] = [s.x - p.w / 2 - 0.4, s.x + p.w / 2 + 0.4, s.z - 1.3, s.z + 1.3];
      let c = i * 0.5;
      for (const q of pts) if (q.x > x0 && q.x < x1 && q.z > z0 && q.z < z1) c += 1;
      for (const o of parts) if (o !== p && o.b.min.x < x1 && o.b.max.x > x0 && o.b.min.z < z1 && o.b.max.z > z0) c += 8;
      for (const o of out) if (o.x - o.w / 2 < x1 && o.x + o.w / 2 > x0 && Math.abs(o.z - s.z) < 2.2) c += 10;
      if (c < cost) [cost, best] = [c, s];
    });
    out.push({ text: p.text, w: p.w, ...best });
  }
  return out;
}

const SELECTED = new THREE.LineBasicMaterial({ color: '#4d9eff', depthTest: false, transparent: true });
const HOVERED = new THREE.LineBasicMaterial({ color: '#9fb3c8', depthTest: false, transparent: true, opacity: 0.8 });

const netlists = new WeakMap<Project, ReturnType<typeof buildNetlist>>();
/** The netlist of a project revision; the tags ask for it on every frame. */
export function buildNetlistOnce(p: Project): ReturnType<typeof buildNetlist> {
  let n = netlists.get(p);
  if (!n) netlists.set(p, (n = buildNetlist(p)));
  return n;
}

function findData<T>(o: THREE.Object3D, key: string): T | undefined {
  let v: T | undefined;
  o.traverse((x) => (v ??= x.userData[key] as T | undefined));
  return v;
}

/** A vertex of the part near its middle, so that the leader line ends on the part and not in a gap. */
function partAnchor(o: THREE.Object3D): THREE.Vector3 {
  const mid = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  let best = mid;
  let d = Infinity;
  const v = new THREE.Vector3();
  o.traverse((m) => {
    const pos = (m as THREE.Mesh).geometry?.getAttribute('position');
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 200));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(m.matrixWorld);
      const e = v.distanceToSquared(mid);
      if (e < d) {
        d = e;
        best = v.clone();
      }
    }
  });
  return best;
}
