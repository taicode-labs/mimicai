import type { Usage } from './types'

/**
 * 合并流式响应中分段提供的 usage。字段语义由各协议适配器解析，
 * 这里只处理输入、输出和总 token 的中性合并规则。
 */
export function mergeUsage(left: Usage | null, right: Usage | null): Usage | null {
  if (left === null) return right
  if (right === null) return left
  const inputTokens = right.inputTokens ?? left.inputTokens
  const outputTokens = right.outputTokens ?? left.outputTokens
  const totalTokens = right.totalTokens ?? left.totalTokens
    ?? (inputTokens === undefined && outputTokens === undefined
      ? undefined
      : (inputTokens ?? 0) + (outputTokens ?? 0))
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
  }
}

export function estimateTokens(text: string): number {
  const compact = text.replace(/\s+/g, '')
  if (compact === '') return 1
  return Math.max(1, Math.ceil(compact.length / 3))
}
