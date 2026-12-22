# Known limitations

Safety & compliance
- No result means "safe" or "compliant". Earth-fault loop impedance and disconnection conditions are
  checked for TN (Zs·Ia ≤ U0, instantaneous-trip current) and TT (RA·IΔn ≤ 50 V) only when Ze / RA are
  entered; IT systems, short-circuit between live conductors and selectivity are not implemented.
  Current-carrying capacity is checked only against user-entered table rows, corrected for ambient
  temperature (Tables B.52.14/B.52.15) and grouping (Table B.52.17 item 1, bunched circuits only;
  other arrangements need their own row, so set the count accordingly and review).
- Cable thermal withstand is checked for earth faults only (k²S² ≥ I²t with the prospective current at
  the circuit origin and t = 0.1 s, the instantaneous-trip limit). This is conservative: a failure is a
  *review* item that states the let-through the cable can take; confirm with the device's I²t data.
  Faults below the instantaneous-trip current, and line-to-line faults, are not evaluated.
- Iraqi / Kurdistan Region requirements are not encoded (the reference data is replaceable).

Simulation
- Logic gates are zero-delay combinational models (no propagation delay, no flip-flops); generic ICs/MCUs are documentation-only.
- PLC programs: Boolean Structured Text subset (assignments, IF/ELSIF/ELSE) with TON / TOF timers and the CTU up-counter. Only the Boolean output `.Q` is readable (no ET / CV), and there is no arithmetic, comparison, CTD/CTUD, edge-detect (R_TRIG) or user function block; no vendor PLC or protocol emulation.
- PLC timers follow simulation time: they act only in transient analysis, with a resolution of one time step. At the operating point no time has elapsed (reported as a review finding), and counter values are not kept between separate runs.
- Op-amps: ideal macro-model; no bandwidth, slew rate, offsets. Device capacitances are not modelled.
- Ideal transformer passes DC. The transient step is uniform (no local adaptive step or breakpoints). The app
  estimates the step error (Richardson extrapolation from a run at twice the step) and halves the step until
  the estimate is below 0.1 % of a trace's range, up to 64× or 100 000 steps, then warns if it is still above 1 %.
  Estimate and refinement are skipped for circuits with switching elements (relays, logic, PLC), for fewer
  than 20 steps and for an odd number of steps.
- Sensors are static: the LDR has no response time (power-law R = R10·(E/10 lx)^−γ), the NTC has no
  self-heating (B-parameter model). Their default γ and B are typical values marked as assumptions.
- DC motor: linear permanent-magnet model (Ra, La, k, J, viscous b, constant load torque). No brush drop,
  saturation, cogging or Coulomb friction. Default constants describe a small hobby motor and are marked as
  assumptions; use datasheet values. The installation-mode motor remains an equivalent resistance.
- Virtual instruments are ideal: the multimeter does not load the circuit and has no burden voltage; the
  ohmmeter reads the de-energised equivalent resistance of linear resistive networks only. The scope FFT uses
  the last 2^k samples of the record with a flat-top window.
- Equivalent resistance by nodal analysis and series–parallel reduction. The step-by-step solver covers
  resistors, DC voltage sources and DC current sources (L, C, switches and meters at DC); it refuses
  semiconductors, op-amps, transformers and other non-linear or dependent parts. Its loops are a shortest
  independent set, which for unusual layouts can differ from the windows of the drawing.
- Live schematic: wire currents come from the solved circuit. Where wires are drawn in a closed loop on one
  net, the split between them assumes equal conductors, so it follows drawn length. Dot speed is relative
  (square root of the current against the largest one) and is not electron speed. Transients play back up to
  601 frames per record. The supply return of op-amps, logic gates and PLC outputs is not drawn, so it is not
  animated. LED glow is relative to 20 mA, lamp glow to the largest current in the circuit. The live view is
  not updated for AC sweeps and does not apply to installation projects.

Design
- Cable routing follows cable trays (axis-aligned tray components) via a shortest-path search;
  conduits, tray fill ratios and multi-level containment are not modelled. Multi-floor buildings: the model has a `floor` field but the UI shows one floor.
- No PCB layout / breadboard placement; the 3D electronic view places parts at schematic positions.
- Dimensions are associative to points, not to entities.

Exchange
- IFC not implemented. DXF import ignores blocks (INSERT), hatches, splines, dimensions (reported).
  SPICE import supports R C L V I D Q M + `.model`; subcircuits and controlled sources are reported.
- OBJ/STL carry geometry only; glTF carries component identity in node extras.

Hand tracking
- Live webcam + MediaPipe path not covered by automated tests (no camera in CI).
- No gesture for undo/redo or tool switching yet (use keyboard/toolbar).

Platform
- Desktop app (Tauri) builds and launches on Linux; installer bundles, code signing and Windows/macOS
  builds have not been produced here, and the native save/open dialogs were compiled but not
  exercised interactively. The Python service is not yet bundled as a sidecar. In browsers, file save
  uses the File System Access API where available, otherwise downloads.
- Localisation infrastructure only (English); RTL locales need translators.

Teaching animations
- Lessons are idealised explanations (ideal diode drop in the rectifier lesson, fixed VBE/VCE(sat) in the
  transistor lesson, resistive voltage drop at unity power factor). The numbers are computed, but
  switching times are slowed down and the moving dots show the direction and relative size of the
  current, not its true speed. Open the linked example to simulate the full circuit.
- Quiz answers are accepted within ±2 % (±3–5 % where stated, e.g. estimates and the LED model) and in
  the unit asked for; the app does not convert units typed by the learner. The best score per quiz is saved in the browser.
- Progress (lessons, best quiz scores, solved challenges) is stored in the browser only: it is not tied to an
  account and is lost when site data is cleared. There is no final assessment beyond the lesson quiz. A fault in a
  fault-finding challenge is a hidden part property: it is not shown in the properties panel, but it is
  visible in the saved `.ntcs.json` file and the SPICE export uses the faulted values. Faults are open,
  short (1 mΩ) or a resistor drifted to 10× its value; two-terminal parts only.
- 3D parts are typical shapes, not manufacturer models. The cut-away view shows the principle of construction:
  proportions, turn counts, cell and pole numbers are illustrative.
- 3D live view: beads and colours use the same solved currents and the same relative speed as in 2D. Current is
  shown along wires and through two-terminal parts; inside transistors, ICs, relays, potentiometers and
  transformers it is not drawn. Relay, contactor and motor positions follow the operating point; during a
  transient they show the released, stopped position. Motor shafts turn at the
  simulated speed up to 2 rev/s and are capped above that. Armatures have no travel animation, and everything
  stands still when the system asks for reduced motion.
- A wire hopping over another one, and pads and printed names on the board, are drawing aids: there is no PCB
  layout behind them.
- On floor plans, sockets, switches, boards, air conditioners, water heaters, meters and inverters are drawn on the
  nearest wall within 700 mm, with their cable drops on that wall. The stored positions, and the cable lengths
  used in calculations, are unchanged. Floor finishes only follow the room name, and doors and windows are not
  modelled.

Screens
- Below 1100 px wide the component library and properties open as drawers. Lessons, quizzes,
  examples and simulation results work on phones; drawing circuits on a phone is possible but
  cramped, and the editor is designed for a mouse or pen on a tablet or larger.
