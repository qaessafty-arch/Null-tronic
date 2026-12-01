/**
 * Virtual instruments on simulation results: a two-channel oscilloscope (volts/div, time/div,
 * trigger, automatic measurements, FFT) for transient results and a 4½-digit multimeter for
 * operating-point results. Every reading is computed from the simulated waveform (simulation/measure).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Field } from '../components/Dialog';
import { formatSI } from '../calculations/units';
import { equivalentResistance, selectableNets } from '../calculations/equivalent';
import { meterReading, spectrum, stats, triggerIndex } from '../simulation/measure';
import type { OpResult, TranResultView } from '../simulation/simulate';
import { useStore } from '../state/store';

const STEPS = [1, 2, 5];
const seq = (lo: number, hi: number) => {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of STEPS) out.push(m * 10 ** e);
  return out.filter((v) => v >= lo * 0.999 && v <= hi * 1.001);
};
const VDIV = seq(1e-3, 100);
const nice = (x: number, list: number[]) => list.find((v) => v >= x) ?? list[list.length - 1];

export function Oscilloscope({ r }: { r: TranResultView }) {
  const traces = r.traces;
  const theme = useStore((s) => s.view.theme);
  const dt = r.time.length > 1 ? r.time[1] - r.time[0] : 1;
  const total = r.time[r.time.length - 1] - r.time[0];
  const TDIV = seq(dt, total);
  const autoV = (k: number) => nice((Math.max(...Array.from(traces[k]?.values ?? [1]).map(Math.abs)) * 2) / 8, VDIV);
  const [ch1, setCh1] = useState(0);
  const [ch2, setCh2] = useState(traces.length > 1 ? 1 : -1);
  const [v1, setV1] = useState(() => autoV(0));
  const [v2, setV2] = useState(() => autoV(traces.length > 1 ? 1 : 0));
  const [tdiv, setTdiv] = useState(() => nice(total / 10, TDIV));
  const [level, setLevel] = useState(0);
  const [rising, setRising] = useState(true);
  const [fftOn, setFft] = useState(false);
  const ref = useRef<HTMLCanvasElement>(null);

  const y1 = traces[ch1]?.values;
  const y2 = ch2 >= 0 ? traces[ch2]?.values : undefined;
  // trigger on CH1 after the first 10 % of the record (skips start-up transients when possible)
  const trig = useMemo(() => (y1 ? (triggerIndex(y1, level, rising, Math.floor(y1.length * 0.1)) ?? triggerIndex(y1, level, rising) ?? 0) : 0), [y1, level, rising]);
  const span = Math.max(2, Math.round((10 * tdiv) / dt));
  const start = Math.max(0, Math.min(trig - Math.round(span / 2), r.time.length - span));
  const s1 = useMemo(() => (y1 ? stats(y1.slice(start, start + span), dt) : null), [y1, start, span, dt]);
  const s2 = useMemo(() => (y2 ? stats(y2.slice(start, start + span), dt) : null), [y2, start, span, dt]);
  const fft = useMemo(() => (fftOn && y1 ? spectrum(y1, dt) : null), [fftOn, y1, dt]);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const rect = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = rect.width * dpr;
      c.height = rect.height * dpr;
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cs = getComputedStyle(c);
      const col = (v: string, d: string) => cs.getPropertyValue(v).trim() || d;
      const W = rect.width;
      const H = rect.height;
      g.fillStyle = col('--canvas-bg', '#121922');
      g.fillRect(0, 0, W, H);
      g.strokeStyle = col('--canvas-grid-major', '#233041');
      g.lineWidth = 1;
      for (let i = 0; i <= 10; i++) g.strokeRect(Math.round((i * W) / 10) + 0.5, 0, 0, H);
      for (let j = 0; j <= 8; j++) g.strokeRect(0, Math.round((j * H) / 8) + 0.5, W, 0);
      g.strokeStyle = col('--text-muted', '#8b99ab');
      g.strokeRect(W / 2 + 0.5, 0, 0, H);
      g.strokeRect(0, H / 2 + 0.5, W, 0);
      if (fft) {
        const fmax = 10 / (tdiv * 10) * 50; // show up to 50 × the screen frequency
        const amax = Math.max(...Array.from(fft.amp).slice(1)) || 1;
        g.strokeStyle = col('--accent', '#25d9a0');
        g.beginPath();
        for (let k = 1; k < fft.freq.length && fft.freq[k] <= fmax; k++) {
          const x = (fft.freq[k] / fmax) * W;
          g.moveTo(x, H);
          g.lineTo(x, H - (fft.amp[k] / amax) * H * 0.95);
        }
        g.stroke();
        return;
      }
      const plot = (y: ArrayLike<number>, vdiv: number, color: string) => {
        g.strokeStyle = color;
        g.lineWidth = 1.6;
        g.beginPath();
        for (let i = 0; i < span && start + i < y.length; i++) {
          const x = (i / (span - 1)) * W;
          const yy = H / 2 - (y[start + i] / vdiv) * (H / 8);
          if (i === 0) g.moveTo(x, yy);
          else g.lineTo(x, yy);
        }
        g.stroke();
      };
      if (y1) plot(y1, v1, col('--accent', '#25d9a0'));
      if (y2) plot(y2, v2, col('--select', '#4d9eff'));
      // trigger level marker
      g.fillStyle = col('--warn', '#ffb547');
      const ty = H / 2 - (level / v1) * (H / 8);
      g.beginPath();
      g.moveTo(0, ty - 5);
      g.lineTo(8, ty);
      g.lineTo(0, ty + 5);
      g.fill();
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [y1, y2, v1, v2, start, span, level, fft, tdiv, theme]);

  const opts = traces.map((t, k) => <option key={t.name} value={k}>{t.name}</option>);
  const meas = (s: ReturnType<typeof stats> | null, unit: string) =>
    s ? `Vpp ${formatSI(s.vpp, unit)} · mean ${formatSI(s.mean, unit)} · RMS ${formatSI(s.rms, unit)} · AC RMS ${formatSI(s.acRms, unit)}${s.frequency ? ` · f ${formatSI(s.frequency, 'Hz')}` : ''}${s.duty ? ` · duty ${(100 * s.duty).toFixed(1)} %` : ''}` : '';
  return (
    <div className="scope">
      <div className="scope-controls">
        <Field label="CH1"><select value={ch1} onChange={(e) => { const k = +e.target.value; setCh1(k); setV1(autoV(k)); }}>{opts}</select></Field>
        <Field label={`CH1 ${traces[ch1]?.unit ?? 'V'}/div`}><select value={v1} onChange={(e) => setV1(+e.target.value)}>{VDIV.map((v) => <option key={v} value={v}>{formatSI(v, traces[ch1]?.unit ?? 'V')}</option>)}</select></Field>
        <Field label="CH2"><select value={ch2} onChange={(e) => { const k = +e.target.value; setCh2(k); if (k >= 0) setV2(autoV(k)); }}><option value={-1}>off</option>{opts}</select></Field>
        <Field label={`CH2 ${ch2 >= 0 ? traces[ch2].unit : 'V'}/div`}><select value={v2} disabled={ch2 < 0} onChange={(e) => setV2(+e.target.value)}>{VDIV.map((v) => <option key={v} value={v}>{formatSI(v, ch2 >= 0 ? traces[ch2].unit : 'V')}</option>)}</select></Field>
        <Field label="Time/div"><select value={tdiv} onChange={(e) => setTdiv(+e.target.value)}>{TDIV.map((v) => <option key={v} value={v}>{formatSI(v, 's')}</option>)}</select></Field>
        <Field label={`Trigger CH1 (${formatSI(level, traces[ch1]?.unit ?? 'V')})`}><input type="range" min={-4 * v1} max={4 * v1} step={v1 / 10} value={level} onChange={(e) => setLevel(+e.target.value)} /></Field>
        <Field label="Edge">
          <div className="seg" role="group" aria-label="Trigger edge">
            <button className={rising ? 'on' : ''} aria-pressed={rising} onClick={() => setRising(true)}>Rising</button>
            <button className={!rising ? 'on' : ''} aria-pressed={!rising} onClick={() => setRising(false)}>Falling</button>
          </div>
        </Field>
        <Field label="View">
          <div className="seg" role="group" aria-label="Scope view">
            <button className={!fftOn ? 'on' : ''} aria-pressed={!fftOn} onClick={() => setFft(false)}>Time</button>
            <button className={fftOn ? 'on' : ''} aria-pressed={fftOn} onClick={() => setFft(true)}>FFT CH1</button>
          </div>
        </Field>
      </div>
      <canvas ref={ref} className="scope-screen" role="img" aria-label={`Oscilloscope: ${traces[ch1]?.name ?? ''}${y2 ? ` and ${traces[ch2].name}` : ''}`} />
      <div className="scope-meas mono">
        {fft ? <span>FFT of {traces[ch1]?.name} (flat-top window), 0 … {formatSI(50 / (tdiv * 10) * 10, 'Hz')} across the screen; bars scaled to the largest component.</span> : (
          <>
            <span className="ch1">CH1 {meas(s1, traces[ch1]?.unit ?? 'V')}</span>
            {s2 && <span className="ch2">CH2 {meas(s2, traces[ch2].unit)}</span>}
          </>
        )}
      </div>
    </div>
  );
}

/** 4½-digit multimeter on an operating-point result: DC volts between two nets, DC current through a part, resistance between two nets. */
export function Multimeter({ r }: { r: OpResult }) {
  const project = useStore((s) => s.project);
  const nets = useMemo(() => selectableNets(project), [project]);
  const [mode, setMode] = useState<'V' | 'A' | 'Ω'>('V');
  const [plus, setPlus] = useState(nets[1] ?? nets[0]);
  const [minus, setMinus] = useState(nets[0]);
  const parts = Object.entries(r.components).filter(([id, c]) => project.components[id] && c.current !== undefined);
  const [part, setPart] = useState(parts[0]?.[0] ?? '');
  const volt = (n: string) => (n.startsWith('0') ? 0 : r.nodeVoltages[n] ?? NaN);
  let reading = '';
  let note = '';
  if (mode === 'V') reading = meterReading(volt(plus) - volt(minus), 'V');
  else if (mode === 'A') reading = part ? meterReading(r.components[part]?.current ?? NaN, 'A') : '—';
  else {
    try {
      reading = meterReading(equivalentResistance(project, plus, minus).ohms, 'Ω');
      note = 'Measured with the circuit de-energised (sources removed), as a real ohmmeter requires.';
    } catch (e) {
      reading = '—';
      note = (e as Error).message;
    }
  }
  return (
    <div className="dmm">
      <div className="dmm-display mono" aria-live="polite">{reading}</div>
      <div className="seg" role="group" aria-label="Multimeter function">
        {(['V', 'A', 'Ω'] as const).map((m) => <button key={m} className={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => setMode(m)}>{m === 'V' ? 'DC V' : m === 'A' ? 'DC A' : 'Ω'}</button>)}
      </div>
      {mode === 'A' ? (
        <Field label="Current through"><select value={part} onChange={(e) => setPart(e.target.value)}>{parts.map(([id]) => <option key={id} value={id}>{project.components[id].ref}</option>)}</select></Field>
      ) : (
        <div className="row2">
          <Field label="Red probe (+)"><select value={plus} onChange={(e) => setPlus(e.target.value)}>{nets.map((n) => <option key={n}>{n}</option>)}</select></Field>
          <Field label="Black probe (COM)"><select value={minus} onChange={(e) => setMinus(e.target.value)}>{nets.map((n) => <option key={n}>{n}</option>)}</select></Field>
        </div>
      )}
      {note && <p className="note">{note}</p>}
    </div>
  );
}
