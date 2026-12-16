import { formatSseEvents, parseSseText } from '@helpers/sse'
import type { SseEvent, Usage } from '@helpers/types'
import { normalizeUsage } from '@helpers/usage'
import type { ProtocolAdapter } from '@root/protocols'
import { z } from 'zod'

const LoadShapeRangeSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  min: z.number().nullable(),
  max: z.number().nullable(),
  average: z.number().nullable(),
})

export const DatasetLoadShapeSchema = z.object({
  entryCount: z.number().int().nonnegative(),
  responseModes: z.object({
    streaming: z.number().int().nonnegative(),
    nonStreaming: z.number().int().nonnegative(),
  }),
  requestBytes: LoadShapeRangeSchema,
  responseBytes: LoadShapeRangeSchema,
  inputUnits: LoadShapeRangeSchema,
  outputUnits: LoadShapeRangeSchema,
  streamEvents: LoadShapeRangeSchema,
})

export type DatasetLoadShape = z.infer<typeof DatasetLoadShapeSchema>

export interface DatasetLoadShapeEntry {
  readonly request: {
    readonly body: unknown
  }
  readonly response: {
    readonly body?: unknown
    readonly stream?: readonly SseEvent[] | string
  }
  readonly usage?: unknown
}

function serializedBytes(value: unknown): number {
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8')
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
}

function streamEventsOf(value: readonly SseEvent[] | string | undefined): SseEvent[] | null {
  if (value === undefined) return null
  return typeof value === 'string' ? parseSseText(value) : [...value]
}

function responseBytesOf(entry: DatasetLoadShapeEntry, stream: readonly SseEvent[] | null): number {
  if (stream !== null) {
    return Buffer.byteLength(stream.map((event) => formatSseEvents(event)).join(''), 'utf8')
  }
  return serializedBytes(entry.response.body)
}

function usageOf(entry: DatasetLoadShapeEntry, adapter: ProtocolAdapter | null, stream: readonly SseEvent[] | null): Usage | null {
  const direct = normalizeUsage(entry.usage)
  if (direct !== null) return direct
  if (adapter === null) return null
  return adapter.parseResponse({
    streaming: stream !== null,
    ...(entry.response.body === undefined ? {} : { body: entry.response.body }),
    ...(stream === null ? {} : { stream }),
  }).usage
}

function range(values: readonly number[]) {
  if (values.length === 0) {
    return {
      sampleCount: 0,
      min: null,
      max: null,
      average: null,
    }
  }
  const total = values.reduce((sum, value) => sum + value, 0)
  return {
    sampleCount: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    average: total / values.length,
  }
}

function unitValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null
}

export function summarizeDatasetLoadShape(entries: readonly DatasetLoadShapeEntry[], adapter: ProtocolAdapter | null): DatasetLoadShape {
  const requestBytes: number[] = []
  const responseBytes: number[] = []
  const inputUnits: number[] = []
  const outputUnits: number[] = []
  const streamEvents: number[] = []
  let streaming = 0
  let nonStreaming = 0

  for (const entry of entries) {
    const stream = streamEventsOf(entry.response.stream)
    if (stream === null) nonStreaming += 1
    else {
      streaming += 1
      streamEvents.push(stream.length)
    }
    requestBytes.push(serializedBytes(entry.request.body))
    responseBytes.push(responseBytesOf(entry, stream))
    const usage = usageOf(entry, adapter, stream)
    const input = unitValue(usage?.inputUnits)
    const output = unitValue(usage?.outputUnits)
    if (input !== null) inputUnits.push(input)
    if (output !== null) outputUnits.push(output)
  }

  return {
    entryCount: entries.length,
    responseModes: { streaming, nonStreaming },
    requestBytes: range(requestBytes),
    responseBytes: range(responseBytes),
    inputUnits: range(inputUnits),
    outputUnits: range(outputUnits),
    streamEvents: range(streamEvents),
  }
}
