import { useSyncExternalStore } from 'react';

/** Learning progress, kept in this browser only (localStorage). */
export interface Progress {
  /** lessons played or stepped through to the last caption */
  lessons: string[];
  /** best quiz score per lesson */
  quizzes: Record<string, { best: number; total: number }>;
  /** solved challenges */
  challenges: string[];
}

const KEY = 'ntcs.progress';
const EMPTY: Progress = { lessons: [], quizzes: {}, challenges: [] };

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Read saved progress, ignoring anything malformed. */
export function parseProgress(raw: string | null | undefined): Progress {
  if (!raw) return EMPTY;
  try {
    const o = JSON.parse(raw) as Record<string, unknown> | null;
    const quizzes: Progress['quizzes'] = {};
    for (const [k, v] of Object.entries((o?.quizzes ?? {}) as Record<string, { best?: unknown; total?: unknown } | null>))
      if (typeof v?.best === 'number' && typeof v.total === 'number' && v.total > 0) quizzes[k] = { best: Math.min(Math.max(0, v.best), v.total), total: v.total };
    return { lessons: strings(o?.lessons), quizzes, challenges: strings(o?.challenges) };
  } catch {
    return EMPTY;
  }
}

function read(): Progress {
  try {
    return parseProgress(globalThis.localStorage?.getItem(KEY));
  } catch {
    return EMPTY;
  }
}

let state = read();
const listeners = new Set<() => void>();

function save(next: Progress): void {
  state = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: progress lasts for this session */
  }
  listeners.forEach((l) => l());
}

export const getProgress = (): Progress => state;
export const lessonDone = (id: string): void => {
  if (!state.lessons.includes(id)) save({ ...state, lessons: [...state.lessons, id] });
};
export const challengeDone = (id: string): void => {
  if (!state.challenges.includes(id)) save({ ...state, challenges: [...state.challenges, id] });
};
export function quizDone(id: string, score: number, total: number): void {
  const old = state.quizzes[id];
  if (old && old.best / old.total >= score / total) return;
  save({ ...state, quizzes: { ...state.quizzes, [id]: { best: score, total } } });
}
export const resetProgress = (): void => save(EMPTY);

export function useProgress(): Progress {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getProgress, getProgress);
}

/** Quizzes count as passed from 70 % correct. */
export const quizPassed = (p: Progress, id: string): boolean => !!p.quizzes[id] && p.quizzes[id].best / p.quizzes[id].total >= 0.7;
