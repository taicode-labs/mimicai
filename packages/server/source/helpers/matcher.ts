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

export function normalizePath(path: string): string {
  const clean = path.split('?')[0].replace(/\/+$/, '')
  return clean === '' ? '/' : clean
}

/** 上游路径可能省略 `/v1`，匹配时同时登记去版本前缀的形态。 */
export function pathVariants(path: string): string[] {
  const normalized = normalizePath(path)
  // Gemini 用路径动词区分 generateContent / streamGenerateContent。
  // 同一条 cassette 可同时服务流式与非流式请求，匹配时归一到同一路径。
  const canonical = normalized.replace(/:(?:streamGenerateContent|generateContent)$/, ':generateContent')
  const stripped = canonical.replace(/^\/v\d+(?:beta\d*)?(?=\/)/, '')
  return stripped === canonical
    ? [...new Set([normalized, canonical])]
    : [...new Set([normalized, canonical, stripped])]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      const record = asRecord(part)
      if (record === null) return ''
      if (typeof record.text === 'string') return record.text
      if (typeof record.content === 'string') return record.content
      return ''
    })
    .join('\n')
}

function partsText(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts
    .map((part) => {
      const record = asRecord(part)
      return record !== null && typeof record.text === 'string' ? record.text : ''
    })
    .filter((text) => text !== '')
    .join('\n')
}

function geminiContentsText(contents: unknown): string {
  if (!Array.isArray(contents)) return ''
  return contents
    .map((content) => {
      const record = asRecord(content)
      if (record === null) return ''
      const role = typeof record.role === 'string' ? record.role : ''
      return `${role}:${partsText(record.parts)}`
    })
    .join('\n')
}

/** 提取用户可比较的文本：messages、Responses 的 input、Completions 的 prompt。 */
export function requestText(body: unknown): string {
  const root = asRecord(body)
  if (root === null) return ''

  if (Array.isArray(root.messages)) {
    return root.messages
      .map((message) => {
        const record = asRecord(message)
        if (record === null) return ''
        const role = typeof record.role === 'string' ? record.role : ''
        return `${role}:${contentText(record.content)}`
      })
      .join('\n')
  }

  if (Array.isArray(root.contents)) return geminiContentsText(root.contents)
  if (typeof root.input === 'string') return root.input
  if (Array.isArray(root.input)) return contentText(root.input)
  if (typeof root.prompt === 'string') return root.prompt
  if (typeof root.system === 'string') return root.system
  return ''
}

export function lastUserText(body: unknown): string {
  const root = asRecord(body)
  if (root === null) return ''
  if (Array.isArray(root.messages)) {
    for (let index = root.messages.length - 1; index >= 0; index -= 1) {
      const record = asRecord(root.messages[index])
      if (record === null || record.role !== 'user') continue
      return contentText(record.content)
    }
  }
  if (Array.isArray(root.contents)) {
    for (let index = root.contents.length - 1; index >= 0; index -= 1) {
      const record = asRecord(root.contents[index])
      if (record === null || (record.role !== undefined && record.role !== 'user')) continue
      const text = partsText(record.parts)
      if (text !== '') return text
    }
  }
  if (typeof root.input === 'string') return root.input
  return ''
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
  entry: ReplayEntry
  fingerprint: string
  tokens: Set<string>
  lastMessage: string
  paths: string[]
}

export function indexEntry(entry: ReplayEntry): IndexedEntry {
  const text = requestText(entry.request.body)
  return {
    entry,
    fingerprint: canonicalBody(entry.request.body),
    tokens: tokenize(text),
    lastMessage: lastUserText(entry.request.body),
    paths: pathVariants(entry.request.path),
  }
}

export interface MatchRequest {
  method: string
  path: string
  body: unknown
  headers?: Record<string, string | string[] | undefined>
}

export interface MatchOptions {
  threshold: number
  onMiss: 'error' | 'nearest'
  cassetteName?: string
  entryId?: string
  protocol?: string
  sessionId?: string
  sessionCursor?: number
}

