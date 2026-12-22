# Platform audit and roadmap — 30 November 2026

Scope: the whole repository at commit `1267950`, measured against the *Electrical Engineering
Learning & Simulation Platform* brief. Every finding below was checked in the code, the tests or the
running app (Playwright at 1440×900, iPad 810×1080 and iPhone 390×844). Nothing here is estimated
unless it says so.

## 1. What exists

| Area | Implementation | Size | Tests |
|---|---|---|---|
| Frontend | React 19 + TypeScript 5.9, Vite 7, plain CSS tokens, one store (`src/state`) | ≈ 15.6 k lines TS/TSX | 128 unit/engineering/integration (Vitest) |
| Simulation | Own MNA solver: DC operating point (Newton, pnjlim, gmin and source stepping), transient (trapezoidal, BE first step), AC sweep; diode, LED, Zener, BJT (Ebers–Moll), MOSFET (level 1), op-amp macro-model, transformer, relays, logic gates, PLC Structured Text; Web Worker | 2.3 k lines | cross-checked with **ngspice** (14 tests) |
| Installation engine | Ib, voltage drop (IEC 60364-5-52 G), breaker/size suggestion, Zs/TN/TT, Icn, Iz derating, k²S² | 0.65 k lines | 21 tests, hand calculations |
| Editor | 2D schematic and plan editor, shared input system (mouse, keyboard, hand tracking), preview → confirm, undo/redo, copy/paste, rubber-band selection, snapping, autosave and snapshots, 59 library parts | ≈ 4 k lines | 10 integration + 4 e2e workflows |
| 3D | Three.js scene generated from the project model, ~40 parametric models, gizmo, section, explode, GLB/OBJ/STL export, Blender render pipeline | 1.2 k lines | 3 unit (walls) |
| Teaching | 16 worked examples, 12 animated SVG lessons, 12 quizzes (45 generated questions), lab report | 2.1 k lines | 22 tests |
| Backend (local only) | Python: webcam hand tracking (OpenCV, MediaPipe), WebSocket on 127.0.0.1, ngspice runner | 1.0 k lines | 65 tests |
| Delivery | Tauri v2 desktop (Windows/macOS/Linux installers built in CI), installable offline web app (service worker) | — | CI: tests + e2e + installer builds |
| Accounts, database, server, sharing, AI | **none** — the product is local-first: projects are files and browser storage | — | — |

## 2. Findings, by priority

### Critical (fix before anything else)

| # | Finding | Evidence | Fix |
|---|---|---|---|
| C1 | **Origin check bypass** in the local service: `origin.startswith("http://localhost")` accepts `http://localhost.attacker.example`, so any website on such a host could drive the WebSocket (hand-tracking control, ngspice runs). `file://` and every `tauri://` origin are also accepted. | `backend/nulltech_backend/server.py:217` | Parse the origin; accept only scheme + exact host `localhost`/`127.0.0.1`/`[::1]` and the app's own Tauri origins; test the bypass. |
| C2 | **ngspice include bypass**: the filter blocks `.include`/`.lib` but ngspice also accepts `.inc` (and `.incl…`), so a netlist could read local files into the deck. | `backend/nulltech_backend/simulation.py:24` | Block every `.inc*`, `.lib*`, `.control`, `.endc`, `codemodel`/`osdi` and `shell`; test each. |
| C3 | **No error boundary**: any exception during rendering blanks the whole app, losing unsaved state from the user's view. | no `componentDidCatch` in `src/` | App-level and panel-level boundaries with recovery (autosave is already there). |
| C4 | **Unusable on phones, broken on tablets**: the layout needs 915 px; at 390 px and 810 px the page scrolls sideways and panels are cut. | screenshots, `scrollWidth 915 > clientWidth` | Responsive shell: panels become drawers below 1100 px; learning views single-column on phones. |
| C5 | **3D renders every frame while idle** (60 fps `requestAnimationFrame` loop), costing battery and CPU on modest laptops. | `src/viewport-3d/Viewport3D.tsx:57` | Render on demand (camera/gizmo/model changes, animations only while running). |

