import { digestJson } from './canonical-json'

const REQUEST_TRANSPORT_KEYS = new Set(['stream', 'stream_options'])

/**
 * 返回只保留请求语义内容的普通对象。
 *
 * 协议、方法、路径与流式方式由执行上下文单独承载，因此请求体只忽略顶层
 * `stream` 与 `stream_options`。嵌套在消息、工具定义或 Schema 中的同名字段
 * 仍然属于语义内容，不能忽略。
 */
export function semanticRequestBody(body: unknown): unknown {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body
  const prototype = Object.getPrototypeOf(body) as unknown
  if (prototype !== Object.prototype && prototype !== null) return body

  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (REQUEST_TRANSPORT_KEYS.has(key)) continue
    result[key] = value
  }
  return result
}

/**
 * 生成统一的请求语义摘要。
 *
 * 模拟计划绑定、测量单元、批前探测匹配、观测持久化与数据集匹配必须共用
 * 这一规则，避免不同层各自解释“同一请求”。
 */
export function requestDigest(body: unknown): string {
  return digestJson(semanticRequestBody(body))
}