export interface MatchResult {
  entry: ReplayEntry
  score: number
  mode: 'pinned-entry' | 'session' | 'content' | 'nearest'
}

function header(headers: MatchRequest['headers'], name: string): string | undefined {
  const found = headers?.[name] ?? headers?.[name.toLowerCase()]
  return Array.isArray(found) ? found[0] : found
}

export function requestModel(body: unknown): string | null {
  const root = asRecord(body)
  return root !== null && typeof root.model === 'string' ? root.model : null
}

export function requestSessionId(req: MatchRequest): string | undefined {
  const fromHeader = header(req.headers, 'x-mimicai-session')
    ?? header(req.headers, 'x-session-id')
    ?? header(req.headers, 'x-conversation-id')
  if (fromHeader !== undefined && fromHeader.trim() !== '') return fromHeader.trim()

  const root = asRecord(req.body)
  if (root === null) return undefined
  const metadata = asRecord(root.metadata)
  for (const value of [root.session_id, root.conversation_id, metadata?.session_id, metadata?.conversation_id]) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return undefined
}

export function requestStream(body: unknown, headers: MatchRequest['headers']): boolean {
  const root = asRecord(body)
  if (root !== null && typeof root.stream === 'boolean') return root.stream
  return header(headers, 'accept')?.includes('text/event-stream') ?? false
}

/**
 * 选择回放条目。
 *
 * 优先级：显式 entryId > 指定 cassette 的 session 游标 > 内容相似度。
 * session 模式是「连续抓包」的关键：多轮对话的后续请求天然与首轮不同，
 * 只靠相似度会反复命中同一个条目。
 */
export function findMatch(entries: readonly IndexedEntry[], request: MatchRequest, options: MatchOptions): MatchResult | null {
  const method = request.method.toUpperCase()
  const variants = pathVariants(request.path)
  const model = requestModel(request.body)
  const fingerprint = canonicalBody(request.body)
  const tokens = tokenize(requestText(request.body))
  const lastMessage = lastUserText(request.body)

  let candidates = entries.filter((candidate) => {
    if (candidate.entry.request.method !== method) return false
    if (!candidate.paths.some((path) => variants.includes(path))) return false
    if (options.cassetteName !== undefined && candidate.entry.cassetteName !== options.cassetteName) return false
    if (options.protocol !== undefined && candidate.entry.protocol !== options.protocol) return false
    if (model !== null && candidate.entry.request.body !== null && requestModel(candidate.entry.request.body) !== null) {
      if (requestModel(candidate.entry.request.body) !== model) return false
    }
    return true
  })

  if (candidates.length === 0 && options.cassetteName !== undefined) {
    candidates = entries.filter((candidate) => {
      if (candidate.entry.request.method !== method) return false
      if (options.protocol !== undefined && candidate.entry.protocol !== options.protocol) return false
      return candidate.entry.cassetteName === options.cassetteName && candidate.paths.some((path) => variants.includes(path))
    })
  }

  if (options.entryId !== undefined) {
    const pinned = candidates.find((candidate) => candidate.entry.id === options.entryId)
    if (pinned !== undefined) return { entry: pinned.entry, score: 1, mode: 'pinned-entry' }
  }

  if (options.sessionId !== undefined) {
    const sessionEntries = candidates
      .filter((candidate) => candidate.entry.sessionId === options.sessionId)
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
      const lastMessageBonus = lastMessage !== '' && candidate.lastMessage === lastMessage ? 0.3 : 0
      return { candidate, score: Math.min(0.99, similarity * 0.7 + lastMessageBonus) }
    })
    .sort((left, right) => right.score - left.score)

  const best = scored[0]
  if (best === undefined) return null
  if (best.score >= options.threshold) return { entry: best.candidate.entry, score: best.score, mode: 'content' }
  if (options.onMiss === 'nearest') return { entry: best.candidate.entry, score: best.score, mode: 'nearest' }
  return null
}
