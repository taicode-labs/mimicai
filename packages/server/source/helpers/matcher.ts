import { SystemError } from '@errors'
import {
  getProtocolAdapter,
  inferProtocolAdapterFromPath,
} from '@root/protocols'

import type { ReplayEntry } from './types'

const VOLATILE_KEYS = new Set(['stream', 'stream_options'])

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (typeof value !== 'object' || value === null) return value
  const record = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    if (VOLATILE_KEYS.has(key)) continue
    result[key] = stableValue(record[key])
  }
  return result
}

export function canonicalBody(body: unknown): string {
  return JSON.stringify(stableValue(body))
}

/** 面向中英混合文本的粗略 token 集合；中文按字，英文按词。 */
export function tokenize(text: string): Set<string> {
  const tokens = text.toLowerCase().match(/[a-z0-9_]+|[\u4e00-\u9fff]/g) ?? []
  return new Set(tokens)
}

export function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) return 1
  let intersection = 0
  const [small, large] = left.size <= right.size ? [left, right] : [right, left]
  for (const token of small) if (large.has(token)) intersection += 1
  const union = left.size + right.size - intersection
  return union === 0 ? 1 : intersection / union
}

export interface IndexedEntry {
  readonly entry: ReplayEntry
  readonly fingerprint: string
  readonly tokens: Set<string>
  readonly lastMessage: string
  readonly paths: readonly string[]
  readonly model: string | null
  readonly sessionId: string | null
}

export function indexEntry(entry: ReplayEntry): IndexedEntry {
  const adapter = getProtocolAdapter(entry.protocol)
  if (adapter === null) {
    throw new SystemError(
      'UNKNOWN_ERROR',
      { module: 'cassette', operation: 'indexEntry' },
      `Cassette entry uses unregistered protocol: ${entry.protocol}`,
    )
  }
  const observation = adapter.inspectRequest({
    path: entry.request.path,
    body: entry.request.body,
    ...(entry.request.headers === undefined ? {} : { headers: entry.request.headers }),
  })
  return {
    entry,
    fingerprint: canonicalBody(entry.request.body),
    tokens: tokenize(observation.text),
    lastMessage: observation.lastUserText,
    paths: adapter.matchPathVariants(entry.request.path),
    model: observation.model,
    sessionId: observation.sessionId ?? entry.sessionId,
  }
}

export interface MatchRequest {
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly headers?: Record<string, string | string[] | undefined>
}

export interface MatchOptions {
  readonly threshold: number
  readonly onMiss: 'error' | 'nearest'
  readonly cassetteName?: string
  readonly datasetRevisionId?: string
  readonly entryId?: string
  readonly protocol?: string
  readonly sessionId?: string
  readonly sessionCursor?: number
}

export interface MatchResult {
  readonly entry: ReplayEntry
  readonly score: number
  readonly mode: 'pinned-entry' | 'session' | 'content' | 'nearest'
}

/**
 * 选择回放条目。
 *
 * 优先级：显式 entryId > 指定 cassette 的 session 游标 > 内容相似度。
 * 请求的模型、流式语义、文本、会话与路径变体全部由协议适配器解释；
 * 公共匹配器只负责排序和筛选。
 */
export function findMatch(entries: readonly IndexedEntry[], request: MatchRequest, options: MatchOptions): MatchResult | null {
  const protocolId = options.protocol ?? inferProtocolAdapterFromPath(request.path)?.descriptor.id
  const adapter = protocolId === undefined ? null : getProtocolAdapter(protocolId)
  if (adapter === null) return null

  const observation = adapter.inspectRequest({
    path: request.path,
    body: request.body,
    ...(request.headers === undefined ? {} : { headers: request.headers }),
  })
  const method = request.method.toUpperCase()
  const variants = adapter.matchPathVariants(request.path)
  const fingerprint = canonicalBody(request.body)
  const tokens = tokenize(observation.text)

  let candidates = entries.filter((candidate) => {
    if (candidate.entry.request.method !== method) return false
    if (!candidate.paths.some((path) => variants.includes(path))) return false
    if (
      options.datasetRevisionId !== undefined
      && candidate.entry.cassetteId !== options.datasetRevisionId
    ) return false
    if (options.cassetteName !== undefined && candidate.entry.cassetteName !== options.cassetteName) return false
    if (options.protocol !== undefined && candidate.entry.protocol !== options.protocol) return false
    if (observation.model !== null && candidate.model !== null && candidate.model !== observation.model) {
      return false
    }
    return true
  })

  if (candidates.length === 0 && options.cassetteName !== undefined) {
    candidates = entries.filter((candidate) => {
      if (candidate.entry.request.method !== method) return false
      if (
        options.datasetRevisionId !== undefined
        && candidate.entry.cassetteId !== options.datasetRevisionId
      ) return false
      if (options.protocol !== undefined && candidate.entry.protocol !== options.protocol) return false
      return candidate.entry.cassetteName === options.cassetteName
        && candidate.paths.some((path) => variants.includes(path))
    })
  }

  if (options.entryId !== undefined) {
    const pinned = candidates.find((candidate) => candidate.entry.id === options.entryId)
    if (pinned !== undefined) {
      return { entry: pinned.entry, score: 1, mode: 'pinned-entry' }
    }
  }

  const requestedSessionId = options.sessionId ?? observation.sessionId ?? undefined
  if (requestedSessionId !== undefined) {
    const sessionEntries = candidates
      .filter((candidate) => candidate.sessionId === requestedSessionId)
      .sort((left, right) => left.entry.sequence - right.entry.sequence)
    if (sessionEntries.length > 0) {
      const next = (options.sessionCursor ?? -1) + 1
      const exact = sessionEntries.find((candidate) => candidate.entry.sequence === next)
        ?? sessionEntries.find((candidate) => candidate.entry.sequence > (options.sessionCursor ?? -1))
        ?? sessionEntries[0]
      return { entry: exact.entry, score: 1, mode: 'session' }
    }
  }

  if (candidates.length === 0) return null

  const scored = candidates
    .map((candidate) => {
      if (candidate.fingerprint === fingerprint) return { candidate, score: 1 }
      const similarity = jaccard(tokens, candidate.tokens)
      const lastMessageBonus = observation.lastUserText !== ''
        && candidate.lastMessage === observation.lastUserText
        ? 0.3
        : 0
      return { candidate, score: Math.min(0.99, similarity * 0.7 + lastMessageBonus) }
    })
    .sort((left, right) => right.score - left.score)

  const best = scored[0]
  if (best === undefined) return null
  if (best.score >= options.threshold) {
    return { entry: best.candidate.entry, score: best.score, mode: 'content' }
  }
  if (options.onMiss === 'nearest') {
    return { entry: best.candidate.entry, score: best.score, mode: 'nearest' }
  }
  return null
}