### Accuracy

| # | Finding | Fix |
|---|---|---|
| A1 | Reference tests cover R, RC, RL, rectifier, op-amp, LED, BJT, transformer, AC RC; **no RLC tests** (series resonance, damping, step response). | Add analytic RLC transient and AC tests, and ngspice cross-checks. |
| A2 | Fixed-step transient only; step size is the user's responsibility (reported as a review item). | Local-truncation-error check with automatic step refinement, results compared with ngspice. |
| A3 | Results do not distinguish *theoretical* (hand formula) from *simulated* values in the UI, and calculation steps are shown only for installation circuits. | "Theory vs simulation" panel per measurement with the formula and the error. |
| A4 | No mesh analysis or equivalent-resistance tool for teaching. | Network-analysis tool: Req between two nodes (test-source method on the MNA model), mesh currents for planar circuits, with steps. |
| A5 | Device models are first-order (no capacitances, no op-amp bandwidth/slew, level-1 MOSFET). Documented in `known-limitations.md`. | Optional ngspice engine in the app for full SPICE models; label which engine produced each result. |

### Functional gaps against the brief

| Brief section | State |
|---|---|
| 3 Circuit designer | Mostly present. Missing: motors/machines and sensors in the electronic library, drag-and-drop from the library (click-to-place only), copy/paste between projects. |
| 4 Accuracy engine | Present (DC/AC/transient, validation of floating nodes, shorted sources, missing ground, singular matrices). Gaps A1–A5. |
| 5 3D laboratory | Parametric models, no internal/exploded mechanisms (relay armature, motor rotor, transformer windings), animation only for LED glow/coil state. |
| 6 Teaching engine | Animated lessons + quizzes exist. Missing: objectives, prerequisites, step-by-step mode, real-world application, checkpoints, practical challenge, final assessment per lesson. |
| 7 Course management | Missing (lessons are code). |
| 8 AI tutor | Rule-based offline assistant only. |
| 9 Accounts/RBAC | Missing. |
| 10 Projects/collaboration | Local files, snapshots and autosave only; no sharing, versions or comments. |
| 11 Assessment/analytics | Quizzes without saved progress, question banks, timed exams or analytics. |
| 12 Interface structure | One workspace; no Home/Learn/Courses/Projects navigation. |
| 13 Instruments | Probes, ammeter, waveform plot. Missing: multimeter, oscilloscope, function generator, power meter, spectrum view. |
| Extra ideas | Fault-finding challenges, virtual instruments and industrial panels fit the current engine; a digital twin needs hardware I/O. |

### Visual

| # | Finding |
|---|---|
| V1 | Fonts are named (IBM Plex) but **never loaded**, so every platform falls back to its system font. |
| V2 | Palette differs from the brief (`#0B0E12`/`#2BD97A` vs `#10151D`/`#25D9A0`, info `#4D9EFF`, warn `#FFB547`, error `#F05D69`). |
| V3 | Stylesheet mixes tokens with literal spacings (6, 10, 3 px); no single spacing scale in use. |
| V4 | No navigation beyond the menu bar; learning content lives in dialogs. |

### Architecture

* The client is well layered (project model → simulation/calculation → views) and the engine runs in a Web Worker. Keep it: it is what makes the desktop and offline app work.
* Everything multi-user (accounts, roles, sharing, courses, analytics, AI tutor) needs a **server**, which does not exist. Recommended: a separate TypeScript service (Fastify) with PostgreSQL, Argon2id password hashing, HTTP-only session cookies, server-side RBAC on every route, audit log table, project versions as immutable rows. The client stays usable offline and syncs when signed in. The AI tutor runs on the server, with the simulator as a tool so that every number it states comes from a simulation run.
* Decisions that need the owner: where it is hosted, the email provider (verification, recovery), the AI provider and key, and who is the first Super Admin.

## 3. Roadmap

