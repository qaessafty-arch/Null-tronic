import { useSyncExternalStore } from 'react';
import type { FlowData } from './flow';

/**
 * Playback position of a transient result on the live schematic. Kept outside the main store: it
 * changes on every animation frame, and only the canvas, the time bar and the plot cursor follow it.
 */
export interface Playback {
  /** Position in the record, 0…1. */
  pos: number;
  playing: boolean;
  /** Seconds of real time to play the whole record at 1×. */
  speed: number;
}

export const PLAY_SECONDS = 8;
export const SPEEDS = [0.25, 0.5, 1, 2] as const;

let state: Playback = { pos: 0, playing: true, speed: 1 };
const listeners = new Set<() => void>();

export const getPlayback = (): Playback => state;
export function setPlayback(patch: Partial<Playback>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function subscribePlayback(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const usePlayback = (): Playback => useSyncExternalStore(subscribePlayback, getPlayback, getPlayback);

/** Advance by `dt` seconds of real time, looping at the end of the record. */
export function advancePlayback(dt: number): void {
  if (!state.playing) return;
  setPlayback({ pos: (state.pos + (dt * state.speed) / PLAY_SECONDS) % 1 });
}

export const frameAt = (flow: FlowData, pos: number): number => (flow.time ? Math.min(flow.frames - 1, Math.max(0, Math.round(pos * (flow.frames - 1)))) : 0);

export const prefersReducedMotion = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
