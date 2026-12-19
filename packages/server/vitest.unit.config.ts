import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: [
      'source/test/api-contract.test.ts',
      'source/test/architecture.test.ts',
      'source/test/benchmark.test.ts',
      'source/test/execution.test.ts',
      'source/test/gateway-availability.test.ts',
      'source/test/instrumentation.test.ts',
      'source/test/measurement.test.ts',
      'source/test/monitor-stats.test.ts',
      'source/test/protocols.test.ts',
      'source/test/replay-plan-only.test.ts',
      'source/test/runner-environment.test.ts',
      'source/test/schedule-modes.test.ts',
      'source/test/schema-conventions.test.ts',
      'source/test/simulation-plan.test.ts',
      'source/test/usage.test.ts',
    ],
  },
})
