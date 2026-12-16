import { availableParallelism } from 'node:os'
import {
  monitorEventLoopDelay,
  performance,
} from 'node:perf_hooks'
import { getHeapStatistics } from 'node:v8'

export interface EventLoopSamplerSnapshot {
  readonly eventLoopDelayMilliseconds: number
  readonly metadata: Readonly<Record<string, number | null>>
}

export interface EventLoopSampler {
  sample(): EventLoopSamplerSnapshot
  current(): EventLoopSamplerSnapshot
  dispose(): void
}

export interface EventLoopSamplerOptions {
  readonly resolutionMilliseconds?: number
}

function nanosecondsToMilliseconds(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value / 1_000_000 : 0
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) && value >= 0 ? value : null
}

export function createEventLoopSampler(
  options: EventLoopSamplerOptions = {},
): EventLoopSampler {
  const histogram = monitorEventLoopDelay({
    resolution: options.resolutionMilliseconds ?? 20,
  })
  histogram.enable()
  const cpuCount = Math.max(1, availableParallelism())

  let previousCpu = process.cpuUsage()
  let previousWallMilliseconds = performance.now()

  function snapshot(reset: boolean): EventLoopSamplerSnapshot {
    const count = Number(histogram.count)
    const meanMilliseconds = count > 0 ? nanosecondsToMilliseconds(histogram.mean) : 0
    const p50Milliseconds = count > 0 ? nanosecondsToMilliseconds(histogram.percentile(50)) : 0
    const p95Milliseconds = count > 0 ? nanosecondsToMilliseconds(histogram.percentile(95)) : 0
    const p99Milliseconds = count > 0 ? nanosecondsToMilliseconds(histogram.percentile(99)) : 0
    const maxMilliseconds = count > 0 ? nanosecondsToMilliseconds(histogram.max) : 0

    const wallMilliseconds = performance.now()
    const cpu = process.cpuUsage()
    const elapsedMilliseconds = Math.max(0, wallMilliseconds - previousWallMilliseconds)
    const cpuMilliseconds = Math.max(
      0,
      (cpu.user - previousCpu.user + cpu.system - previousCpu.system) / 1_000,
    )
    const processCpuPercent = elapsedMilliseconds > 0
      ? finiteOrNull((cpuMilliseconds / elapsedMilliseconds) * 100)
      : null
    const cpuPercent = processCpuPercent === null
      ? null
      : finiteOrNull(processCpuPercent / cpuCount)
    const memory = process.memoryUsage()
    const heapLimitBytes = getHeapStatistics().heap_size_limit
    const memoryUsedRatio = heapLimitBytes > 0
      ? finiteOrNull(memory.heapUsed / heapLimitBytes)
      : null

    if (reset) {
      previousCpu = cpu
      previousWallMilliseconds = wallMilliseconds
      histogram.reset()
    }

    return {
      eventLoopDelayMilliseconds: p95Milliseconds,
      metadata: {
        eventLoopDelayMeanMilliseconds: meanMilliseconds,
        eventLoopDelayP50Milliseconds: p50Milliseconds,
        eventLoopDelayP95Milliseconds: p95Milliseconds,
        eventLoopDelayP99Milliseconds: p99Milliseconds,
        eventLoopDelayMaxMilliseconds: maxMilliseconds,
        eventLoopSampleCount: count,
        cpuPercent,
        processCpuPercent,
        cpuCount,
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        heapTotalBytes: memory.heapTotal,
        heapLimitBytes,
        memoryUsedRatio,
      },
    }
  }

  return {
    sample() {
      return snapshot(true)
    },
    current() {
      return snapshot(false)
    },
    dispose() {
      histogram.disable()
    },
  }
}
