/**
 * Instrument measurements on sampled waveforms (uniform time step): what an oscilloscope's measure
 * menu and a true-RMS multimeter report. Pure functions, tested against closed-form values.
 */

export interface WaveStats {
  min: number;
  max: number;
  vpp: number;
  /** time average (trapezoidal) */
  mean: number;
  /** true RMS including DC */
  rms: number;
  /** RMS of the AC part only (what a meter shows in AC mode) */
  acRms: number;
  /** from mean-level crossings, Hz (null when fewer than two full periods are visible) */
  frequency: number | null;
  /** fraction of each period above the mean level (null without a frequency) */
  duty: number | null;
}

export function stats(y: ArrayLike<number>, dt: number): WaveStats {
  const n = y.length;
  let min = Infinity;
  let max = -Infinity;
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    min = Math.min(min, y[i]);
    max = Math.max(max, y[i]);
    if (i > 0) {
      s += ((y[i] + y[i - 1]) / 2) * dt;
      s2 += ((y[i] * y[i] + y[i - 1] * y[i - 1]) / 2) * dt;
    }
  }
  const T = (n - 1) * dt;
  const mean = T > 0 ? s / T : y[0];
  const rms = T > 0 ? Math.sqrt(s2 / T) : Math.abs(y[0]);
  const acRms = Math.sqrt(Math.max(0, rms * rms - mean * mean));
  const { frequency, duty } = periodic(y, dt, (min + max) / 2);
  return { min, max, vpp: max - min, mean, rms, acRms, frequency, duty };
}

/** Rising crossings of `level`, with linear interpolation, in seconds from the first sample. */
export function crossings(y: ArrayLike<number>, dt: number, level: number, rising = true): number[] {
  const out: number[] = [];
  for (let i = 1; i < y.length; i++) {
    const a = y[i - 1] - level;
    const b = y[i] - level;
    if (rising ? a < 0 && b >= 0 : a > 0 && b <= 0) out.push((i - 1 + a / (a - b)) * dt);
  }
  return out;
}

function periodic(y: ArrayLike<number>, dt: number, level: number): { frequency: number | null; duty: number | null } {
  if (Math.abs(Math.max(...Array.from(y)) - Math.min(...Array.from(y))) < 1e-12) return { frequency: null, duty: null };
  const up = crossings(y, dt, level, true);
  if (up.length < 3) return { frequency: null, duty: null };
  // average period over whole periods between the first and last rising crossing
  const period = (up[up.length - 1] - up[0]) / (up.length - 1);
  const down = crossings(y, dt, level, false);
  let high = 0;
  let count = 0;
  for (let k = 0; k + 1 < up.length; k++) {
    const d = down.find((t) => t > up[k] && t < up[k + 1]);
    if (d !== undefined) {
      high += d - up[k];
      count++;
    }
  }
  return { frequency: 1 / period, duty: count ? high / count / period : null };
}

/** Index of the first trigger event (crossing of `level` in the given direction) at or after `from`. */
export function triggerIndex(y: ArrayLike<number>, level: number, rising = true, from = 0): number | null {
  for (let i = Math.max(1, from); i < y.length; i++) {
    const a = y[i - 1];
    const b = y[i];
    if (rising ? a < level && b >= level : a > level && b <= level) return i;
  }
  return null;
}

/**
 * Single-sided amplitude spectrum of the last 2^k samples, as an oscilloscope's FFT function shows
 * it. A flat-top window (coherent gain corrected) keeps the amplitude error below about 0.1 % even
 * when a tone falls between frequency bins; a Hann window would read up to 15 % low there.
 * Amplitudes are peak values.
 */
export function spectrum(y: ArrayLike<number>, dt: number, maxPoints = 4096): { freq: Float64Array; amp: Float64Array } {
  let n = 1;
  while (n * 2 <= Math.min(y.length, maxPoints)) n *= 2;
  const start = y.length - n;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let wsum = 0;
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / n;
    const w = FT[0] - FT[1] * Math.cos(x) + FT[2] * Math.cos(2 * x) - FT[3] * Math.cos(3 * x) + FT[4] * Math.cos(4 * x);
    re[i] = y[start + i] * w;
    wsum += w;
  }
  fft(re, im);
  const half = n / 2;
  const freq = new Float64Array(half);
  const amp = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    freq[k] = k / (n * dt);
    amp[k] = ((k === 0 ? 1 : 2) * Math.hypot(re[k], im[k])) / wsum;
  }
  return { freq, amp };
}

/** Flat-top window coefficients (as in common FFT analysers). */
const FT = [0.21557895, 0.41663158, 0.277263158, 0.083578947, 0.006947368];

/** In-place iterative radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j];
        const ai = im[i + j];
        const br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br;
        im[i + j] = ai + bi;
        re[i + j + len / 2] = ar - br;
        im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** Autorange a reading for a multimeter-style display: 4½ digits (±19999 counts). */
export function meterReading(value: number, unit: string): string {
  if (!Number.isFinite(value)) return value > 0 ? 'OL' : '-OL';
  const prefixes: [number, string][] = [[1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n']];
  const a = Math.abs(value);
  const [scale, p] = a === 0 ? prefixes[2] : (prefixes.find(([s]) => a >= s * 0.99995) ?? prefixes[prefixes.length - 1]);
  const v = value / scale;
  const digits = Math.abs(v) >= 1000 ? 1 : Math.abs(v) >= 100 ? 2 : Math.abs(v) >= 10 ? 3 : 4;
  return `${v.toFixed(digits)} ${p}${unit}`;
}
