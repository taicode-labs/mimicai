import { UserError } from '@errors'
import { DatasetChecksumSchema, DatasetVersionSchema } from '@helpers/dataset'
import { parseSseText } from '@helpers/sse'
import type { EntryTiming, RecordedRequest, RecordedResponse, ReplayEntry, SseEvent, Usage } from '@helpers/types'
import { normalizeUsage } from '@helpers/usage'
import { ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const SseEventSchema = z.object({
  event: z.string().optional(),
  id: z.string().optional(),
  retry: z.number().int().optional(),
  data: z.string(),
})

const UsageFieldsSchema = z.object({
  inputUnits: z.number().nonnegative().optional(),
  outputUnits: z.number().nonnegative().optional(),
  totalUnits: z.number().nonnegative().optional(),
})

function canonicalUsageInput(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
  const record = value as Record<string, unknown>
  return {
    ...record,
    ...(record.inputUnits === undefined && record.inputTokens !== undefined
      ? { inputUnits: record.inputTokens }
      : {}),
    ...(record.outputUnits === undefined && record.outputTokens !== undefined
      ? { outputUnits: record.outputTokens }
      : {}),
    ...(record.totalUnits === undefined && record.totalTokens !== undefined
      ? { totalUnits: record.totalTokens }
      : {}),
  }
}

export const UsageSchema = z
  .preprocess(canonicalUsageInput, UsageFieldsSchema)
  .transform((usage): Usage => normalizeUsage(usage) ?? {})

const HeaderMapSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))

export const CassetteEntryInputSchema = z.object({
  id: z.string().optional(),
  sequence: z.number().int().nonnegative().optional(),
  sessionId: z.string().optional(),
  request: z.object({
    method: z.string().optional(),
    path: z.string().min(1),
    headers: HeaderMapSchema.optional(),
    body: z.unknown(),
  }),
  response: z.object({
    status: z.number().int().min(100).max(599).optional(),
    headers: HeaderMapSchema.optional(),
    body: z.unknown().optional(),
    stream: z.union([z.array(SseEventSchema), z.string()]).optional(),
  }),
  usage: UsageSchema.optional(),
  timing: z.object({
    latencyMs: z.number().nonnegative().optional(),
    totalMs: z.number().nonnegative().optional(),
  }).optional(),
  tags: z.array(z.string()).optional(),
})

export type CassetteEntryInput = z.infer<typeof CassetteEntryInputSchema>

export type ParsedEntry = Omit<ReplayEntry, 'id' | 'cassetteId' | 'cassetteName' | 'protocol' | 'cassetteVersion'> & { id?: string }

export const CassetteSourceSchema = z.enum(['builtin', 'official', 'upload'])

export const CassetteImportBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  source: CassetteSourceSchema.optional(),
  protocol: ProtocolIdSchema.optional(),
  version: DatasetVersionSchema.optional(),
  sha256: DatasetChecksumSchema.optional(),
  replace: z.boolean().optional(),
  entries: z.array(z.unknown()).min(1),
})

export type CassetteImportBody = z.infer<typeof CassetteImportBodySchema>

export const CassetteEntryPreviewSchema = z.object({
  id: z.string(),
  sequence: z.number().int(),
  sessionId: z.string().nullable(),
  requestMethod: z.string(),
  requestPath: z.string(),
  requestModel: z.string().nullable(),
  responseStatus: z.number().int(),
  streaming: z.boolean(),
  outputUnits: z.number().int().nullable(),
  tags: z.array(z.string()),
})

export type CassetteEntryPreview = z.infer<typeof CassetteEntryPreviewSchema>

export const CassetteSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  source: CassetteSourceSchema.nullable(),
  protocol: ProtocolIdSchema,
  version: z.string(),
  sha256: z.string().nullable(),
  requestPath: z.string().nullable(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  entryCount: z.number().int(),
  models: z.array(z.string()),
  createdTime: z.string(),
  updatedTime: z.string(),
})

export type CassetteSummary = z.infer<typeof CassetteSummarySchema>

export const CassetteStatsSchema = z.object({
  cassettes: z.number().int(),
  entries: z.number().int(),
  sessions: z.number().int(),
})

export type CassetteStats = z.infer<typeof CassetteStatsSchema>

const CassetteEntryUsageSchema = z.object({
  inputUnits: z.number().nonnegative().optional(),
  outputUnits: z.number().nonnegative().optional(),
  totalUnits: z.number().nonnegative().optional(),
})

const CassetteEntryTimingSchema = z.object({
  latencyMs: z.number().nonnegative().optional(),
  totalMs: z.number().nonnegative().optional(),
})

