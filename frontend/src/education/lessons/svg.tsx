/** Small SVG drawing kit for the animated lessons. Colours come from theme tokens via CSS classes (styles.css, "lessons"). */
import { useId, type ReactNode } from 'react';

export type Pt = [number, number];

export const d = (pts: Pt[]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');

export function lengthOf(pts: Pt[]): number {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
}

export function pointAt(pts: Pt[], s: number): Pt {
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (s <= seg || i === pts.length - 1) {
      const k = seg ? Math.min(1, s / seg) : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
    }
    s -= seg;
  }
  return pts[pts.length - 1];
}

/** Map a current (A) to an illustrative dot speed (px/s). Monotonic, readable from µA to amps. */
export const flowSpeed = (iA: number) => (Math.abs(iA) < 1e-9 ? 0 : Math.min(260, 26 * Math.sqrt(Math.abs(iA) * 1000)));

/** Moving charge dots along a polyline: speed in px/s (0 = still, nothing drawn). */
export function Flow({ pts, t, speed, gap = 26, cls = 'l-charge' }: { pts: Pt[]; t: number; speed: number; gap?: number; cls?: string }) {
  if (speed <= 0) return null;
  const L = lengthOf(pts);
  const off = (t * speed) % gap;
  const dots: ReactNode[] = [];
  for (let s = off; s < L; s += gap) {
    const [x, y] = pointAt(pts, s);
    dots.push(<circle key={s.toFixed(2)} cx={x} cy={y} r={3.4} className={cls} />);
  }
  return <g aria-hidden="true">{dots}</g>;
}

export const Wire = ({ pts, on, fault }: { pts: Pt[]; on?: boolean; fault?: boolean }) => <path d={d(pts)} className={`l-wire${on ? ' on' : ''}${fault ? ' fault' : ''}`} />;

/** Zig-zag resistor centred at (x, y). */
export function Res({ x, y, len = 70, vertical, label, value }: { x: number; y: number; len?: number; vertical?: boolean; label?: string; value?: string }) {
  const n = 6;
  const amp = 8;
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = -len / 2 + (len * i) / n;
    const b = i === 0 || i === n ? 0 : i % 2 ? -amp : amp;
    pts.push(vertical ? [x + b, y + a] : [x + a, y + b]);
  }
  return (
    <g>
      <rect x={vertical ? x - 12 : x - len / 2} y={vertical ? y - len / 2 : y - 12} width={vertical ? 24 : len} height={vertical ? len : 24} className="l-mask" />
      <path d={d(pts)} className="l-part" />
      {label && (
        <text x={vertical ? x + 18 : x} y={vertical ? y - 4 : y - 18} className="l-label" textAnchor={vertical ? 'start' : 'middle'}>
          {label}
        </text>
      )}
      {value && (
        <text x={vertical ? x + 18 : x} y={vertical ? y + 12 : y + 26} className="l-value" textAnchor={vertical ? 'start' : 'middle'}>
          {value}
        </text>
      )}
    </g>
  );
}

/** DC source (long plate = +) on a vertical wire, + at the top. */
export function Battery({ x, y, label }: { x: number; y: number; label?: string }) {
  return (
    <g>
      <rect x={x - 22} y={y - 14} width={44} height={28} className="l-mask" />
      <line x1={x - 20} y1={y - 8} x2={x + 20} y2={y - 8} className="l-part" />
      <line x1={x - 11} y1={y + 8} x2={x + 11} y2={y + 8} className="l-part thick" />
      <text x={x - 30} y={y - 4} className="l-value" textAnchor="end">+</text>
      {label && <text x={x - 30} y={y + 14} className="l-label" textAnchor="end">{label}</text>}
    </g>
  );
}

