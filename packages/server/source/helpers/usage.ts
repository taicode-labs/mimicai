import type { Usage } from './types'

/**
 * 合并流式响应中分段提供的 usage。字段语义由各协议适配器解析，
 * 这里只处理输入、输出和总计量的中性合并规则。
 */
export function mergeUsage(left: Usage | null, right: Usage | null): Usage | null {
  if (left === null) return right
  if (right === null) return left
  const inputUnits = right.inputUnits ?? left.inputUnits
  const outputUnits = right.outputUnits ?? left.outputUnits
  const totalUnits = right.totalUnits ?? left.totalUnits
    ?? (inputUnits === undefined && outputUnits === undefined
      ? undefined
      : (inputUnits ?? 0) + (outputUnits ?? 0))
  return {
    ...(inputUnits === undefined ? {} : { inputUnits }),
    ...(outputUnits === undefined ? {} : { outputUnits }),
    ...(totalUnits === undefined ? {} : { totalUnits }),
  }
}

function usageNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined
}

/**
 * 将持久化的 usage 归一化为模型无关计量。
 *
 * `inputTokens` 等旧 key 仅用于兼容历史 Cassette；新写入和对外模型一律使用
 * `inputUnits` / `outputUnits` / `totalUnits`。
 */
export function normalizeUsage(value: unknown): Usage | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const inputUnits = usageNumber(record.inputUnits) ?? usageNumber(record.inputTokens)
  const outputUnits = usageNumber(record.outputUnits) ?? usageNumber(record.outputTokens)
  const explicitTotal = usageNumber(record.totalUnits) ?? usageNumber(record.totalTokens)

  if (inputUnits === undefined && outputUnits === undefined && explicitTotal === undefined) {
    return null
  }
  const totalUnits = explicitTotal
    ?? (inputUnits === undefined && outputUnits === undefined
      ? undefined
      : (inputUnits ?? 0) + (outputUnits ?? 0))

  return {
    ...(inputUnits === undefined ? {} : { inputUnits }),
    ...(outputUnits === undefined ? {} : { outputUnits }),
    ...(totalUnits === undefined ? {} : { totalUnits }),
  }
}

/**
 * 协议没有提供计量信息时，按内容体积估算一个稳定的正数。
 * 该值不代表某个具体模型的 tokenizer。
 */
export function estimateUnits(text: string): number {
  const compact = text.replace(/\s+/g, '')
  if (compact === '') return 1
  return Math.max(1, Math.ceil(compact.length / 3))
}
