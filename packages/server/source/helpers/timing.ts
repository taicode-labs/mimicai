import type { RecordedTiming, SimulationTiming, TimingResolution, Usage } from './types'
import { estimateUnits } from './usage'

function hashSeed(seed: string): number {
  let hash = 2166136261
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/** 稳定的 [-1, 1) 抖动，同一个 seed 永远得到同一个值，压测可复现。 */
export function seededJitter(seed: string): number {
  const hash = hashSeed(seed)
  return (hash / 0xffffffff) * 2 - 1
}

export function applyJitter(value: number, fraction: number, seed: string): number {
  if (fraction <= 0) return value
  const bounded = Math.min(1, fraction)
  return Math.max(0, value * (1 + seededJitter(seed) * bounded))
}

interface ResolveTimingInput {
  timingPreset?: (SimulationTiming & { name: string }) | null
  recorded?: RecordedTiming | null
  overrides?: Partial<SimulationTiming>
  defaults: SimulationTiming
  usage: Usage | null
  fallbackText: string
  seed: string
}

export function resolveTiming(input: ResolveTimingInput): TimingResolution {
  const base = input.timingPreset ?? input.defaults
  const latencyMilliseconds = input.overrides?.latencyMilliseconds
    ?? input.timingPreset?.latencyMilliseconds
    ?? input.recorded?.latencyMilliseconds
    ?? base.latencyMilliseconds
  const generationSpeed = input.overrides?.generationSpeed ?? input.timingPreset?.generationSpeed ?? base.generationSpeed
  const latencyJitter = input.overrides?.latencyJitter ?? base.latencyJitter
  const generationSpeedJitter = input.overrides?.generationSpeedJitter ?? base.generationSpeedJitter

  const outputUnits = input.usage?.outputUnits ?? estimateUnits(input.fallbackText)
  const effectiveLatency = applyJitter(latencyMilliseconds, latencyJitter, `${input.seed}:latency`)
  const effectiveGenerationSpeed = Math.max(
    0.001,
    applyJitter(generationSpeed, generationSpeedJitter, `${input.seed}:generation-speed`),
  )
  const generationDurationMilliseconds = (outputUnits / effectiveGenerationSpeed) * 1000

  return {
    latencyMilliseconds: effectiveLatency,
    generationSpeed: effectiveGenerationSpeed,
    latencyJitter,
    generationSpeedJitter,
    source: input.overrides !== undefined
      ? 'override'
      : input.timingPreset === undefined || input.timingPreset === null
        ? 'defaults'
        : input.timingPreset.name,
    outputUnits,
    generationDurationMilliseconds,
    totalDurationMilliseconds: effectiveLatency + generationDurationMilliseconds,
  }
}
