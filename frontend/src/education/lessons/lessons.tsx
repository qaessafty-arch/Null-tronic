/**
 * Animated teaching lessons, one or more per subject. Each lesson is a timeline (seconds of lesson
 * time) drawn as SVG from formulas in ./physics, with parameters the learner can change while it
 * plays. Timings of switching events are illustrative; the values shown are computed.
 */
import type { ReactNode } from 'react';
import { formatSI } from '../../calculations/units';
import * as ph from './physics';
import { Battery, Cap, Contact, Diode, Flow, flowSpeed, Lamp, Plot, Readout, Res, SineSource, Wire, type Pt } from './svg';

export type Params = Record<string, number | string>;
export interface Param {
  key: string;
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  def: number | string;
  options?: string[];
}
export interface Caption {
  at: number;
  text: string;
}
export interface Lesson {
  id: string;
  title: string;
  topic: string;
  /** example ids this lesson explains */
  examples: string[];
  /** length of one loop in seconds of lesson time */
  duration: number;
  params: Param[];
  captions: (p: Params) => Caption[];
  formulas: (p: Params, t: number) => string[];
  Stage: (props: { t: number; p: Params }) => ReactNode;
}

const n = (p: Params, k: string) => Number(p[k]);
const f = (v: number, u: string, dig = 3) => formatSI(v, u, dig);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ───────────────────────────── DC fundamentals
const ohmsLaw: Lesson = {
  id: 'ohms-law',
  title: "Ohm's law: voltage, current, resistance",
  topic: 'DC fundamentals',
  examples: ['ohms-law', 'series', 'parallel', 'divider'],
  duration: 9,
  params: [
    { key: 'v', label: 'Source voltage V', unit: 'V', min: 1, max: 24, step: 0.5, def: 9 },
    { key: 'r', label: 'Resistance R', unit: 'Ω', min: 100, max: 10000, step: 100, def: 1000 },
  ],
  captions: () => [
    { at: 0, text: 'The source pushes charge round the closed loop. Conventional current flows out of + and back into −.' },
    { at: 3, text: 'The resistor limits how much flows: I = V / R. Double R and the current halves; the dots slow down.' },
    { at: 6, text: 'Energy leaves the circuit as heat in the resistor: P = V·I = I²·R. The glow shows the power.' },
  ],
  formulas: (p) => {
    const { i, p: pw } = ph.ohm(n(p, 'v'), n(p, 'r'));
    return [`I = V / R = ${f(n(p, 'v'), 'V')} / ${f(n(p, 'r'), 'Ω')} = ${f(i, 'A')}`, `P = V·I = ${f(pw, 'W')}`];
  },
  Stage: ({ t, p }) => {
    const { i, p: pw } = ph.ohm(n(p, 'v'), n(p, 'r'));
    const loop: Pt[] = [[110, 160], [110, 60], [400, 60], [400, 260], [110, 260], [110, 160]];
    return (
      <>
        <Wire pts={loop} on />
        <Flow pts={loop} t={t} speed={flowSpeed(i)} />
        <Battery x={110} y={160} label={f(n(p, 'v'), 'V')} />
        {t > 6 && <circle cx={400} cy={160} r={22 + 30 * clamp01(pw / 0.5)} className="l-heat" opacity={0.2 + 0.5 * clamp01(pw / 0.5)} />}
        <Res x={400} y={160} vertical label="R" value={f(n(p, 'r'), 'Ω')} />
        <Readout x={470} y={110} lines={[`I = ${f(i, 'A')}`, `P = ${f(pw, 'W')}`, `V = ${f(n(p, 'v'), 'V')}`]} />
        <text x={250} y={48} className="l-tick" textAnchor="middle">current →</text>
      </>
    );
  },
};

// ───────────────────────────── Network analysis
const kirchhoff: Lesson = {
  id: 'kirchhoff',
  title: "Kirchhoff's current and voltage laws",
  topic: 'Network analysis',
  examples: ['kirchhoff'],
  duration: 10,
  params: [
    { key: 'v', label: 'Source V', unit: 'V', min: 1, max: 24, step: 0.5, def: 12 },
    { key: 'r1', label: 'R1', unit: 'Ω', min: 100, max: 10000, step: 100, def: 1000 },
    { key: 'r2', label: 'R2', unit: 'Ω', min: 100, max: 10000, step: 100, def: 2000 },
    { key: 'r3', label: 'R3', unit: 'Ω', min: 100, max: 10000, step: 100, def: 3000 },
  ],
  captions: () => [
    { at: 0, text: 'Current I1 leaves the source, passes R1 and reaches the junction.' },
    { at: 3.3, text: 'KCL: charge is conserved at a node, so I1 = I2 + I3. More current takes the branch with less resistance.' },
    { at: 6.6, text: 'KVL: around any closed loop the rises equal the drops, so V = V(R1) + V(node).' },
  ],
  formulas: (p) => {
    const k = ph.kirchhoff(n(p, 'v'), n(p, 'r1'), n(p, 'r2'), n(p, 'r3'));
    return [`I1 = V / (R1 + R2∥R3) = ${f(k.i1, 'A')}`, `I2 + I3 = ${f(k.i2, 'A')} + ${f(k.i3, 'A')} = ${f(k.i2 + k.i3, 'A')}`, `V(R1) + V(node) = ${f(k.vR1, 'V')} + ${f(k.vNode, 'V')} = ${f(k.vR1 + k.vNode, 'V')}`];
  },
  Stage: ({ t, p }) => {
    const k = ph.kirchhoff(n(p, 'v'), n(p, 'r1'), n(p, 'r2'), n(p, 'r3'));
    const main: Pt[] = [[90, 160], [90, 60], [360, 60]];
    const b2: Pt[] = [[360, 60], [360, 260]];
    const b3: Pt[] = [[360, 60], [500, 60], [500, 260], [360, 260]];
    const ret: Pt[] = [[360, 260], [90, 260], [90, 160]];
    const kcl = t >= 3.3 && t < 6.6;
    const kvl = t >= 6.6;
    return (
      <>
        {[main, b2, b3, ret].map((w, i) => <Wire key={i} pts={w} on />)}
        <Flow pts={main} t={t} speed={flowSpeed(k.i1)} />
        <Flow pts={ret} t={t} speed={flowSpeed(k.i1)} />
        {t >= 1.5 && <Flow pts={b2} t={t} speed={flowSpeed(k.i2)} cls="l-charge b" />}
        {t >= 1.5 && <Flow pts={b3} t={t} speed={flowSpeed(k.i3)} cls="l-charge c" />}
        <Battery x={90} y={160} label={f(n(p, 'v'), 'V')} />
        <Res x={225} y={60} label="R1" value={f(n(p, 'r1'), 'Ω')} />
        <Res x={360} y={165} vertical label="R2" value={f(n(p, 'r2'), 'Ω')} />
        <Res x={500} y={165} vertical label="R3" value={f(n(p, 'r3'), 'Ω')} />
        <circle cx={360} cy={60} r={kcl ? 9 + 2 * Math.sin(t * 6) : 5} className={kcl ? 'l-node hot' : 'l-node'} />
        {kcl && <Readout x={380} y={30} lines={[`I1 ${f(k.i1, 'A')} = I2 ${f(k.i2, 'A')} + I3 ${f(k.i3, 'A')}`]} />}
        {kvl && (
          <g>
            <rect x={570} y={60} width={26} height={200} className="l-plot" />
            <rect x={570} y={60} width={26} height={(200 * k.vR1) / n(p, 'v')} className="l-bar a" />
            <rect x={570} y={60 + (200 * k.vR1) / n(p, 'v')} width={26} height={(200 * k.vNode) / n(p, 'v')} className="l-bar b" />
            <text x={566} y={60 + (100 * k.vR1) / n(p, 'v')} className="l-value" textAnchor="end">V(R1)</text>
            <text x={566} y={64 + (200 * k.vR1) / n(p, 'v') + (100 * k.vNode) / n(p, 'v')} className="l-value" textAnchor="end">V(node)</text>
            <text x={583} y={278} className="l-tick" textAnchor="middle">= V</text>
          </g>
        )}
        <Readout x={130} y={300} lines={[`I1 = ${f(k.i1, 'A')}   I2 = ${f(k.i2, 'A')}   I3 = ${f(k.i3, 'A')}`]} />
      </>
    );
  },
};

