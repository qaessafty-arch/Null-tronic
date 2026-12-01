/**
 * Lesson structure: learning objectives, prerequisites and a real-world application for every
 * animated lesson. Kept separate from the animation code so it can be reviewed by an instructor.
 */
export interface LessonStructure {
  objectives: string[];
  /** lesson ids (or plain topics) to study first */
  prerequisites: string[];
  application: string;
}

export const STRUCTURE: Record<string, LessonStructure> = {
  'ohms-law': {
    objectives: ['State the relationship I = V/R and use it to find any one of V, I or R.', 'Calculate the power dissipated in a resistor with P = V·I = I²R = V²/R.', 'Explain why doubling the resistance halves the current at a fixed voltage.'],
    prerequisites: ['Charge, voltage and current as quantities', 'SI prefixes (m, k, M)'],
    application: 'Choosing a resistor with enough power rating for a heater, a current-sense shunt or a pull-up.',
  },
  kirchhoff: {
    objectives: ['Apply Kirchhoff’s current law at a node and the voltage law around a loop.', 'Write and solve the node equation for a circuit with two sources.', 'Check a result by confirming that the loop voltages sum to zero.'],
    prerequisites: ['ohms-law'],
    application: 'Working out how two supplies (for example a charger and a battery) share a load.',
  },
  'led-diode': {
    objectives: ['Describe forward conduction and reverse blocking in a diode.', 'Size a series resistor for a required LED current.', 'Explain why an LED needs current limiting rather than a fixed voltage.'],
    prerequisites: ['ohms-law'],
    application: 'Indicator lamps on control panels and status LEDs on circuit boards.',
  },
  'bjt-switch': {
    objectives: ['Explain how a small base current controls a larger collector current.', 'Choose a base resistor that drives the transistor into saturation.', 'Identify cut-off and saturation from the simulated operating point.'],
    prerequisites: ['led-diode'],
    application: 'Switching a relay coil or a lamp from a microcontroller output.',
  },
  'rc-charging': {
    objectives: ['Define the time constant τ = R·C.', 'Predict the capacitor voltage after one, three and five time constants.', 'Relate the charging current to the voltage across the resistor.'],
    prerequisites: ['ohms-law'],
    application: 'Power-on reset delays, switch debouncing and simple timing circuits.',
  },
  rectifier: {
    objectives: ['Explain how a diode converts AC into pulsating DC.', 'Estimate the ripple voltage of a capacitor-filtered rectifier.', 'Account for the diode forward drop in the peak output voltage.'],
    prerequisites: ['led-diode', 'rc-charging'],
    application: 'The input stage of AC adapters and DC power supplies.',
  },
  'inverting-amp': {
    objectives: ['Apply the virtual-earth idea to an inverting amplifier.', 'Calculate the gain Av = −Rf/Rin.', 'Explain why the output is inverted and limited by the supply rails.'],
    prerequisites: ['kirchhoff'],
    application: 'Scaling a sensor signal to the input range of an analogue-to-digital converter.',
  },
  'seal-in': {
    objectives: ['Trace the current path through start, stop and hold-in contacts.', 'Explain why the contactor stays energised after START is released.', 'Explain why STOP is wired normally closed (fail-safe).'],
    prerequisites: ['Relays and contactors (coil and contacts)'],
    application: 'Direct-on-line motor starters on pumps, fans and conveyors.',
  },
  'plc-scan': {
    objectives: ['Describe the PLC scan cycle: read inputs, execute logic, write outputs.', 'Translate a seal-in circuit into ladder logic.', 'Explain why an input change is seen only at the next scan.'],
    prerequisites: ['seal-in'],
    application: 'Replacing hard-wired relay logic in machine control.',
  },
  'logic-gates': {
    objectives: ['Read the truth tables of AND, OR and NOT.', 'Combine gates to implement a simple condition.', 'Relate logic levels to voltages.'],
    prerequisites: ['Binary numbers'],
    application: 'Interlocks such as “guard closed AND start pressed”.',
  },
  'voltage-drop': {
    objectives: ['Calculate the voltage drop on a cable from its length, cross-section and current.', 'Compare the drop with the permitted limit.', 'Choose a larger cross-section when the limit is exceeded.'],
    prerequisites: ['ohms-law'],
    application: 'Sizing final circuits in building installations so equipment receives adequate voltage.',
  },
  'earth-fault': {
    objectives: ['Trace the earth-fault loop from the supply through the fault and back.', 'Explain how the loop impedance sets the fault current.', 'Explain why the protective device must disconnect within the required time.'],
    prerequisites: ['voltage-drop'],
    application: 'Verifying automatic disconnection of supply in low-voltage installations.',
  },
};
