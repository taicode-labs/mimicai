import type { EntryTiming, TimingOptions, TimingResolution, Usage } from './types'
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
  profile?: (TimingOptions & { name: string }) | null
  recorded?: EntryTiming | null
  overrides?: Partial<TimingOptions>
  defaults: TimingOptions
  usage: Usage | null
  fallbackText: string
  seed: string
}

export function resolveTiming(input: ResolveTimingInput): TimingResolution {
  const base = input.profile ?? input.defaults
  const latencyMs = input.overrides?.latencyMs
    ?? input.profile?.latencyMs
    ?? input.recorded?.latencyMs
    ?? base.latencyMs
  const generationSpeed = input.overrides?.generationSpeed ?? input.profile?.generationSpeed ?? base.generationSpeed
  const latencyJitter = input.overrides?.latencyJitter ?? base.latencyJitter
  const generationSpeedJitter = input.overrides?.generationSpeedJitter ?? base.generationSpeedJitter

  const outputUnits = input.usage?.outputUnits ?? estimateUnits(input.fallbackText)
  const effectiveLatency = applyJitter(latencyMs, latencyJitter, `${input.seed}:latency`)
  const effectiveGenerationSpeed = Math.max(
    0.001,
    applyJitter(generationSpeed, generationSpeedJitter, `${input.seed}:generation-speed`),
  )
  const generationMs = (outputUnits / effectiveGenerationSpeed) * 1000

  return {
    latencyMs: Math.round(effectiveLatency),
    generationSpeed: effectiveGenerationSpeed,
    latencyJitter,
    generationSpeedJitter,
    source: input.overrides !== undefined
      ? 'override'
      : input.profile === undefined || input.profile === null
        ? 'defaults'
        : input.profile.name,
    outputUnits,
    generationMs,
    totalMs: Math.round(effectiveLatency + generationMs),
  }
}