// ───────────────────────────── Semiconductors: LED
const ledLesson: Lesson = {
  id: 'led-diode',
  title: 'Diodes and LEDs: the exponential curve and the load line',
  topic: 'Semiconductors',
  examples: ['led'],
  duration: 11,
  params: [
    { key: 'vs', label: 'Supply Vs', unit: 'V', min: 2, max: 12, step: 0.5, def: 9 },
    { key: 'r', label: 'Series resistor R', unit: 'Ω', min: 100, max: 2000, step: 10, def: 470 },
  ],
  captions: () => [
    { at: 0, text: 'The supply is turned up from 0 V. Below about 1.6 V the LED barely conducts: its current rises exponentially with voltage (Shockley).' },
    { at: 4.5, text: 'The resistor gives a straight load line, I = (Vs − Vd) / R. The circuit settles where it crosses the LED curve.' },
    { at: 8, text: 'Raising Vs moves the line up, but the LED voltage hardly changes: the extra volts drop across the resistor.' },
  ],
  formulas: (p) => {
    const op = ph.ledOperatingPoint(n(p, 'vs'), n(p, 'r'));
    return [`Vs = I·R + Vd → I = ${f(op.i, 'A')}, Vd = ${f(op.vd, 'V', 4)}`, `I ≈ (Vs − Vf) / R = (${n(p, 'vs')} − 1.9) / ${n(p, 'r')} = ${f((n(p, 'vs') - 1.9) / n(p, 'r'), 'A')} (rule of thumb)`, `Model: n = 2, Is fitted to Vf = 1.9 V at 20 mA (same as the simulator)`];
  },
  Stage: ({ t, p }) => {
    const vsNow = n(p, 'vs') * clamp01(t / 7);
    const r = n(p, 'r');
    const op = ph.ledOperatingPoint(vsNow, r);
    const curve: Pt[] = [];
    for (let v = 0; v <= 2.3; v += 0.02) curve.push([v, ph.ledCurrent(v) * 1000]);
    const load: Pt[] = vsNow > 0 ? [[0, (vsNow / r) * 1000], [vsNow, 0]] : [];
    const loop: Pt[] = [[70, 170], [70, 70], [250, 70], [250, 270], [70, 270], [70, 170]];
    return (
      <>
        <Wire pts={loop} on={op.i > 1e-4} />
        <Flow pts={loop} t={t} speed={flowSpeed(op.i)} />
        <Battery x={70} y={170} label={f(vsNow, 'V')} />
        <Res x={160} y={70} label="R" value={f(r, 'Ω')} />
        <Diode x={250} y={170} led glow={op.i / 0.02} label="LED" />
        <Plot x={340} y={40} w={270} h={220} xr={[0, 3]} yr={[0, 30]} xLabel="Vd (V)" yLabel="I (mA)" series={[{ pts: curve, cls: 'l-curve' }, ...(t >= 4.5 ? [{ pts: load, cls: 'l-curve b' }] : [])]} marks={[{ at: [op.vd, op.i * 1000], label: `${f(op.i, 'A')}` }]} hlines={[{ at: 20, label: '20 mA rating', cls: 'l-limit warn' }]} />
        <Readout x={70} y={305} lines={[`Vs = ${f(vsNow, 'V')}   Vd = ${f(op.vd, 'V', 3)}   V(R) = ${f(vsNow - op.vd, 'V')}`]} />
      </>
    );
  },
};