/** AC source circle with a sine. */
export function SineSource({ x, y, label }: { x: number; y: number; label?: string }) {
  const pts: Pt[] = [];
  for (let i = 0; i <= 16; i++) pts.push([x - 10 + (20 * i) / 16, y - 6 * Math.sin((i / 16) * 2 * Math.PI)]);
  return (
    <g>
      <circle cx={x} cy={y} r={18} className="l-part l-fillbg" />
      <path d={d(pts)} className="l-part" />
      {label && <text x={x - 26} y={y + 4} className="l-label" textAnchor="end">{label}</text>}
    </g>
  );
}

/** Lamp: circle with a cross; `glow` 0…1 lights it. */
export function Lamp({ x, y, glow, label }: { x: number; y: number; glow: number; label?: string }) {
  const g = Math.max(0, Math.min(1, glow));
  return (
    <g>
      {g > 0 && <circle cx={x} cy={y} r={18 + 16 * g} className="l-glow" opacity={0.15 + 0.55 * g} />}
      <circle cx={x} cy={y} r={14} className="l-part l-fillbg" />
      <path d={`M${x - 10} ${y - 10}L${x + 10} ${y + 10}M${x + 10} ${y - 10}L${x - 10} ${y + 10}`} className="l-part" />
      {label && <text x={x + 22} y={y + 4} className="l-label">{label}</text>}
    </g>
  );
}

/** Diode / LED pointing down (anode at the top), centred at (x, y). */
export function Diode({ x, y, glow = 0, led, label, down = true, right }: { x: number; y: number; glow?: number; led?: boolean; label?: string; down?: boolean; right?: boolean }) {
  const s = down ? 1 : -1;
  const g = Math.max(0, Math.min(1, glow));
  return (
    <g transform={right ? `rotate(-90 ${x} ${y})` : undefined}>
      {led && g > 0 && <circle cx={x} cy={y} r={16 + 18 * g} className="l-glow led" opacity={0.15 + 0.6 * g} />}
      <rect x={x - 14} y={y - 14} width={28} height={28} className="l-mask" />
      <path d={`M${x - 12} ${y - 10 * s}L${x + 12} ${y - 10 * s}L${x} ${y + 10 * s}Z`} className={`l-part${g > 0.05 ? ' l-on-fill' : ''}`} />
      <line x1={x - 12} y1={y + 10 * s} x2={x + 12} y2={y + 10 * s} className="l-part" />
      {led && <path d={`M${x + 14} ${y - 2}l9 -9m-4 0h4v4M${x + 14} ${y + 6}l9 -9m-4 0h4v4`} className="l-part thin" />}
      {label && <text x={x + 30} y={y + 4} className="l-label">{label}</text>}
    </g>
  );
}

/** Capacitor on a vertical wire; `fill` 0…1 shows stored charge. */
export function Cap({ x, y, fill = 0, label }: { x: number; y: number; fill?: number; label?: string }) {
  const n = Math.round(Math.max(0, Math.min(1, fill)) * 6);
  return (
    <g>
      <rect x={x - 22} y={y - 12} width={44} height={24} className="l-mask" />
      <line x1={x - 20} y1={y - 6} x2={x + 20} y2={y - 6} className="l-part thick" />
      <line x1={x - 20} y1={y + 6} x2={x + 20} y2={y + 6} className="l-part thick" />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <text x={x - 15 + i * 6} y={y - 11} className="l-sign">+</text>
          <text x={x - 15 + i * 6} y={y + 20} className="l-sign">−</text>
        </g>
      ))}
      {label && <text x={x + 28} y={y + 4} className="l-label">{label}</text>}
    </g>
  );
}

/** Push-button or switch contact on a horizontal wire between x1 and x2. */
export function Contact({ x1, x2, y, closed, nc, label }: { x1: number; x2: number; y: number; closed: boolean; nc?: boolean; label?: string }) {
  const lift = closed ? 0 : 12;
  return (
    <g>
      <rect x={x1} y={y - 16} width={x2 - x1} height={22} className="l-mask" />
      <circle cx={x1 + 3} cy={y} r={3} className="l-part l-fillbg" />
      <circle cx={x2 - 3} cy={y} r={3} className="l-part l-fillbg" />
      <line x1={x1 + 3} y1={y} x2={x2 - 3} y2={y - lift} className={`l-part${closed ? ' l-on' : ''}`} />
      {nc && <line x1={x2 - 3} y1={y} x2={x2 - 3} y2={y - 14} className="l-part thin" />}
      {label && <text x={(x1 + x2) / 2} y={y - 20} className="l-label" textAnchor="middle">{label}</text>}
    </g>
  );
}

