/**
 * Performance benchmark (not part of the test suite): `npm run bench`.
 * Prints median wall-clock times for representative analyses on this machine.
 */
import { it } from 'vitest';
import { EXAMPLES } from '../src/education/examples';
import { runAC, runOperatingPoint, runTransient } from '../src/simulation/simulate';
import { ProjectBuilder } from '../src/project-model/builder';
import { calculateInstallation } from '../src/calculations/installation';

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
function median(f: () => unknown, n = 15): number {
  f();
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = performance.now();
    f();
    t.push(performance.now() - a);
  }
  t.sort((x, y) => x - y);
  return t[Math.floor(n / 2)];
}
/** RC ladder with `n` sections driven by a sine source: a linear circuit with n+1 nodes. */
function ladder(n: number) {
  const b = new ProjectBuilder('electronic', `RC ladder ${n}`);
  const v = b.add('vac', { x: 0, y: 20 }, { amplitude: 10, frequency: 1000 }, { ref: 'V1' });
  const g = b.add('ground', { x: 0, y: 60 });
  b.wire(v, '-', g, '1');
  let prev = { c: v, pin: '+' };
  for (let i = 0; i < n; i++) {
    const r = b.add('resistor', { x: 10 + i * 10, y: 0 }, { resistance: 1000 }, { ref: `R${i + 1}` });
    const c = b.add('capacitor', { x: 15 + i * 10, y: 30 }, { capacitance: 1e-7 }, { rotation: 90, ref: `C${i + 1}` });
    b.wire(prev.c, prev.pin, r, '1').wire(r, '2', c, '1').wire(c, '2', g, '1');
    prev = { c: r, pin: '2' };
  }
  return b.build();
}

it('benchmark', { timeout: 120000 }, () => {
  const rows: [string, number][] = [];
  rows.push(['OP: LED example', median(() => runOperatingPoint(ex('led')))]);
  rows.push(['OP: BJT switch', median(() => runOperatingPoint(ex('bjt-switch')))]);
  rows.push(['Transient: rectifier, 2000 steps', median(() => runTransient(ex('rectifier'), 0.1, 2000), 7)]);
  rows.push(['Transient: PLC timer, 1000 steps', median(() => runTransient(ex('plc-timer'), 1, 1000), 7)]);
  const l40 = ladder(40);
  rows.push(['Transient: RC ladder 40 sections, 2000 steps', median(() => runTransient(l40, 0.005, 2000), 5)]);
  const l100 = ladder(100);
  rows.push(['Transient: RC ladder 100 sections, 1000 steps', median(() => runTransient(l100, 0.005, 1000), 3)]);
  rows.push(['AC: inverting amp, 121 points', median(() => runAC(ex('inverting-amp'), 1, 1e6, 20))]);
  const flat = ex('flat');
  rows.push(['Installation calc: sample flat', median(() => calculateInstallation(flat))]);
  console.log('\n' + rows.map(([k, v]) => `${k.padEnd(48)} ${v.toFixed(2).padStart(9)} ms`).join('\n'));
});