// ───────────────────────────── Semiconductors: BJT
const bjtLesson: Lesson = {
  id: 'bjt-switch',
  title: 'Transistor as a switch: cut-off, active, saturation',
  topic: 'Semiconductors',
  examples: ['bjt-switch'],
  duration: 10,
  params: [
    { key: 'vin', label: 'Input step Vin', unit: 'V', min: 1, max: 10, step: 0.5, def: 5 },
    { key: 'rb', label: 'Base resistor Rb', unit: 'Ω', min: 1000, max: 100000, step: 1000, def: 10000 },
    { key: 'rc', label: 'Load (lamp) Rc', unit: 'Ω', min: 100, max: 2000, step: 10, def: 470 },
    { key: 'beta', label: 'Current gain β', min: 20, max: 300, step: 5, def: 100 },
  ],
  captions: () => [
    { at: 0, text: 'The input voltage rises from 0. Below about 0.7 V no base current flows: cut-off, the lamp is off.' },
    { at: 3.5, text: 'Active region: the collector current is β times the base current, so a small current controls a larger one.' },
    { at: 7, text: 'Saturation: the load limits the current to (Vcc − VCE(sat)) / Rc. Drive the base harder than needed so the switch is fully on.' },
  ],
  formulas: (p) => {
    const s = ph.bjtSwitch(n(p, 'vin'), n(p, 'rb'), 12, n(p, 'rc'), n(p, 'beta'));
    return [`IB = (Vin − 0.7 V) / Rb = ${f(s.ib, 'A')}`, `β·IB = ${f(n(p, 'beta') * s.ib, 'A')}  vs  IC(sat) = (12 − 0.2) / Rc = ${f((12 - 0.2) / n(p, 'rc'), 'A')}`, `Region: ${s.region}, IC = ${f(s.ic, 'A')}, VCE = ${f(s.vce, 'V')}`];
  },
  Stage: ({ t, p }) => {
    const vinMax = n(p, 'vin');
    const vin = vinMax * clamp01(t / 8);
    const s = ph.bjtSwitch(vin, n(p, 'rb'), 12, n(p, 'rc'), n(p, 'beta'));
    const icSat = (12 - 0.2) / n(p, 'rc');
    const curve: Pt[] = [];
    for (let v = 0; v <= vinMax; v += vinMax / 120) curve.push([v, ph.bjtSwitch(v, n(p, 'rb'), 12, n(p, 'rc'), n(p, 'beta')).ic * 1000]);
    const base: Pt[] = [[60, 200], [150, 200], [205, 200]];
    const coll: Pt[] = [[240, 40], [240, 170]];
    const emit: Pt[] = [[240, 230], [240, 290]];
    return (
      <>
        <Wire pts={base} on={s.ib > 0} />
        <Wire pts={coll} on={s.ic > 0} />
        <Wire pts={emit} on={s.ic > 0} />
        <Flow pts={base} t={t} speed={flowSpeed(s.ib) * 2} cls="l-charge b" />
        <Flow pts={coll} t={t} speed={flowSpeed(s.ic)} />
        <Flow pts={emit} t={t} speed={flowSpeed(s.ic + s.ib)} />
        <Res x={130} y={200} len={60} label="Rb" value={f(n(p, 'rb'), 'Ω')} />
        <circle cx={232} cy={200} r={30} className="l-part l-fillbg" />
        <line x1={212} y1={180} x2={212} y2={220} className="l-part thick" />
        <line x1={205} y1={200} x2={212} y2={200} className="l-part" />
        <line x1={212} y1={190} x2={240} y2={170} className="l-part" />
        <line x1={212} y1={210} x2={240} y2={230} className="l-part" />
        <path d="M231 220l9 10-12 1" className="l-part thin" />
        <Lamp x={240} y={80} glow={s.ic / icSat} label="Rc (lamp)" />
        <text x={248} y={32} className="l-value">+12 V</text>
        <text x={248} y={304} className="l-value">0 V</text>
        <text x={56} y={190} className="l-value" textAnchor="start">Vin {f(vin, 'V')}</text>
        <Plot x={350} y={40} w={260} h={210} xr={[0, vinMax]} yr={[0, icSat * 1000 * 1.15]} xLabel="Vin (V)" yLabel="IC (mA)" series={[{ pts: curve, cls: 'l-curve' }]} marks={[{ at: [vin, s.ic * 1000] }]} vlines={[{ at: 0.7, label: '0.7 V' }]} hlines={[{ at: icSat * 1000, label: 'IC(sat)', cls: 'l-limit warn' }]} />
        <Readout x={350} y={290} lines={[[`${s.region.toUpperCase()}   IB = ${f(s.ib, 'A')}   IC = ${f(s.ic, 'A')}`, s.region === 'saturation' ? 'ok' : s.region === 'active' ? 'warn' : 'bad']]} />
      </>
    );
  },
};

// ───────────────────────────── Transients
const rcLesson: Lesson = {
  id: 'rc-charging',
  title: 'RC charging and the time constant τ',
  topic: 'Transients',
  examples: ['rc'],
  duration: 11,
  params: [
    { key: 'v', label: 'Supply V', unit: 'V', min: 1, max: 24, step: 0.5, def: 9 },
    { key: 'r', label: 'R', unit: 'Ω', min: 1000, max: 100000, step: 1000, def: 10000 },
    { key: 'c', label: 'C', unit: 'µF', min: 1, max: 1000, step: 1, def: 100 },
  ],
  captions: () => [
    { at: 0, text: 'The switch closes. The empty capacitor has no voltage, so at first the whole supply is across R: the current starts at V / R.' },
    { at: 2.2, text: 'As charge builds up, the capacitor voltage rises and the current falls. After one time constant τ = R·C it reaches 63.2 % of V.' },
    { at: 6.6, text: 'After 3τ it is at 95 %, after 5τ at 99.3 %: in practice, fully charged and the current has stopped.' },
  ],
  formulas: (p) => {
    const tau = n(p, 'r') * n(p, 'c') * 1e-6;
    return [`τ = R·C = ${f(n(p, 'r'), 'Ω')} × ${f(n(p, 'c') * 1e-6, 'F')} = ${f(tau, 's')}`, 'vC(t) = V·(1 − e^(−t/τ)),   i(t) = (V/R)·e^(−t/τ)', `5τ = ${f(5 * tau, 's')} (the animation shows 0…5.5τ)`];
  },
  Stage: ({ t, p }) => {
    const V = n(p, 'v');
    const R = n(p, 'r');
    const C = n(p, 'c') * 1e-6;
    const tau = R * C;
    const tl = Math.max(0, (t - 0.5) / 10) * 5.5; // in units of τ
    const st = ph.rcCharge(V, R, C, tl * tau);
    const curve: Pt[] = [];
    for (let k = 0; k <= tl; k += 0.05) curve.push([k, ph.rcCharge(V, R, C, k * tau).vc]);
    curve.push([tl, st.vc]);
    const iCurve: Pt[] = curve.map(([k]) => [k, ph.rcCharge(V, R, C, k * tau).i * R]);
    const closed = t >= 0.5;
    const loop: Pt[] = [[70, 170], [70, 70], [250, 70], [250, 270], [70, 270], [70, 170]];
    return (
      <>
        <Wire pts={loop} on={closed && st.i > 1e-9} />
        {closed && <Flow pts={loop} t={t} speed={flowSpeed(st.i) * 1.5} />}
        <Battery x={70} y={170} label={f(V, 'V')} />
        <Contact x1={110} x2={150} y={70} closed={closed} label="S" />
        <Res x={205} y={70} len={56} label="R" />
        <Cap x={250} y={170} fill={st.vc / V} label={`C ${f(st.vc, 'V')}`} />
        <Plot x={340} y={40} w={270} h={220} xr={[0, 5.5]} yr={[0, V * 1.08]} xLabel="t / τ" yLabel="vC (V) · i·R" series={[{ pts: curve, cls: 'l-curve' }, { pts: iCurve, cls: 'l-curve b' }]} vlines={[1, 2, 3, 4, 5].map((k) => ({ at: k, label: `${k}τ` }))} hlines={[{ at: 0.632 * V, label: '63.2 %', cls: 'l-limit warn' }]} marks={[{ at: [tl, st.vc], label: `${((100 * st.vc) / V).toFixed(1)} %` }]} />
        <Readout x={70} y={305} lines={[`t = ${f(tl * tau, 's')} (${tl.toFixed(1)} τ)   i = ${f(st.i, 'A')}`]} />
      </>
    );
  },
};

