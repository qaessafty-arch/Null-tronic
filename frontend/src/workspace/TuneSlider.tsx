import { useRef, useState } from 'react';
import { formatSI } from '../calculations/units';
import { execute } from '../history/history';
import { setProperty } from '../project-model/operations';
import type { ComponentInstance } from '../project-model/types';

/** Quantities worth sweeping by hand; the rest are ratings or model constants. */
const LOG_KEYS = new Set(['resistance', 'capacitance', 'inductance', 'voltage', 'amplitude', 'current', 'frequency', 'vz', 'illuminance']);
const LINEAR: Record<string, [number, number]> = { position: [0, 1], duty: [1, 99], temperature: [-40, 125] };

export const canTune = (key: string, value: number): boolean => key in LINEAR || (LOG_KEYS.has(key) && Number.isFinite(value) && value !== 0);

/** Slider position (0…1000) → value. Logarithmic sliders span one decade either side of `centre`. */
export function tuneValue(key: string, centre: number, pos: number): number {
  const lin = LINEAR[key];
  const v = lin ? lin[0] + ((lin[1] - lin[0]) * pos) / 1000 : centre * 10 ** ((pos - 500) / 500);
  return Number(v.toPrecision(3));
}
export function tunePos(key: string, centre: number, value: number): number {
  const lin = LINEAR[key];
  const p = lin ? ((value - lin[0]) / (lin[1] - lin[0])) * 1000 : 500 + 500 * Math.log10(value / centre);
  return Math.min(1000, Math.max(0, Math.round(p)));
}

let gesture = 0;

/** Drag to change a value; the circuit is solved again while dragging. One drag is one undo step. */
export function TuneSlider({ c, prop, label, unit, value }: { c: ComponentInstance; prop: string; label: string; unit: string; value: number }) {
  const [centre, setCentre] = useState(value);
  const group = useRef(++gesture);
  const last = useRef(value);
  // a value typed or undone elsewhere re-centres the range
  if (last.current !== value) {
    last.current = value;
    setCentre(value);
  }
  const end = () => {
    group.current = ++gesture;
    setCentre(last.current);
  };
  return (
    <input
      type="range"
      className="tune"
      min={0}
      max={1000}
      step={5}
      value={tunePos(prop, centre, value)}
      aria-label={`Tune ${c.ref} ${label}`}
      aria-valuetext={formatSI(value, unit, 3)}
      title={prop in LINEAR ? undefined : 'Drag: one decade down to one decade up'}
      onChange={(e) => {
        const v = tuneValue(prop, centre, +e.target.value);
        if (v === value) return;
        last.current = v;
        execute(`${c.ref}: ${label} = ${formatSI(v, unit, 3)}`, (p) => setProperty(p, c.id, prop, v), `tune-${group.current}`);
      }}
      onPointerUp={end}
      onBlur={end}
      onKeyDown={(e) => e.stopPropagation()}
    />
  );
}
