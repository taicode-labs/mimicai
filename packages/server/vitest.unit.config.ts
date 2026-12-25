import tsconfigPaths from 'vite-tsconfig-paths'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: [
      'prisma/schema.test.ts',
      'source/architecture.test.ts',
      'source/modules/execution/executor.test.ts',
      'source/modules/execution/transport.test.ts',
      'source/modules/instrumentation/service.test.ts',
      'source/modules/measurement/analysis.test.ts',
      'source/modules/measurement/gateway-availability.test.ts',
      'source/modules/measurement/speed.test.ts',
      'source/modules/monitor/projection.test.ts',
      'source/modules/monitor/sampler.test.ts',
      'source/modules/monitor/startup-groups.test.ts',
      'source/modules/monitor/stats.test.ts',
      'source/modules/monitor/time.test.ts',
      'source/modules/observation/pipeline.test.ts',
      'source/modules/report/projection.test.ts',
      'source/modules/replay/service.test.ts',
      'source/modules/runner/benchmark.test.ts',
      'source/modules/runner/schema.test.ts',
      'source/modules/simulation/plan.test.ts',
      'source/modules/task/schedule-modes.test.ts',
      'source/protocols/index.test.ts',
      'source/server.test.ts',
      'source/shared/usage.test.ts',
    ],
  },
})