// ───────────────────────────── Power electronics
const rectLesson: Lesson = {
  id: 'rectifier',
  title: 'Half-wave rectifier and smoothing capacitor',
  topic: 'Power electronics',
  examples: ['rectifier'],
  duration: 10,
  params: [
    { key: 'vpk', label: 'Input peak', unit: 'V', min: 5, max: 24, step: 1, def: 12 },
    { key: 'c', label: 'Smoothing C', unit: 'µF', min: 10, max: 2200, step: 10, def: 470 },
    { key: 'r', label: 'Load R', unit: 'Ω', min: 100, max: 10000, step: 100, def: 1000 },
  ],
  captions: () => [
    { at: 0, text: 'Near each positive peak the diode conducts (highlighted) and charges the capacitor to Vpk − 0.7 V.' },
    { at: 3.5, text: 'When the input falls below the capacitor voltage the diode blocks; the capacitor alone feeds the load and slowly discharges.' },
    { at: 7, text: 'The dip between peaks is the ripple, ΔV ≈ I / (f·C). A bigger capacitor or a lighter load gives smoother DC.' },
  ],
  formulas: (p) => {
    const r = ph.rectifier(n(p, 'vpk'), 50, n(p, 'c') * 1e-6, n(p, 'r'));
    return [`Ripple (computed) = ${f(r.ripple, 'V')}`, `Estimate ΔV ≈ I/(f·C) = ${f(r.rippleEstimate, 'V')}  (f = 50 Hz, I = (Vpk − 0.7)/R)`, 'Ideal diode with a constant 0.7 V drop; the circuit simulator uses the full diode model.'];
  },
  Stage: ({ t, p }) => {
    const r = ph.rectifier(n(p, 'vpk'), 50, n(p, 'c') * 1e-6, n(p, 'r'));
    const k = Math.min(r.t.length - 1, Math.floor((clamp01(t / 9) * (r.t.length - 1))));
    const vin: Pt[] = r.t.slice(0, k + 1).map((tt, i) => [tt * 1000, r.vin[i]]);
    const vout: Pt[] = r.t.slice(0, k + 1).map((tt, i) => [tt * 1000, r.vout[i]]);
    const on = r.on[k];
    const vpk = n(p, 'vpk');
    const top: Pt[] = [[60, 60], [250, 60]];
    return (
      <>
        <Wire pts={[[60, 60], [60, 270], [250, 270]]} on />
        <Wire pts={top} on={on} />
        <Wire pts={[[160, 60], [250, 60], [250, 270]]} on />
        {on && <Flow pts={[[60, 60], [190, 60], [190, 200]]} t={t} speed={120} />}
        <SineSource x={60} y={170} label={`${vpk} V`} />
        <Diode x={130} y={60} right glow={on ? 1 : 0} />
        <text x={130} y={36} className="l-label" textAnchor="middle">{on ? 'D conducts' : 'D blocks'}</text>
        <Cap x={190} y={170} fill={r.vout[k] / vpk} label="C" />
        <Res x={250} y={170} vertical label="R" />
        <Plot x={330} y={40} w={280} h={220} xr={[0, 60]} yr={[-vpk * 1.1, vpk * 1.1]} xLabel="t (ms)" yLabel="V" series={[{ pts: vin, cls: 'l-curve b' }, { pts: vout, cls: 'l-curve' }]} marks={[{ at: [r.t[k] * 1000, r.vout[k]] }]} />
        <Readout x={60} y={305} lines={[`vout = ${f(r.vout[k], 'V')}   ripple = ${f(r.ripple, 'V')}`]} />
      </>
    );
  },
};

