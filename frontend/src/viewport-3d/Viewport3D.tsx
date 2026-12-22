import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildNetlistOnce, Scene3D } from './scene3d';
import { spreadLabels } from './view-math';
import { formatSI } from '../calculations/units';
import { getDef } from '../component-library/library';
import { pinKey } from '../project-model/connectivity';
import { resultIsCurrent } from '../simulation/current';
import { subscribePlayback } from '../simulation/playback';
import { toggleDevice } from '../simulation/run';
import { LiveBar, useLiveFlow } from '../viewport-2d/LiveBar';

import { exportGLB, exportOBJ, exportSTL } from './export3d';
import { store, setView, useStore, log } from '../state/store';
import { registerAdapter, type InputSource } from '../input-system/input';
import { execute } from '../history/history';
import { moveEntities, updateComponent } from '../project-model/operations';
import { download } from '../app/file-ops';
import { Icon } from '../components/Icon';

let activeScene: Scene3D | null = null;
export const get3DScene = () => activeScene;

export async function export3D(kind: 'glb' | 'gltf' | 'obj' | 'stl'): Promise<void> {
  const sc = activeScene;
  if (!sc) {
    log('warn', 'Open the 3D view once before exporting a 3D model.');
    return;
  }
  const name = (store.get().project.meta.name || 'model').replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase();
  await sc.withFullWalls(async () => {
  if (kind === 'glb') download(`${name}.glb`, new Blob([(await exportGLB(sc.root, true)) as ArrayBuffer], { type: 'model/gltf-binary' }));
  else if (kind === 'gltf') download(`${name}.gltf`, JSON.stringify(await exportGLB(sc.root, false)), 'model/gltf+json');
  else if (kind === 'obj') download(`${name}.obj`, exportOBJ(sc.root), 'text/plain');
  else {
    const dv = exportSTL(sc.root) as DataView;
    download(`${name}.stl`, new Blob([dv.buffer as ArrayBuffer], { type: 'model/stl' }));
  }
  });
  log('info', `Exported ${kind.toUpperCase()} (${sc.root.children.length} objects)`, true);
}

/** Solved flow for the 3D view: only with the live view on and a result that fits the circuit. */
function liveFlow() {
  const s = store.get();
  return s.view.live && resultIsCurrent(s) && s.sim.result?.ok && s.sim.result.kind !== 'ac' ? s.sim.result.flow ?? null : null;
}

/** Name, value and (for two-terminal parts) voltage, current and power at the instant on screen. */
function describe(sc: Scene3D, id: string): string[] {
  const s = store.get();
  const p = s.project;
  const c = p.components[id];
  if (!c) return p.rooms[id] || p.wires[id] ? [] : p.cables[id] ? [p.circuits[p.cables[id].circuitId]?.name ?? 'Cable'] : [];
  const def = getDef(c.type);
  const out = [`${c.ref} · ${def.name}`];
  const value = def.valueLabel?.(c.properties);
  if (value) out.push(value);
  const flow = liveFlow();
  if (flow && def.pins.length === 2) {
    const [a, b] = def.pins.map((q) => pinKey(id, q.id));
    const nets = buildNetlistOnce(p).pinNet;
    const v = (k: string) => flow.nets[nets.get(k) ?? '']?.[sc.liveFrame] ?? 0;
    const i = flow.pins[a]?.[sc.liveFrame];
    const u = v(a) - v(b);
    const z = (x: number, lim: number) => (Math.abs(x) < lim ? 0 : x);
    if (i !== undefined) out.push(`${formatSI(z(u, 1e-9), 'V', 3)}   ${formatSI(z(i, 1e-12), 'A', 3)}   ${formatSI(z(u * i, 1e-15), 'W', 3)}`);
  }
  return out;
}