export const CassetteEntryDetailSchema = z.object({
  id: z.string(),
  cassetteId: z.string(),
  cassetteName: z.string(),
  protocol: ProtocolIdSchema,
  cassetteVersion: z.string(),
  sequence: z.number().int(),
  sessionId: z.string().nullable(),
  request: z.object({
    method: z.string(),
    path: z.string(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown(),
  }),
  response: z.object({
    status: z.number().int(),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
    stream: z.array(SseEventSchema).optional(),
  }),
  usage: CassetteEntryUsageSchema.nullable(),
  timing: CassetteEntryTimingSchema.nullable(),
  tags: z.array(z.string()),
})

export type CassetteEntryDetail = z.infer<typeof CassetteEntryDetailSchema>

interface RawRequestEvent {
  type: 'request'
  requestId: string
  index: number
  sequence?: number
  sessionId?: string
  method?: string
  path: string
  headers?: Record<string, string>
  body: unknown
}

interface RawResponseEvent {
  type: 'response'
  requestId: string
  status?: number
  headers?: Record<string, string>
  body?: unknown
  stream?: SseEvent[] | string
  usage?: Usage
  timing?: EntryTiming
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeHeaders(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const result: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      result[key.toLowerCase()] = String(item)
    }
  }
  return Object.keys(result).length === 0 ? undefined : result
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (trimmed === '' || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return value
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function toEntry(input: CassetteEntryInput, index: number): ParsedEntry {
  const request = input.request
  const headers = normalizeHeaders(request.headers)
  const body = parseMaybeJson(request.body)
  const stream = input.response.stream === undefined
    ? undefined
    : typeof input.response.stream === 'string'
      ? parseSseText(input.response.stream)
      : input.response.stream
  const responseBody = parseMaybeJson(input.response.body)
  const response: RecordedResponse = {
    status: input.response.status ?? 200,
    ...(normalizeHeaders(input.response.headers) === undefined ? {} : { headers: normalizeHeaders(input.response.headers) }),
    ...(responseBody === undefined ? {} : { body: responseBody }),
    ...(stream === undefined ? {} : { stream }),
  }
  const requestRecord: RecordedRequest = {
    method: (request.method ?? 'POST').toUpperCase(),
    path: request.path,
    ...(headers === undefined ? {} : { headers }),
    body,
  }

  return {
    ...(input.id === undefined ? {} : { id: input.id }),
    sequence: input.sequence ?? index,
    sessionId: input.sessionId ?? null,
    request: requestRecord,
    response,
    usage: input.usage ?? null,
    timing: input.timing ?? null,
    tags: input.tags ?? [],
  }
}

function parseEntry(input: unknown, index: number): CassetteEntryInput {
  const parsed = CassetteEntryInputSchema.safeParse(input)
  if (parsed.success) return parsed.data

  const issues = parsed.error.issues
    .slice(0, 3)
    .map((issue) => issue.path.length === 0 ? issue.message : `${issue.path.join('.')}: ${issue.message}`)
  throw new UserError(
    'INVALID_CASSETTE_ENTRY',
    { index: String(index), issues },
    `第 ${index + 1} 条字段格式不正确：${issues.join('；')}`,
  )
}

/**
 * 支持两种输入：
 * - 一条 cassette entry（`{ request, response }`）
 * - 原始连续性事件（`{ type: 'request' | 'response', requestId, ... }`）
 *
 * 原始事件按 requestId 合并，顺序取请求出现顺序；这样抓包侧不需要先配对再导入。
 */
export function parseImportEntries(rawEntries: readonly unknown[]): ParsedEntry[] {
  const paired: CassetteEntryInput[] = []
  const requests = new Map<string, RawRequestEvent>()
  const responses = new Map<string, RawResponseEvent>()
  const order: string[] = []

  rawEntries.forEach((raw, index) => {
    if (!isRecord(raw)) {
      throw new UserError('INVALID_CASSETTE_ENTRY', { index: String(index) }, `第 ${index + 1} 条不是对象`)
    }

    if (raw.type === 'request') {
      const requestId = typeof raw.requestId === 'string' ? raw.requestId : `req-${index + 1}`
      if (!requests.has(requestId) && !responses.has(requestId)) order.push(requestId)
      requests.set(requestId, {
        type: 'request',
        requestId,
        index,
        sequence: typeof raw.sequence === 'number' ? raw.sequence : undefined,
        sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : undefined,
        method: typeof raw.method === 'string' ? raw.method : undefined,
        path: typeof raw.path === 'string' ? raw.path : '',
        headers: normalizeHeaders(raw.headers),
        body: raw.body,
      })
      return
    }

    if (raw.type === 'response') {
      const requestId = typeof raw.requestId === 'string' ? raw.requestId : `req-${index + 1}`
      if (!requests.has(requestId) && !responses.has(requestId)) order.push(requestId)
      responses.set(requestId, {
        type: 'response',
        requestId,
        status: typeof raw.status === 'number' ? raw.status : undefined,
        headers: normalizeHeaders(raw.headers),
        body: raw.body,
        stream: Array.isArray(raw.stream) || typeof raw.stream === 'string' ? raw.stream as SseEvent[] | string : undefined,
        usage: raw.usage === undefined ? undefined : normalizeUsage(raw.usage) ?? undefined,
        timing: isRecord(raw.timing) ? raw.timing as EntryTiming : undefined,
      })
      return
    }

    if ('request' in raw && 'response' in raw) {
      paired.push(parseEntry(raw, index))
      return
    }

    throw new UserError('INVALID_CASSETTE_ENTRY', { index: String(index) }, `第 ${index + 1} 条既不是 request/response 事件，也不是完整条目`)
  })

  for (const requestId of order) {
    const request = requests.get(requestId)
    const response = responses.get(requestId)
    if (request === undefined) {
      throw new UserError('INVALID_CASSETTE_ENTRY', { requestId }, `requestId=${requestId} 只有响应，没有请求`)
    }
    if (request.path === '') {
      throw new UserError('INVALID_CASSETTE_ENTRY', { requestId }, `requestId=${requestId} 缺少请求路径`)
    }
    paired.push(parseEntry({
      sequence: request.sequence,
      sessionId: request.sessionId,
      request: {
        method: request.method,
        path: request.path,
        headers: request.headers,
        body: request.body,
      },
      response: {
        status: response?.status ?? 200,
        headers: response?.headers,
        body: response?.body,
        stream: response?.stream,
      },
      usage: response?.usage,
      timing: response?.timing,
    }, request.index))
  }

  return paired.map(toEntry)
}