// ───────────────────────────── Operational amplifiers
const opampLesson: Lesson = {
  id: 'inverting-amp',
  title: 'Inverting amplifier and the virtual ground',
  topic: 'Operational amplifiers',
  examples: ['inverting-amp'],
  duration: 9,
  params: [
    { key: 'rin', label: 'Rin', unit: 'Ω', min: 1000, max: 100000, step: 1000, def: 10000 },
    { key: 'rf', label: 'Rf', unit: 'Ω', min: 1000, max: 1000000, step: 1000, def: 100000 },
    { key: 'vin', label: 'Input amplitude', unit: 'V', min: 0.05, max: 2, step: 0.05, def: 0.5 },
    { key: 'vsat', label: 'Supply rails ±', unit: 'V', min: 5, max: 15, step: 1, def: 12 },
  ],
  captions: () => [
    { at: 0, text: 'Negative feedback through Rf drives the − input to the same voltage as + (0 V): a virtual ground.' },
    { at: 3, text: 'So the input current is vin / Rin, and it all flows on through Rf: vout = −(Rf / Rin)·vin, inverted.' },
    { at: 6, text: 'The output cannot go beyond the supply rails. Too much gain or too large an input clips the waveform.' },
  ],
  formulas: (p) => {
    const g = -n(p, 'rf') / n(p, 'rin');
    return [`Gain = −Rf / Rin = ${g.toFixed(2)} (${(20 * Math.log10(Math.abs(g))).toFixed(1)} dB)`, `Peak out = ${f(Math.min(n(p, 'vsat'), Math.abs(g) * n(p, 'vin')), 'V')}${Math.abs(g) * n(p, 'vin') > n(p, 'vsat') ? ' (clipped)' : ''}`, 'Ideal op-amp: no bandwidth, slew-rate or offset limits (as in the simulator).'];
  },
  Stage: ({ t, p }) => {
    const amp = n(p, 'vin');
    const vsat = n(p, 'vsat');
    const fr = 0.25; // cycles per second of lesson time (illustrative)
    const pts = (fn: (x: number) => number): Pt[] => {
      const out: Pt[] = [];
      for (let x = 0; x <= t; x += 0.03) out.push([x, fn(x)]);
      return out;
    };
    const vinAt = (x: number) => amp * Math.sin(2 * Math.PI * fr * x);
    const now = ph.invertingAmp(vinAt(t), n(p, 'rin'), n(p, 'rf'), vsat);
    const iIn = vinAt(t) / n(p, 'rin');
    const yr = Math.max(vsat, amp) * 1.15;
    return (
      <>
        <Wire pts={[[40, 170], [90, 170]]} on />
        <Wire pts={[[150, 170], [190, 170], [190, 90], [255, 90]]} on />
        <Wire pts={[[315, 90], [340, 90], [340, 190]]} on />
        <Wire pts={[[190, 170], [215, 170]]} on />
        <Wire pts={[[215, 210], [200, 210], [200, 250]]} on />
        <path d="M215 150L215 230L300 190Z" className="l-part l-fillbg" />
        <text x={221} y={175} className="l-value">−</text>
        <text x={221} y={215} className="l-value">+</text>
        <Wire pts={[[300, 190], [360, 190]]} on />
        <Flow pts={iIn >= 0 ? [[40, 170], [190, 170], [190, 90], [340, 90], [340, 190]] : [[340, 190], [340, 90], [190, 90], [190, 170], [40, 170]]} t={t} speed={flowSpeed(Math.abs(iIn)) * 1.5} />
        <Res x={120} y={170} len={56} label="Rin" value={f(n(p, 'rin'), 'Ω')} />
        <Res x={285} y={90} len={56} label="Rf" value={f(n(p, 'rf'), 'Ω')} />
        <circle cx={190} cy={170} r={6 + (t < 3 ? 2 * Math.sin(t * 6) : 0)} className="l-node hot" />
        <text x={110} y={208} className="l-value">0 V (virtual)</text>
        <text x={200} y={268} className="l-tick" textAnchor="middle">0 V</text>
        <text x={40} y={160} className="l-value">vin {f(vinAt(t), 'V')}</text>
        <text x={364} y={194} className="l-value">vout {f(now.vout, 'V')}</text>
        <Plot x={440} y={40} w={175} h={220} xr={[0, 9]} yr={[-yr, yr]} xLabel="t" yLabel="V" series={[{ pts: pts(vinAt), cls: 'l-curve b' }, { pts: pts((x) => ph.invertingAmp(vinAt(x), n(p, 'rin'), n(p, 'rf'), vsat).vout), cls: 'l-curve' }]} hlines={[{ at: vsat, label: '+rail', cls: 'l-limit warn' }, { at: -vsat, label: '−rail', cls: 'l-limit warn' }]} />
        <Readout x={40} y={300} lines={[[now.clipped ? 'Output clipped at the rail' : `Gain ${now.gain.toFixed(1)}`, now.clipped ? 'bad' : 'ok']]} />
      </>
    );
  },
};

// ───────────────────────────── Control
const sealInLesson: Lesson = {
  id: 'seal-in',
  title: 'Start/stop control with a seal-in contact',
  topic: 'Control',
  examples: ['relay', 'dol-starter'],
  duration: 12,
  params: [],
  captions: () => [
    { at: 0, text: 'At rest: S0 (stop, normally closed) is closed, S1 (start, normally open) is open, so coil K1 has no supply.' },
    { at: 2, text: 'Press S1: current reaches coil K1. K1 pulls in and closes its own auxiliary contact K1 in parallel with S1.' },
    { at: 4, text: 'Release S1: the coil stays energised through its own contact. This is the seal-in (self-holding) circuit; the lamp shows K1 is on.' },
    { at: 8, text: 'Press S0: the rung opens, K1 drops out and its contact opens again, so releasing S0 does not restart the motor.' },
    { at: 10, text: 'Fail-safe: after a supply loss the contactor stays off until S1 is pressed again.' },
  ],
  formulas: () => ['K1 = NOT S0 AND (S1 OR K1)', 'Contacts drawn in their rest state; highlighted paths carry current.'],
  Stage: ({ t }) => {
    const s1 = t >= 2 && t < 3.6;
    const s0 = t >= 8 && t < 9.4;
    const k1 = (t >= 2 && t < 8) || (t >= 2 && s1);
    const on = !s0 && (s1 || k1);
    const r1: Pt[] = [[70, 90], [570, 90]];
    const r2: Pt[] = [[70, 220], [570, 220]];
    return (
      <>
        <Wire pts={[[70, 40], [70, 280]]} on />
        <Wire pts={[[570, 40], [570, 280]]} />
        <text x={70} y={32} className="l-label" textAnchor="middle">L</text>
        <text x={570} y={32} className="l-label" textAnchor="middle">N</text>
        <Wire pts={r1} on={on} />
        <Wire pts={[[230, 90], [230, 150], [330, 150], [330, 90]]} on={k1 && !s0} />
        <Wire pts={r2} on={k1} />
        {on && <Flow pts={r1} t={t} speed={90} />}
        {k1 && <Flow pts={r2} t={t} speed={90} />}
        <Contact x1={110} x2={170} y={90} closed={!s0} nc label={s0 ? 'S0 pressed' : 'S0 stop'} />
        <Contact x1={250} x2={310} y={90} closed={s1} label={s1 ? 'S1 pressed' : 'S1 start'} />
        <Contact x1={250} x2={310} y={150} closed={k1} label="" />
        <text x={280} y={175} className="l-label" textAnchor="middle">K1 (seal-in)</text>
        <rect x={430} y={74} width={50} height={32} className={`l-part ${on ? 'l-on-fill' : 'l-fillbg'}`} />
        <text x={455} y={95} className="l-label" textAnchor="middle">K1</text>
        <Contact x1={150} x2={210} y={220} closed={k1} label="K1" />
        <rect x={420} y={204} width={70} height={32} className="l-mask" />
        <Lamp x={455} y={220} glow={k1 ? 1 : 0} label="H1" />
        <Readout x={110} y={290} lines={[[k1 ? 'K1 energised: motor running' : 'K1 off: motor stopped', k1 ? 'ok' : 'warn']]} />
      </>
    );
  },
};