/** Place the readings, room names and part callouts over the picture. Runs after every drawn frame. */
function layoutTags(sc: Scene3D, host: HTMLElement, svg: SVGSVGElement) {
  const tags = sc.tags();
  const W = host.clientWidth;
  const H = host.clientHeight;
  const old = new Map([...host.querySelectorAll<HTMLElement>('[data-tag]')].map((e) => [e.dataset.tag!, e]));
  const parts: { el: HTMLElement; x: number; y: number }[] = [];
  for (const t of tags) {
    let el = old.get(t.key);
    if (!el) {
      el = document.createElement('div');
      el.dataset.tag = t.key;
      host.appendChild(el);
    }
    old.delete(t.key);
    el.className = `tag3d ${t.kind}`;
    if (el.textContent !== t.text) el.textContent = t.text;
    const q = sc.toScreen(t.pos);
    const on = !!q && q.x > -50 && q.x < W + 50 && q.y > -20 && q.y < H + 20;
    el.hidden = !on;
    if (!on) continue;
    if (t.kind === 'part') parts.push({ el, x: q!.x, y: q!.y });
    else el.style.transform = `translate(${q!.x.toFixed(1)}px, ${q!.y.toFixed(1)}px) translate(-50%, ${t.kind === 'room' ? '-50%' : '-100%'})`;
  }
  old.forEach((e) => e.remove());
  // callouts: two columns beside the part, in the vertical order of what they point at
  const lines: string[] = [];
  if (parts.length) {
    const byX = [...parts].sort((a, b) => a.x - b.x);
    const half = Math.ceil(parts.length / 2);
    const lo = byX[0].x;
    const hi = byX[byX.length - 1].x;
    const gap = Math.max(60, W * 0.09);
    const top = 56;
    for (const [col, side] of [[byX.slice(0, half), -1], [byX.slice(half), 1]] as const) {
      const ys = spreadLabels(col.map((q) => q.y), 25, top, H - 64);
      col.forEach((q, i) => {
        const w = q.el.offsetWidth;
        const x = side < 0 ? Math.max(8, lo - gap - w) : Math.min(W - w - 8, hi + gap);
        q.el.style.transform = `translate(${x.toFixed(1)}px, ${ys[i].toFixed(1)}px) translate(0, -50%)`;
        const edge = side < 0 ? x + w : x;
        lines.push(`M${edge.toFixed(1)} ${ys[i].toFixed(1)}L${(edge - side * 12).toFixed(1)} ${ys[i].toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`);
      });
    }
  }
  svg.firstElementChild!.setAttribute('d', lines.join(''));
  const dots = parts.map((q) => `M${(q.x - 0.01).toFixed(2)} ${q.y.toFixed(1)}h0.02`).join('');
  svg.lastElementChild!.setAttribute('d', dots);
}