Each phase ends with tests, regression run (unit, engineering, ngspice, e2e), documentation and a list of what remains.

| Phase | Content | Depends on |
|---|---|---|
| **1** Audit (this document) + critical fixes C1–C5 | done in this round, see §4 | — |
| **2** Accuracy | A1 RLC references, A4 Req/mesh tool with steps, A3 theory-vs-simulation, A2 step control, units everywhere | — |
| **3** Editor | drag-and-drop placement, sensors/motors with models, instruments (DMM, oscilloscope, generator) | 2 |
| **4** 3D laboratory | mechanism models tied to simulation state (relay, contactor, motor, transformer, capacitor, diode/BJT cutaways), on-demand rendering, LOD | 3 |
| **5** Teaching | lesson structure (objectives → assessment), step mode, checkpoints, practical challenges, fault-finding challenges | 2, 3 |
| **6** Server, accounts, RBAC | as in §2 Architecture | owner decisions |
| **7** Projects and collaboration | cloud projects, versions, sharing, comments, forks | 6 |
| **8** AI tutor, assessment, analytics | tutor with simulator tools, question banks, exams, progress | 6, 7 |
| **9** UI/UX | brief's palette and fonts (bundled, offline), navigation shell, responsive layouts, empty/loading states | can run alongside |
| **10** Performance, security, final testing | load tests, security review, accessibility pass | all |

## 4. Done in this round