export interface Series {
  pts: Pt[];
  cls: string;
  label?: string;
}

/** Axes plot in data coordinates. `xr`/`yr` are [min, max]. */
export function Plot({ x, y, w, h, xr, yr, series, xLabel, yLabel, marks = [], vlines = [], hlines = [], children }: { x: number; y: number; w: number; h: number; xr: Pt; yr: Pt; series: Series[]; xLabel?: string; yLabel?: string; marks?: { at: Pt; cls?: string; label?: string }[]; vlines?: { at: number; label?: string }[]; hlines?: { at: number; label?: string; cls?: string }[]; children?: ReactNode }) {
  const sx = (v: number) => x + ((v - xr[0]) / (xr[1] - xr[0])) * w;
  const syRaw = (v: number) => y + h - ((v - yr[0]) / (yr[1] - yr[0])) * h;
  const sy = (v: number) => syRaw(Math.max(yr[0], Math.min(yr[1], v)));
  const zeroY = yr[0] < 0 && yr[1] > 0 ? sy(0) : null;
  const clip = `pc${useId().replace(/[^A-Za-z0-9]/g, '')}`;
  return (
    <g>
      <clipPath id={clip}>
        <rect x={x} y={y} width={w} height={h} />
      </clipPath>
      <rect x={x} y={y} width={w} height={h} className="l-plot" />
      {zeroY !== null && <line x1={x} y1={zeroY} x2={x + w} y2={zeroY} className="l-axis" />}
      {hlines.map((l) => (
        <g key={`h${l.at}`}>
          <line x1={x} y1={sy(l.at)} x2={x + w} y2={sy(l.at)} className={l.cls ?? 'l-limit'} />
          {l.label && <text x={x + w - 4} y={sy(l.at) - 4} className="l-tick" textAnchor="end">{l.label}</text>}
        </g>
      ))}
      {vlines.map((l) => (
        <g key={`v${l.at}`}>
          <line x1={sx(l.at)} y1={y} x2={sx(l.at)} y2={y + h} className="l-limit" />
          {l.label && <text x={sx(l.at)} y={y + h + 13} className="l-tick" textAnchor="middle">{l.label}</text>}
        </g>
      ))}
      <g clipPath={`url(#${clip})`}>{series.map((s, i) => s.pts.length > 1 && <path key={i} d={d(s.pts.map(([a, b]) => [sx(a), syRaw(b)]))} className={s.cls} />)}</g>
      {marks.map((m, i) => (
        <g key={i}>
          <circle cx={sx(m.at[0])} cy={sy(m.at[1])} r={5} className={m.cls ?? 'l-mark'} />
          {m.label && <text x={sx(m.at[0]) + 8} y={sy(m.at[1]) - 8} className="l-value">{m.label}</text>}
        </g>
      ))}
      {xLabel && <text x={x + w} y={y + h + 26} className="l-tick" textAnchor="end">{xLabel}</text>}
      {yLabel && <text x={x} y={y - 6} className="l-tick">{yLabel}</text>}
      {children}
    </g>
  );
}

/** Key values shown on the stage, one per line. */
export function Readout({ x, y, lines }: { x: number; y: number; lines: (string | [string, 'ok' | 'bad' | 'warn'])[] }) {
  return (
    <g>
      {lines.map((l, i) => {
        const [text, tone] = typeof l === 'string' ? [l, null] : l;
        return (
          <text key={i} x={x} y={y + i * 18} className={`l-read${tone ? ` ${tone}` : ''}`}>
            {text}
          </text>
        );
      })}
    </g>
  );
}