/** 3D viewport: orbit/pan/zoom, picking into the shared selection, move gizmo committing to the model. */
export function Viewport3D() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<Scene3D | null>(null);
  const view = useStore((s) => s.view);
  const projectId = useStore((s) => s.project.meta.id);
  const [measure, setMeasure] = useState(false);
  const measureRef = useRef<THREE.Vector3[]>([]);
  const [measureText, setMeasureText] = useState('');
  const tagsRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const isInst = useStore((s) => s.project.type === 'installation');
  const live = useLiveFlow();
  const handDrag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    let sc: Scene3D;
    try {
      sc = new Scene3D(canvas);
    } catch (e) {
      log('error', `WebGL is not available: ${(e as Error).message}`);
      return;
    }
    sceneRef.current = sc;
    activeScene = sc;
    // test / automation hook (same object as main.tsx's window.__ntcs)
    const hook = (window as unknown as { __ntcs?: Record<string, unknown> }).__ntcs;
    if (hook) hook.scene3d = sc;
    const bg = getComputedStyle(canvas).getPropertyValue('--viewport3d-bg').trim() || '#11151a';
    sc.setBackground(bg);
    sc.onDraw = () => {
      if (tagsRef.current && svgRef.current) layoutTags(sc, tagsRef.current, svgRef.current);
    };
    let raf = 0;
    // the loop only draws when the view or the model changed (Scene3D.render), so an idle 3D view costs almost nothing
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      sc.render(now);
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => {
      const r = wrapRef.current!.getBoundingClientRect();
      sc.resize(r.width, r.height);
    });
    ro.observe(wrapRef.current!);

    // commit gizmo moves to the authoritative model (2D updates automatically)
    sc.transform.addEventListener('dragging-changed', (ev) => {
      const dragging = (ev as unknown as { value: boolean }).value;
      sc.controls.enabled = !dragging;
      if (dragging) return;
      const obj = sc.transform.object;
      if (!obj) return;
      const id = obj.userData.entityId as string;
      const c = store.get().project.components[id];
      if (!c) return;
      const g = store.get().project.settings.gridMm;
      const snap = (v: number) => (store.get().project.settings.snapToGrid ? Math.round(v / g) * g : v);
      const dx = snap(obj.position.x) - c.position.x;
      const dz = snap(obj.position.z) - c.position.y;
      const elev = Math.max(0, Math.round(obj.position.y));
      if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6 && Math.abs(elev - c.elevation) < 1e-6) return;
      execute(`Move ${c.ref} (3D)`, (p) => {
        let q = moveEntities(p, [id], { x: dx, y: dz });
        if (Math.abs(elev - c.elevation) > 1e-6) q = updateComponent(q, id, { elevation: elev });
        return q;
      });
    });

    const sync = () => {
      const s = store.get();
      sc.sync(s.project, { realistic: s.view.realistic, exploded: s.view.exploded, hidden: new Set(s.view.hidden3d), section: s.view.section, sim: resultIsCurrent(s) ? s.sim.result : null, selection: new Set(s.selection), cutaway: s.view.cutaway, labels: s.view.labels3d, walls: s.view.walls3d, states: s.sim.states, flow: liveFlow() });
      const sel = s.selection.length === 1 ? s.selection[0] : null;
      // the opened part is for looking at; the move handles would cover it
      sc.attachTransform(sel && s.project.components[sel] && !s.view.cutaway ? sel : null);
    };
    let last: unknown[] = [];
    const unsub = store.subscribe(() => {
      const s = store.get();
      const v = s.view;
      const key = [s.project, v.realistic, v.exploded, v.hidden3d, v.section, v.cutaway, v.labels3d, v.walls3d, v.live, s.sim.result, s.sim.forProject, s.sim.states, s.selection];
      if (key.every((k, i) => k === last[i])) return;
      last = key;
      sync();
    });
    sync();
    setTimeout(() => sc.fit(undefined, true), 0);
    const unplay = subscribePlayback(() => sc.invalidate());

    const unreg = registerAdapter({
      kind: '3d',
      normalizedToWorld: () => null,
      tolerance: () => 1,
      zoomAt: (f) => {
        const t = sc.controls.target;
        const d = sc.camera.position.clone().sub(t).multiplyScalar(1 / f);
        sc.camera.position.copy(t.clone().add(d));
      },
      panBy: (dx, dy) => {
        const dist = sc.camera.position.distanceTo(sc.controls.target);
        const right = new THREE.Vector3().setFromMatrixColumn(sc.camera.matrix, 0).multiplyScalar(dx * dist);
        const up = new THREE.Vector3().setFromMatrixColumn(sc.camera.matrix, 1).multiplyScalar(-dy * dist);
        sc.camera.position.add(right).add(up);
        sc.controls.target.add(right).add(up);
      },
      rawPointer: (phase, nx, ny, source: InputSource) => {
        // hand: pinch-drag orbits, pinch-tap selects
        if (phase === 'down') handDrag.current = { x: nx, y: ny, moved: false };
        else if (phase === 'move' && handDrag.current) {
          const dx = nx - handDrag.current.x;
          const dy = ny - handDrag.current.y;
          if (Math.hypot(dx, dy) > 0.01) handDrag.current.moved = true;
          const t = sc.controls.target;
          const offset = sc.camera.position.clone().sub(t);
          const sph = new THREE.Spherical().setFromVector3(offset);
          sph.theta -= dx * Math.PI * 2;
          sph.phi = Math.min(Math.max(sph.phi - dy * Math.PI, 0.05), Math.PI - 0.05);
          sc.camera.position.copy(t.clone().add(new THREE.Vector3().setFromSpherical(sph)));
          handDrag.current.x = nx;
          handDrag.current.y = ny;
        } else if (phase === 'up') {
          if (handDrag.current && !handDrag.current.moved) {
            const hit = sc.pick(nx * 2 - 1, -(ny * 2 - 1));
            store.set({ selection: hit && hit.id ? [hit.id] : [] });
          }
          handDrag.current = null;
        }
        void source;
      },
      fit: () => sc.fit(new Set(store.get().selection)),
    });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      unsub();
      unplay();
      unreg();
      sc.dispose();
      if (activeScene === sc) activeScene = null;
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc) return;
    const bg = getComputedStyle(canvasRef.current!).getPropertyValue('--viewport3d-bg').trim() || '#11151a';
    sc.setBackground(bg);
  }, [view.theme]);

  useEffect(() => {
    sceneRef.current?.setOrtho(view.ortho);
  }, [view.ortho]);

  useEffect(() => {
    setTimeout(() => sceneRef.current?.fit(undefined, true), 50);
  }, [projectId]);

  // what is under the pointer; the picking itself is done at most once per frame
  const hover = useRef(0);
  const onHover = (e: React.PointerEvent) => {
    const tip = tipRef.current;
    if (!tip) return;
    cancelAnimationFrame(hover.current);
    if (e.pointerType === 'touch' || e.buttons) {
      tip.hidden = true;
      return;
    }
    const r = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    hover.current = requestAnimationFrame(() => {
      const sc = sceneRef.current;
      if (!sc || sc.transform.dragging) return;
      const id = sc.pick((x / r.width) * 2 - 1, 1 - (y / r.height) * 2)?.id ?? null;
      const text = id ? describe(sc, id) : [];
      sc.setHover(text.length ? id : null);
      canvasRef.current!.style.cursor = id ? 'pointer' : '';
      tip.hidden = !text.length;
      tip.replaceChildren(...text.map((t) => Object.assign(document.createElement('div'), { textContent: t })));
      tip.style.transform = `translate(${Math.min(x + 14, r.width - tip.offsetWidth - 6)}px, ${Math.min(y + 14, r.height - tip.offsetHeight - 6)}px)`;
    });
  };
  const endHover = () => {
    cancelAnimationFrame(hover.current);
    if (tipRef.current) tipRef.current.hidden = true;
    sceneRef.current?.setHover(null);
  };
  /** Double-click: operate a switch, otherwise move in on the part. */
  const onDoubleClick = (e: React.MouseEvent) => {
    const sc = sceneRef.current;
    if (!sc || measure) return;
    const r = canvasRef.current!.getBoundingClientRect();
    const id = sc.pick(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2)?.id;
    if (id && !toggleDevice(id)) sc.fit(new Set([id]));
  };
  const savePicture = async () => {
    const blob = await sceneRef.current?.snapshot();
    if (!blob) return log('error', 'The picture could not be created.');
    const name = (store.get().project.meta.name || 'model').replace(/[^A-Za-z0-9_-]+/g, '-').toLowerCase();
    download(`${name}-3d.png`, blob);
    log('info', '3D picture saved', true);
  };

  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    down.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const sc = sceneRef.current;
    if (!sc || !down.current || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 4;
    down.current = null;
    if (moved || sc.transform.dragging) return;
    const r = canvasRef.current!.getBoundingClientRect();
    const hit = sc.pick(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    if (measure) {
      if (!hit) return;
      measureRef.current.push(hit.point.clone());
      if (measureRef.current.length === 2) {
        const [a, b] = measureRef.current;
        const d = a.distanceTo(b);
        const unit = store.get().project.settings.displayUnit;
        setMeasureText(`${unit === 'm' ? `${(d / 1000).toFixed(3)} m` : `${d.toFixed(2)} mm`}  (Δx ${(b.x - a.x).toFixed(1)}, Δy ${(b.z - a.z).toFixed(1)}, Δz ${(b.y - a.y).toFixed(1)} mm)`);
        if (sc.measureLine) sc.scene.remove(sc.measureLine);
        sc.measureLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: '#ffb547', depthTest: false }));
        sc.scene.add(sc.measureLine);
        measureRef.current = [];
      } else setMeasureText('Pick the second point…');
      return;
    }
    if (hit && hit.id) {
      const sel = store.get().selection;
      store.set({ selection: e.shiftKey ? (sel.includes(hit.id) ? sel.filter((x) => x !== hit.id) : [...sel, hit.id]) : [hit.id] });
    } else if (!e.shiftKey) store.set({ selection: [] });
  };

  const sel = useStore((s) => s.selection);
  return (
    <div ref={wrapRef} className="viewport viewport-3d" data-testid="viewport-3d" onPointerEnter={() => setView({ active: '3d' })}>
      <canvas ref={canvasRef} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerMove={onHover} onPointerLeave={endHover} onDoubleClick={onDoubleClick} aria-label="3D engineering viewport" />
      <svg ref={svgRef} className="tag3d-lines" aria-hidden="true"><path className="lead" /><path className="dot" /></svg>
      <div ref={tagsRef} className="tag3d-host" />
      <div ref={tipRef} className="tip3d" role="status" hidden />
      <div className="vp3d-toolbar" role="toolbar" aria-label="3D view controls">
        <button title="Fit to project" onClick={() => sceneRef.current?.fit()}>
          <Icon name="fit" />
        </button>
        <button title="Fit to selection" disabled={!sel.length} onClick={() => sceneRef.current?.fit(new Set(sel))}>
          <Icon name="target" />
        </button>
        <span className="sep" />
        {(['top', 'front', 'side', 'iso'] as const).map((p) => (
          <button key={p} className="text" title={`${p} view`} onClick={() => sceneRef.current?.preset(p)}>
            {p === 'iso' ? 'ISO' : p[0].toUpperCase() + p.slice(1)}
          </button>
        ))}
        <button className={`text ${view.ortho ? 'on' : ''}`} title="Orthographic / perspective" onClick={() => setView({ ortho: !view.ortho })}>
          {view.ortho ? 'Ortho' : 'Persp'}
        </button>
        <span className="sep" />
        <button className={`text ${view.realistic ? 'on' : ''}`} title="Realistic / simplified materials" onClick={() => setView({ realistic: !view.realistic })}>
          {view.realistic ? 'Realistic' : 'Simple'}
        </button>
        <button className={`text ${view.cutaway ? 'on' : ''}`} aria-pressed={view.cutaway} title="Open the housings to show the construction. Select a part to name what is inside." onClick={() => setView({ cutaway: !view.cutaway })}>
          Cut-away
        </button>
        <button className={`text ${view.labels3d ? 'on' : ''}`} aria-pressed={view.labels3d} title="Names, values and readings" onClick={() => setView({ labels3d: !view.labels3d })}>
          Labels
        </button>
        {isInst && (
          <label className="slider" title="Walls">
            Walls
            <select value={view.walls3d} onChange={(e) => setView({ walls3d: e.target.value as typeof view.walls3d })}>
              <option value="auto">Open to viewer</option>
              <option value="full">Full height</option>
              <option value="low">Low</option>
            </select>
          </label>
        )}
        {!isInst && <label className="slider" title="Exploded view">
          Explode
          <input type="range" min={0} max={3} step={0.1} value={view.exploded} onChange={(e) => setView({ exploded: Number(e.target.value) })} />
        </label>}
        <label className="slider" title="Horizontal section height">
          <input type="checkbox" checked={view.section !== null} onChange={(e) => setView({ section: e.target.checked ? (store.get().project.type === 'installation' ? 1500 : 6) : null })} />
          Section
          {view.section !== null && <input type="range" min={store.get().project.type === 'installation' ? 100 : 0.5} max={store.get().project.type === 'installation' ? 3200 : 20} step={store.get().project.type === 'installation' ? 50 : 0.5} value={view.section} onChange={(e) => setView({ section: Number(e.target.value) })} />}
        </label>
        <span className="sep" />
        <button className="text" title="Hide selected" disabled={!sel.length} onClick={() => setView({ hidden3d: [...new Set([...view.hidden3d, ...sel])] })}>
          Hide
        </button>
        <button
          className="text"
          title="Isolate selected"
          disabled={!sel.length}
          onClick={() => {
            const p = store.get().project;
            setView({ hidden3d: Object.keys(p.components).filter((id) => !sel.includes(id)) });
          }}
        >
          Isolate
        </button>
        <button className="text" title="Show all" disabled={!view.hidden3d.length} onClick={() => setView({ hidden3d: [] })}>
          Show all
        </button>
        <button
          className={`text ${measure ? 'on' : ''}`}
          title="Measure distance between two picked points"
          onClick={() => {
            setMeasure(!measure);
            measureRef.current = [];
            setMeasureText(measure ? '' : 'Pick the first point…');
          }}
        >
          Measure
        </button>
        <button title="Save picture (PNG)" aria-label="Save picture (PNG)" onClick={() => void savePicture()}>
          <Icon name="download" />
        </button>
      </div>
      {measureText && <div className="vp3d-measure">{measureText}</div>}
      {view.cutaway && !sel.length && !isInst && <div className="vp3d-note">Click a part to name what is inside</div>}
      {live && view.mode === '3d' ? <LiveBar /> : <div className="vp3d-hint">Drag: orbit · Right-drag: pan · Wheel: zoom · Click: select · Double-click: zoom in or operate a switch</div>}
    </div>
  );
}
