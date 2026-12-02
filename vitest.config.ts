import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The checked-in PNG alpha fixtures need more than Vitest's 5s default on shared CI workers.
    testTimeout: 15000,
    maxWorkers: 4,
  },
});