// ───────────────────────────── PLC
const plcLesson: Lesson = {
  id: 'plc-scan',
  title: 'PLC scan cycle and the on-delay timer (TON)',
  topic: 'PLC',
  examples: ['plc-io', 'plc-timer'],
  duration: 12,
  params: [{ key: 'pt', label: 'Preset time PT', unit: 's', min: 0.5, max: 6, step: 0.5, def: 3 }],
  captions: () => [
    { at: 0, text: 'A PLC repeats one scan over and over: read every input, execute the program from top to bottom, then write every output.' },
    { at: 1.5, text: 'Input I0.0 turns on. Each scan, the TON block sees IN = TRUE and its elapsed time ET counts up.' },
    { at: 5, text: 'When ET reaches the preset PT, the output Q (T1.Q → Q0.0) switches on and stays on while IN is true.' },
    { at: 9, text: 'IN goes false: ET resets at once and Q drops. A pulse shorter than PT never sets Q.' },
  ],
  formulas: (p) => ['VAR T1 : TON; END_VAR', `T1(IN := I0.0, PT := T#${n(p, 'pt')}s);`, 'Q0.0 := T1.Q;'],
  Stage: ({ t, p }) => {
    const pt = n(p, 'pt');
    const inOn = (x: number) => x >= 1.5 && x < 9;
    const tonAt = (x: number) => ph.ton(inOn(x) ? 1.5 : null, x, pt);
    const now = tonAt(t);
    const phase = (t * 1.2) % 1; // illustrative: about one scan per second of lesson time
    const sector = phase < 1 / 3 ? 0 : phase < 2 / 3 ? 1 : 2;
    const names = ['Read inputs', 'Execute program', 'Write outputs'];
    const cx = 150;
    const cy = 165;
    const arc = (a0: number, a1: number, r: number) => {
      const p0 = [cx + r * Math.sin(a0), cy - r * Math.cos(a0)];
      const p1 = [cx + r * Math.sin(a1), cy - r * Math.cos(a1)];
      return `M${p0[0]} ${p0[1]}A${r} ${r} 0 0 1 ${p1[0]} ${p1[1]}`;
    };
    const trace = (fn: (x: number) => number): Pt[] => {
      const out: Pt[] = [];
      for (let x = 0; x <= t; x += 0.02) out.push([x, fn(x)]);
      return out;
    };
    return (
      <>
        {[0, 1, 2].map((i) => <path key={i} d={arc((i * 2 * Math.PI) / 3 + 0.08, ((i + 1) * 2 * Math.PI) / 3 - 0.08, 80)} className={`l-ring${i === sector ? ' on' : ''}`} />)}
        {[0, 1, 2].map((i) => {
          const a = ((i + 0.5) * 2 * Math.PI) / 3;
          return (
            <text key={i} x={cx + 112 * Math.sin(a)} y={cy - 112 * Math.cos(a) + 4} className={`l-label${i === sector ? ' l-hot' : ''}`} textAnchor="middle">
              {names[i]}
            </text>
          );
        })}
        <line x1={cx} y1={cy} x2={cx + 62 * Math.sin(phase * 2 * Math.PI)} y2={cy - 62 * Math.cos(phase * 2 * Math.PI)} className="l-part" />
        <circle cx={cx} cy={cy} r={4} className="l-node" />
        <Plot x={300} y={30} w={310} h={50} xr={[0, 12]} yr={[-0.2, 1.3]} yLabel="I0.0 (IN)" series={[{ pts: trace((x) => (inOn(x) ? 1 : 0)), cls: 'l-curve b' }]} />
        <Plot x={300} y={115} w={310} h={80} xr={[0, 12]} yr={[0, Math.max(pt, 0.5) * 1.15]} yLabel={`ET (PT = ${pt} s)`} series={[{ pts: trace((x) => tonAt(x).et), cls: 'l-curve' }]} hlines={[{ at: pt, label: 'PT', cls: 'l-limit warn' }]} />
        <Plot x={300} y={230} w={310} h={50} xr={[0, 12]} yr={[-0.2, 1.3]} xLabel="t (s)" yLabel="T1.Q → Q0.0" series={[{ pts: trace((x) => (tonAt(x).q ? 1 : 0)), cls: 'l-curve c' }]} />
        <Readout x={40} y={300} lines={[[`ET = ${now.et.toFixed(2)} s   Q = ${now.q ? 'TRUE' : 'FALSE'}`, now.q ? 'ok' : 'warn']]} />
      </>
    );
  },
};

