# NULL-TECH CIRCUIT STUDIO

Electrical engineering design, simulation and visualisation: electronic circuits, building
electrical installations and control circuits, in 2D and 3D, driven by mouse/keyboard **or**
webcam hand tracking.

> Engineering assistance software. No result in this application means "safe" or "compliant".
> Every design must be verified by a qualified engineer against the applicable standards.

## What works today

| Area | Status |
|---|---|
| Authoritative project model (one model → 2D, 3D, drawings, exports, simulation) | ✅ tested |
| Component library: 64 parts (passives, potentiometer, sources incl. function generator, sensors (LDR, NTC), semiconductors, op-amp, logic, relays, DC motor, installation devices, control devices, PLC I/O); click or drag onto the canvas | ✅ |
| Schematic editor: place / move / rotate / mirror / duplicate / copy / paste / delete, wires with junctions, net labels, snapping | ✅ |
| Simulator (built-in MNA): DC operating point, transient (trapezoidal), AC sweep; diodes, LEDs, Zeners, BJTs, MOSFETs, op-amps, ideal transformer, relays/contactors with pick-up/drop-out, **logic gates** (74HC / 74LS / CD4000 thresholds) | ✅ cross-validated against **ngspice** |
| Installation design: rooms, devices, circuits from boards, cables routed **through cable trays** (or orthogonal L-routes), route-based lengths, Ib, voltage drop (IEC 60364-5-52 Annex G method), breaker & conductor-size suggestions, **earth-fault loop impedance Zs and disconnection checks (TN / TT, IEC 60364-4-41)**, breaking capacity, **cable thermal withstand k²S² ≥ I²t for earth faults**, **ambient-temperature and grouping derating of Iz (IEC 60364-5-52 B.52.14/15/17)**, board/phase summaries, BOM, cost (user prices only) | ✅ tested against hand calculations |
| Control systems: start/stop seal-in, E-stop, overload, PLC I/O with a **PLC program in IEC 61131-3 Structured Text** (Boolean subset with TON/TOF timers and CTU counter) executed in the simulation, interactive buttons | ✅ |
| **3D viewport** (Three.js): about 50 modelled parts on a printed circuit board with solder pads and printed names; **live current, voltage colours and LED light in 3D**, in step with the 2D view; **cut-away view** that opens parts and names what is inside; hover readings (V, I, P); double-click to operate a switch; jumpers that hop over crossing wires; floor plans with wall-mounted devices and walls that open to the viewer; section, explode, isolate, measure, move gizmo, picture (PNG), GLB/glTF/OBJ/STL | ✅ tested: lead tips on the 2D pin coordinates for every part |
| Drawings: A0–A4/custom sheets, ISO frame with zones, title block, scales, schedules, BOM, single-line diagram; vector PDF, SVG, PNG/JPEG, browser print | ✅ |
| Exchange: native `.ntcs.json` (versioned, validated, migrated), DXF R12 export + import, SPICE export + import (subset), GLB/glTF/OBJ/STL | ✅ |
| Shared input system: mouse, keyboard, hand tracking → same tools, preview → validate → confirm/reject, undo/redo | ✅ e2e-tested |
| Hand tracking service (Python): OpenCV latest-frame capture, MediaPipe landmarks, gesture state machine, One Euro smoothing, WebSocket | ✅ logic tested; camera path needs real hardware (see limitations) |
| **Live schematic**: moving current in every wire, voltage colours, LED and lamp light, playback of transients with a time bar, switches operated by double-click, value sliders that solve again while you drag | ✅ Kirchhoff's current law checked at every wire joint of every example, in every frame |
| **Step-by-step solver** for your own DC circuit: node-voltage (with supernodes) and mesh-current equations in symbols and numbers, compared with the simulator | ✅ tested against hand calculations and each other |
| **Start screen**: new project, worked circuits with thumbnails, next lesson, quiz and challenge; progress saved in the browser | ✅ |
| **Virtual instruments**: function generator (sine, square, triangle, pulse), two-channel oscilloscope (V/div, time/div, trigger, Vpp/mean/RMS/frequency/duty, FFT), 4½-digit multimeter (DC V, DC A, Ω) | ✅ tested against closed form and ngspice |
| **Accuracy tools**: automatic transient step refinement (target 0.1 %) with an error estimate, theory-vs-simulation table for 10 examples, equivalent resistance between two nets with steps | ✅ tested |
| **Challenges**: 4 design challenges checked by simulation, 4 fault-finding challenges with a hidden fault; lessons with objectives, prerequisites, real-world use and step-by-step mode | ✅ tested |
| Local engineering assistant (offline, rule-based, proposals go through preview/validation) | ✅ |
| Desktop app (Tauri v2, native save/open dialogs) | ✅ builds & launches on Linux; installers not yet produced |
| Examples & tutorials (16), lab/engineering report | ✅ |
| **Animated lessons** for every subject (12: Ohm's law, Kirchhoff, diodes/LEDs, transistor switch, RC transients, rectifier, op-amp, seal-in control, PLC scan/TON, logic gates, voltage drop, earth-fault loop): play/pause/scrub/speed, live sliders, captions; values from the same formulas as the simulator | ✅ tested against hand calculations |
| **Quizzes** for every subject (12 quizzes, 45 questions; numeric and multiple choice, new random values on each attempt): after each answer the correct answer and a step-by-step worked solution, score at the end | ✅ every question checked over 300 random value sets |

Not implemented: IFC, PLC arithmetic and vendor protocols, short-circuit between live conductors,
selectivity, built-in ampacity tables (you enter them with their source). See
[docs/known-limitations.md](docs/known-limitations.md).

## Accounts (optional server)

`server/` adds accounts with five roles (Super Admin, Administrator, Instructor, Student, Guest),
e-mail verification, password reset, invitations, an audit log and data export; every permission is
checked on the server. Run it with `docker compose up` (see [docs/installation/server.md](docs/installation/server.md)).
Without it, the app works exactly as before, offline.

## Install the app

| Platform | How |
|---|---|
| **Windows** | `.msi` or `-setup.exe` from the *Desktop installers* workflow (GitHub ▸ Actions) or a release |
| **macOS** (Apple Silicon and Intel, one universal app) | `.dmg` from the same workflow |
| **Linux** | `.deb` (`sudo apt install ./NULL-TECH*.deb`) or the portable `.AppImage` |
| **Any browser, installable** | serve `frontend/dist` (or run `npm run preview`), open it, then *Install app* in the browser menu. After the first visit it works **offline** (lessons, quizzes, simulation, 3D) |

The installers are not code-signed yet: Windows SmartScreen and macOS Gatekeeper will warn
(Windows: *More info ▸ Run anyway*; macOS: right-click ▸ *Open*). The webcam hand-tracking
service is a separate Python program (see below); everything else runs without it.

## Quick start

```bash
# 1. the application
cd frontend
npm install
npm run dev            # http://localhost:5173

# desktop app (needs Rust + Tauri prerequisites): npm run desktop:dev

# 2. optional: hand tracking + ngspice verification service
cd ../backend
pip install -e '.[camera]'           # websockets, opencv-python, mediapipe
python -m nulltech_backend            # webcam 0, ws://127.0.0.1:8765
python -m nulltech_backend --replay demo   # no camera: scripted synthetic hand
```

In the app: **Help ▸ Examples & tutorials** opens real, simulatable projects (each with its animated lesson), **Help ▸ Animated lessons** lists every lesson by subject and **Help ▸ Quizzes** opens the quiz for each; the hand icon in the
toolbar connects the tracking service.

## Repository layout

```
frontend/   React + TypeScript + Vite application (all engineering logic is UI-independent)
  src/project-model  authoritative model, operations, connectivity, serialization
  src/simulation     MNA solver, circuit builder, SPICE export, Web Worker
  src/calculations   installation engine, validation, BOM, units
  src/drawing, printing, export   primitives → canvas / SVG / PDF / DXF
  src/input-system, engineering-tools, history   shared input → tools → undoable commands
  src/viewport-2d, viewport-3d   views derived from the model
backend/    Python local service (hand tracking, ngspice runner)
shared/     JSON schemas, input-command protocol, engineering reference data with sources
tests/e2e   browser workflows against the real app and the real service
docs/       architecture, engineering references, installation, testing, gestures, roadmap
```

## Tests

```bash
npm test            # from the repo root: frontend unit/integration/engineering, backend, e2e
```

Details and what each suite proves: [docs/testing/testing.md](docs/testing/testing.md).

## Documentation

- [Architecture & decisions](docs/architecture/overview.md)
- [Project file format](docs/engineering/project-format.md)
- [Simulation engine](docs/engineering/simulation.md)
- [Installation calculations & references](docs/engineering/calculations.md)
- [Component library](docs/engineering/component-library.md)
- [Gestures & hand tracking](docs/gestures.md)
- [Installation & release build](docs/installation/install.md)
- [Known limitations](docs/known-limitations.md) · [Roadmap](docs/roadmap.md)
