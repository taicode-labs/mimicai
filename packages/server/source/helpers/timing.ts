import type { EntryTiming, TimingOptions, TimingResolution, Usage } from './types'
import { estimateTokens } from './usage'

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

export function resolveTiming(input: {
  profile?: (TimingOptions & { name: string }) | null
  recorded?: EntryTiming | null
  overrides?: Partial<TimingOptions>
  defaults: TimingOptions
  usage: Usage | null
  fallbackText: string
  seed: string
}): TimingResolution {
  const base = input.profile ?? input.defaults
  const ttftMs = input.overrides?.ttftMs ?? input.profile?.ttftMs ?? input.recorded?.ttftMs ?? base.ttftMs
  const tps = input.overrides?.tps ?? input.profile?.tps ?? base.tps
  const ttftJitter = input.overrides?.ttftJitter ?? base.ttftJitter
  const tpsJitter = input.overrides?.tpsJitter ?? base.tpsJitter

  const outputTokens = input.usage?.outputTokens ?? estimateTokens(input.fallbackText)
  const effectiveTtft = applyJitter(ttftMs, ttftJitter, `${input.seed}:ttft`)
  const effectiveTps = Math.max(0.001, applyJitter(tps, tpsJitter, `${input.seed}:tps`))
  const generationMs = (outputTokens / effectiveTps) * 1000

  return {
    ttftMs: Math.round(effectiveTtft),
    tps: effectiveTps,
    ttftJitter,
    tpsJitter,
    source: input.overrides !== undefined
      ? 'override'
      : input.profile === undefined || input.profile === null
        ? 'defaults'
        : input.profile.name,
    outputTokens,
    generationMs,
    totalMs: Math.round(effectiveTtft + generationMs),
  }
}