// ───────────────────────────── Digital logic
const SYMBOL: Record<ph.Gate, string> = { AND: '&', OR: '≥1', XOR: '=1', NAND: '&', NOR: '≥1' };
const RULE: Record<ph.Gate, string> = {
  AND: 'AND: Q is 1 only when every input is 1.',
  OR: 'OR: Q is 1 when at least one input is 1.',
  XOR: 'XOR: Q is 1 when the inputs differ.',
  NAND: 'NAND: the inverse of AND; Q is 0 only when every input is 1.',
  NOR: 'NOR: the inverse of OR; Q is 1 only when every input is 0.',
};
const logicLesson: Lesson = {
  id: 'logic-gates',
  title: 'Logic gates and truth tables',
  topic: 'Digital logic',
  examples: ['logic-and'],
  duration: 10,
  params: [{ key: 'gate', label: 'Gate', def: 'AND', options: ['AND', 'OR', 'XOR', 'NAND', 'NOR'] }],
  captions: (p) => {
    const g = p.gate as ph.Gate;
    const rows: [boolean, boolean][] = [[false, false], [false, true], [true, false], [true, true]];
    return [{ at: 0, text: `${RULE[g]} The inputs step through every combination.` }, ...rows.map(([a, b], i) => ({ at: 2 + i * 2, text: `A = ${+a}, B = ${+b} → Q = ${+ph.gate(g, a, b)}. ${RULE[g]}` }))];
  },
  formulas: (p) => {
    const g = p.gate as ph.Gate;
    const expr = { AND: 'Q = A·B', OR: 'Q = A + B', XOR: 'Q = A ⊕ B', NAND: 'Q = ¬(A·B)', NOR: 'Q = ¬(A + B)' }[g];
    return [expr, 'IEC 60617 symbol shown; the simulator uses zero-delay gates with 5 V logic levels.'];
  },
  Stage: ({ t, p }) => {
    const g = p.gate as ph.Gate;
    const row = t < 2 ? -1 : Math.min(3, Math.floor((t - 2) / 2));
    const a = row >= 0 && row >= 2;
    const b = row >= 0 && row % 2 === 1;
    const q = row >= 0 && ph.gate(g, a, b);
    const inv = g === 'NAND' || g === 'NOR';
    return (
      <>
        <Wire pts={[[70, 110], [200, 110]]} on={a} />
        <Wire pts={[[70, 200], [200, 200]]} on={b} />
        <Wire pts={[[300, 155], [380, 155]]} on={q} />
        <circle cx={60} cy={110} r={18} className={`l-part ${a ? 'l-on-fill' : 'l-fillbg'}`} />
        <circle cx={60} cy={200} r={18} className={`l-part ${b ? 'l-on-fill' : 'l-fillbg'}`} />
        <text x={60} y={115} className="l-label" textAnchor="middle">{+a}</text>
        <text x={60} y={205} className="l-label" textAnchor="middle">{+b}</text>
        <text x={30} y={80} className="l-value">A</text>
        <text x={30} y={240} className="l-value">B</text>
        <rect x={200} y={80} width={90} height={150} className="l-part l-fillbg" />
        <text x={245} y={162} className="l-label big" textAnchor="middle">{SYMBOL[g]}</text>
        {inv && <circle cx={295} cy={155} r={6} className="l-part l-fillbg" />}
        <Diode x={400} y={190} led glow={q ? 1 : 0} />
        <Wire pts={[[380, 155], [400, 155], [400, 175]]} on={q} />
        <text x={400} y={240} className="l-value" textAnchor="middle">Q = {+q}</text>
        <g>
          {['A', 'B', 'Q'].map((h, i) => <text key={h} x={520 + i * 36} y={70} className="l-label" textAnchor="middle">{h}</text>)}
          {([[0, 0], [0, 1], [1, 0], [1, 1]] as const).map(([ra, rb], i) => (
            <g key={i}>
              {i === row && <rect x={500} y={80 + i * 32} width={112} height={26} className="l-rowhi" />}
              <text x={520} y={98 + i * 32} className="l-read" textAnchor="middle">{ra}</text>
              <text x={556} y={98 + i * 32} className="l-read" textAnchor="middle">{rb}</text>
              <text x={592} y={98 + i * 32} className="l-read" textAnchor="middle">{+ph.gate(g, !!ra, !!rb)}</text>
            </g>
          ))}
        </g>
      </>
    );
  },
};

// ───────────────────────────── Installation design
const vdropLesson: Lesson = {
  id: 'voltage-drop',
  title: 'Voltage drop along a cable',
  topic: 'Installation design',
  examples: ['flat'],
  duration: 9,
  params: [
    { key: 'l', label: 'Cable length', unit: 'm', min: 5, max: 100, step: 1, def: 30 },
    { key: 'i', label: 'Load current', unit: 'A', min: 1, max: 32, step: 1, def: 16 },
    { key: 's', label: 'Conductor size (mm²)', def: '2.5', options: ['1.5', '2.5', '4', '6', '10'] },
  ],
  captions: () => [
    { at: 0, text: 'Current flows out on the line conductor and back on the neutral. Both have resistance, so the voltage falls along the cable.' },
    { at: 3, text: 'ΔU = 2·L·I·ρ / S, with ρ at service temperature (1.25 × ρ20 for copper at 70 °C). Longer, more current or thinner means more drop.' },
    { at: 6, text: 'Compare with the design limits: 3 % for lighting and 5 % for other uses (IEC 60364-5-52 Annex G, informative; configurable in the app).' },
  ],
  formulas: (p) => {
    const v = ph.voltageDrop(n(p, 'l'), n(p, 'i'), Number(p.s));
    return [`R(loop) = 2·L·1.25·ρ20 / S = ${f(v.rLoop, 'Ω')}`, `ΔU = I·R = ${f(v.du, 'V')} = ${v.pct.toFixed(2)} % of 230 V`, 'Resistive part at unity power factor; the installation engine also adds reactance and cos φ.'];
  },
  Stage: ({ t, p }) => {
    const L = n(p, 'l');
    const v = ph.voltageDrop(L, n(p, 'i'), Number(p.s));
    const pos = clamp01(t / 8);
    const uAt = (x: number) => 230 - v.du * x;
    const profile: Pt[] = [];
    for (let x = 0; x <= pos + 1e-9; x += 0.02) profile.push([x * L, uAt(x)]);
    const ok = v.pct <= 3 ? 'ok' : v.pct <= 5 ? 'warn' : 'bad';
    return (
      <>
        <rect x={40} y={50} width={60} height={80} className="l-part l-fillbg" />
        <text x={70} y={95} className="l-label" textAnchor="middle">Board</text>
        <Wire pts={[[100, 75], [520, 75]]} on />
        <Wire pts={[[100, 105], [520, 105]]} on />
        <Flow pts={[[100, 75], [520, 75]]} t={t} speed={flowSpeed(n(p, 'i') / 1000) * 2} />
        <Flow pts={[[520, 105], [100, 105]]} t={t} speed={flowSpeed(n(p, 'i') / 1000) * 2} />
        <text x={110} y={68} className="l-tick">L</text>
        <text x={110} y={122} className="l-tick">N</text>
        <Lamp x={545} y={90} glow={1 - v.pct / 20} label="Load" />
        <line x1={100 + pos * 420} y1={60} x2={100 + pos * 420} y2={120} className="l-probe" />
        <text x={100 + pos * 420} y={140} className="l-value" textAnchor="middle">{f(uAt(pos), 'V', 4)}</text>
        <Plot x={100} y={165} w={420} h={110} xr={[0, L]} yr={[230 * 0.93, 231]} xLabel="distance (m)" yLabel="U (V)" series={[{ pts: profile, cls: 'l-curve' }]} hlines={[{ at: 230 * 0.97, label: '3 %', cls: 'l-limit warn' }, { at: 230 * 0.95, label: '5 %', cls: 'l-limit bad' }]} />
        <Readout x={40} y={300} lines={[[`ΔU = ${f(v.du, 'V')} (${v.pct.toFixed(2)} %)`, ok]]} />
      </>
    );
  },
};

