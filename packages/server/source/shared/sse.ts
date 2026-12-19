import type { SseEvent } from './types'

function fieldLines(value: string): string[] {
  return value.split('\n').map((line) => `data: ${line}`)
}

export function formatSseEvents(event: SseEvent): string {
  const lines: string[] = []
  if (event.event !== undefined) lines.push(`event: ${event.event}`)
  if (event.id !== undefined) lines.push(`id: ${event.id}`)
  if (event.retry !== undefined) lines.push(`retry: ${event.retry}`)
  lines.push(...fieldLines(event.data))
  return `${lines.join('\n')}\n\n`
}

/**
 * 解析已录制好的 SSE 正文。空块被忽略；多行 data 按 SSE 规则用换行拼接。
 */
export function parseSseText(text: string): SseEvent[] {
  const normalized = text.replace(/\r\n/g, '\n')
  const blocks = normalized.split(/\n\n+/)
  const events: SseEvent[] = []

  for (const block of blocks) {
    if (block.trim() === '') continue
    const data: string[] = []
    const event: Omit<SseEvent, 'data'> = {}

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue
      const separator = line.indexOf(':')
      if (separator < 0) continue
      const key = line.slice(0, separator)
      const value = line.slice(separator + 1).replace(/^ /, '')
      if (key === 'data') data.push(value)
      else if (key === 'event') event.event = value
      else if (key === 'id') event.id = value
      else if (key === 'retry' && Number.isFinite(Number(value))) event.retry = Number(value)
    }

    if (data.length > 0) events.push({ ...event, data: data.join('\n') })
  }

  return events
}

/**
 * 从增量文本中取出已经以空行结束的 SSE 事件，并保留最后一个未完成帧。
 * 这样逐块消费响应时，可以按事件到达时间而不是按 TCP 分包时间计算首内容延迟。
 */
export function drainCompleteSseEvents(text: string): {
  events: SseEvent[]
  remainder: string
} {
  const events: SseEvent[] = []
  let remainder = text
  for (;;) {
    const separator = /\r?\n\r?\n/.exec(remainder)
    if (separator === null) break
    events.push(...parseSseText(remainder.slice(0, separator.index)))
    remainder = remainder.slice(separator.index + separator[0].length)
  }
  return { events, remainder }
}
