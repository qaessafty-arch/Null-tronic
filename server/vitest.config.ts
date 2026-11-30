import { defineConfig } from 'vitest/config';

// the tests share one database, so files run one after another
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], fileParallelism: false, testTimeout: 20000, hookTimeout: 20000 } });
