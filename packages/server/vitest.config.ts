import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globalSetup: 'source/test/global-setup.ts',
    pool: 'forks',
    fileParallelism: false,
    maxWorkers: 1,
    isolate: true,
    sequence: {
      concurrent: false,
    },
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
})