const faultLesson: Lesson = {
  id: 'earth-fault',
  title: 'Earth fault loop and automatic disconnection (TN)',
  topic: 'Installation design',
  examples: ['flat'],
  duration: 11,
  params: [
    { key: 'ze', label: 'External loop impedance Ze', unit: 'Ω', min: 0.1, max: 2, step: 0.05, def: 0.35 },
    { key: 'l', label: 'Cable length', unit: 'm', min: 5, max: 150, step: 1, def: 30 },
    { key: 's', label: 'Line / PE size (mm²)', def: '2.5', options: ['1.5', '2.5', '4', '6'] },
    { key: 'in', label: 'MCB type B rating In (A)', def: '16', options: ['6', '10', '16', '20', '32'] },
  ],
  captions: (p) => {
    const e = ph.earthFaultLoop(n(p, 'ze'), n(p, 'l'), Number(p.s), Number(p.s), Number(p.in));
    return [
      { at: 0, text: 'Normal operation: current goes out on L and returns on N. The metal case is connected to the protective conductor PE.' },
      { at: 2.5, text: 'Insulation fault: L touches the case. Fault current flows through the case and back on PE to the source, the earth fault loop.' },
      { at: 5, text: `If = U0 / Zs with Zs = Ze + R1 + R2. A type B MCB trips instantly at 5·In = ${Number(p.in) * 5} A.` },
      { at: 7.5, text: e.disconnects ? `Here If = ${f(e.ifault, 'A')} ≥ ${f(e.ia, 'A')}: the breaker opens within 0.1 s, inside the 0.4 s limit (IEC 60364-4-41).` : `Here If = ${f(e.ifault, 'A')} < ${f(e.ia, 'A')}: no fast disconnection. Use a larger conductor, a shorter run, an RCD or a lower-rated breaker.` },
    ];
  },
  formulas: (p) => {
    const e = ph.earthFaultLoop(n(p, 'ze'), n(p, 'l'), Number(p.s), Number(p.s), Number(p.in));
    return [`R1 + R2 = L·1.25·ρ20·(1/S + 1/S_PE) = ${f(e.r1r2, 'Ω')}`, `Zs = Ze + R1 + R2 = ${f(e.zs, 'Ω')}  (max ${f(e.zsMax, 'Ω')} for Ia = ${e.ia} A)`, `If = 230 V / Zs = ${f(e.ifault, 'A')}`];
  },
  Stage: ({ t, p }) => {
    const e = ph.earthFaultLoop(n(p, 'ze'), n(p, 'l'), Number(p.s), Number(p.s), Number(p.in));
    const fault = t >= 2.5;
    const tripped = fault && e.disconnects && t >= 7.5;
    const flowing = fault && !tripped;
    const lPath: Pt[] = [[90, 70], [440, 70], [440, 140]];
    const nPath: Pt[] = [[470, 150], [470, 120], [500, 120], [500, 230], [90, 230]];
    const faultLoop: Pt[] = [[90, 70], [440, 70], [440, 160], [455, 175], [455, 270], [90, 270], [90, 70]];
    return (
      <>
        <circle cx={70} cy={150} r={26} className="l-part l-fillbg" />
        <text x={70} y={155} className="l-label" textAnchor="middle">Ze</text>
        <Wire pts={[[70, 124], [70, 70], [90, 70]]} on />
        <Wire pts={lPath} on={!tripped} fault={flowing} />
        <Wire pts={nPath} on={!fault} />
        <Wire pts={[[70, 176], [70, 270], [455, 270], [455, 230]]} fault={flowing} />
        <rect x={150} y={56} width={60} height={28} className={`l-part ${tripped ? 'l-fillbg' : 'l-on-fill'}`} />
        <text x={180} y={50} className="l-label" textAnchor="middle">{tripped ? 'MCB tripped' : `MCB B${p.in}`}</text>
        <rect x={420} y={140} width={100} height={70} rx={4} className={`l-case${flowing ? ' hot' : ''}`} />
        <text x={470} y={198} className="l-tick" textAnchor="middle">metal case</text>
        {fault && <path d="M440 140l6 10-8 4 8 10" className="l-part fault" />}
        <text x={300} y={62} className="l-tick">L</text>
        <text x={300} y={224} className="l-tick">N</text>
        <text x={300} y={290} className="l-tick">PE</text>
        {!fault && <Flow pts={[...lPath, ...nPath]} t={t} speed={60} />}
        {flowing && <Flow pts={faultLoop} t={t} speed={220} cls="l-charge fault" />}
        <Readout x={540} y={60} lines={[`Zs ${f(e.zs, 'Ω')}`, `If ${f(e.ifault, 'A')}`, `Ia ${f(e.ia, 'A')}`, [e.disconnects ? 'disconnects' : 'too slow', e.disconnects ? 'ok' : 'bad']]} />
      </>
    );
  },
};

export const LESSONS: Lesson[] = [ohmsLaw, kirchhoff, ledLesson, bjtLesson, rcLesson, rectLesson, opampLesson, sealInLesson, plcLesson, logicLesson, vdropLesson, faultLesson];

export const lessonsForExample = (exampleId: string) => LESSONS.filter((l) => l.examples.includes(exampleId));
export const defaultParams = (l: Lesson): Params => Object.fromEntries(l.params.map((q) => [q.key, q.def]));
export const captionAt = (l: Lesson, p: Params, t: number): Caption => {
  const cs = l.captions(p);
  let c = cs[0];
  for (const x of cs) if (x.at <= t) c = x;
  return c;
};