| Item | Result | Verified by |
|---|---|---|
| C1 origin bypass | origin parsed and compared exactly (localhost, 127.0.0.1, [::1], the desktop app's own origins) | backend test with 8 look-alike origins |
| C2 ngspice include bypass | `.inc*`, `.lib*`, `.control`, code models, `source`, `shell` refused, including after `+` continuations | backend test against real ngspice, 10 directives |
| C3 error boundaries | app, panels, dialogs, menu/toolbar/status bar (one-line fallback); "Try again" and "Reload" | fault injection in the running app: a corrupt part disables only the three panels that read it |
| C4 responsive | below 1100 px: drawers for library and properties, wrapping menu bar, menus stay on screen, dropdown instead of lists in dialogs, full-screen dialogs on phones | no horizontal overflow at 390, 810 and 1440 px; menus and quiz reachable on phone and tablet |
| C5 idle 3D | draws only on change (plus 1 frame/s safety) | 3 frames in 3 s idle (was ≈ 180); 90 frames during a 0.5 s orbit |
| A1 RLC references | underdamped step response (vC and iL) and series-resonance frequency response against closed form; step response against ngspice | 3 + 1 new tests: error < 0.1 % of the step, < 0.01 dB, phase within 0.01° |

Regression run after the round: 132 frontend tests, 67 backend tests, 15 ngspice cross-checks, 4/4 end-to-end
workflows, TypeScript and production build clean.

Still open from §2: A2–A5, all functional gaps, V1–V4, and the server-side architecture (needs the owner's
decisions listed in §2 *Architecture*).

## 5. Phase 6 progress (accounts and roles)

Done: `server/` (Fastify + PostgreSQL) with registration, e-mail verification, sign-in sessions, password
reset and change, invitations, five roles with server-side checks, suspension, deletion, data export,
rate limiting, lockout, CSRF and header protection, audit log, Super Admin bootstrap from
`SUPER_ADMIN_EMAIL`; in-app Account and Administration dialogs; Docker image and compose file.
Verified by 17 server tests against PostgreSQL and a browser run of the full flow.

Open in Phase 6: platform settings and system monitoring pages for the Super Admin, security-policy
settings (session length, verification) in the UI, per-instructor classrooms (comes with courses).
Needs the owner: the host and the SMTP provider (see docs/installation/server.md).

## 6. "Fix all" round (1 December 2026)

| Item | Result | Verified by |
|---|---|---|
| V1 fonts | Inter, IBM Plex Sans and JetBrains Mono bundled (Latin subsets precached for offline use) | build; visual check in both themes |
| V2 palette | brief's dark palette; light theme text pairs ≥ 4.5:1 | contrast measured for every text/background pair |
| A2 step control (partial) | Richardson step-error estimate on every transient; warning above 1 % of a trace's range | RLC tests: the estimate brackets the true error |
| A3 theory vs simulation | table for 10 worked examples, evaluated with the circuit's current values, exact vs approximation tolerances | 13 tests |
| A4 equivalent resistance (partial) | nodal analysis with a 1 A test current, series–parallel reduction steps, source/L/C/switch treatment | 5 tests incl. a bridge; mesh currents not done |
| §13 instruments | function generator, oscilloscope (two channels, trigger, measurements, FFT), multimeter | 10 tests; square-wave harmonics within 1 % of 4A/(nπ); ngspice RC cross-check within 1 % |
| §6 teaching | objectives, prerequisites, application per lesson; step-by-step mode; 4 design challenges checked by simulation; 4 fault-finding challenges | 14 tests: each challenge fails unedited and passes with the hand answer; each fault shows its symptom |
| §3 library | potentiometer, LDR, NTC, permanent-magnet DC motor; drag-and-drop from the library | 7 tests; motor steady state against the closed form, start-up against ngspice within 1 % |
| §5 3D mechanisms (partial) | relay/contactor armature position, motor shaft rotation at the simulated speed, potentiometer knob | 4 tests; browser check |

Regression run after the round: 186 frontend tests (typecheck clean), 17 server tests against PostgreSQL,
67 backend tests, 4/4 end-to-end workflows, production build clean.

Still open: A2 automatic step refinement, A4 mesh analysis, A5 full SPICE device models, 3D cut-aways
(transformer, capacitor, semiconductors), course management (§7), AI tutor (§8, needs an AI provider),
cloud projects and collaboration (§10), saved progress, question banks and exams (§11), navigation shell
(§12, V4), spacing scale (V3). Needs the owner: hosting, SMTP provider, AI provider.

## 7. Live circuit round (22 December 2026)

| Item | Result | Verified by |
|---|---|---|
| Live schematic | current in every wire and pin from the solution, voltage colours, transient playback, canvas switches, value sliders with one undo step per drag | KCL at every wire joint of all 15 circuit examples and every frame; RC charging current against the closed form; browser workflow 6 |
| A2 step refinement | step halved until the estimated error is ≤ 0.1 % of range; output stays on the requested time grid | ringing RLC against the closed form from a step that is far too coarse |
| A4 network analysis | node-voltage equations with supernodes, mesh-current equations, both with symbols and numbers | 5 examples, two-source network, supernode with current source, unbalanced bridge: the two methods agree to 1e-9 and with the simulator to 0.1 % |
| Saved progress (§11, partial) | lessons, best quiz scores and challenges in the browser; start screen with the next step in each | unit test for damaged data; reload in workflow 6 |

Regression run after the round: 223 frontend tests including the ngspice cross-checks, 67 backend tests,
5/5 end-to-end workflows, typecheck and production build clean. The server was not changed and its tests
were not run in this round.

## 8. 3D round (22 December 2026)

| Item | Result | Verified by |
|---|---|---|
| §5 3D laboratory | all parts remodelled; cut-away view with named internal parts (transformer, capacitor, diode, transistor, IC, relay, contactor, motors, breaker, switches, water heater) | geometry of every part type in 4 looks; metal at every pin; relay contact on NC / NO; browser workflow 7 |
| Live 3D | wire currents, voltage colours, LED and lamp light, playback shared with 2D, switches, hover readings | browser workflow 7; both views show the same instant in split view |
| Circuit board | board, pads, printed names placed clear of wires, crossing wires of different nets no longer touch | routing tests on all examples |
| Floor plans | devices on their walls, walls open to the viewer, no flickering shadows | mounting test on the sample flat; full-height walls in exports |

Fixed on the way: a switch operated in the simulation did not move in 3D, and the section plane did not cut parts
that were built before it was switched on.
