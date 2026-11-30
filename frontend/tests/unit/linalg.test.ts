import { describe, expect, it } from 'vitest';
import { LuCache, luFactor, luSolve, SingularMatrixError, solveReal } from '../../src/simulation/linalg';

/** Deterministic pseudo-random generator (mulberry32) so failures are reproducible. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randMatrix = (n: number, r: () => number) => Array.from({ length: n }, () => Float64Array.from({ length: n }, () => (r() < 0.6 ? 0 : r() * 2 - 1))).map((row, i) => (row[i] += n, row));

describe('LU factorisation reuse', () => {
  it('luFactor + luSolve gives bit-identical results to solveReal', () => {
    const r = rng(42);
    for (const n of [1, 2, 5, 17, 60]) {
      const A = randMatrix(n, r);
      // force row swaps: scale a sub-diagonal entry above the diagonal
      if (n > 2) A[n - 1][0] = 10 * n;
      const b = Float64Array.from({ length: n }, () => r() * 10 - 5);
      expect(Array.from(luSolve(luFactor(A), b))).toEqual(Array.from(solveReal(A, b)));
    }
  });

  it('LuCache factors once while the matrix is unchanged and refactors when it changes', () => {
    const r = rng(7);
    const A = randMatrix(8, r);
    const c = new LuCache();
    for (let k = 0; k < 5; k++) {
      const b = Float64Array.from({ length: 8 }, () => r());
      expect(Array.from(c.solve(A, b))).toEqual(Array.from(solveReal(A, b)));
    }
    expect(c.misses).toBe(1);
    expect(c.hits).toBe(4);
    A[3][3] += 1; // caller mutates its own storage: the cache must notice
    const b = Float64Array.from({ length: 8 }, () => r());
    expect(Array.from(c.solve(A, b))).toEqual(Array.from(solveReal(A, b)));
    expect(c.misses).toBe(2);
  });

  it('reports the singular unknown like solveReal', () => {
    const A = [Float64Array.from([1, 2]), Float64Array.from([2, 4])];
    expect(() => luFactor(A)).toThrow(SingularMatrixError);
  });
});
