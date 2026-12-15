import { createHash } from 'node:crypto'

const MAX_DEPTH = 128

function serialize(
  value: unknown,
  seen: Set<object>,
  depth: number,
): string {
  if (depth > MAX_DEPTH) {
    throw new RangeError('JSON 值嵌套层级超过限制')
  }
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value)
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('规范化 JSON 不接受非有限数字')
    }
    return JSON.stringify(value)
  }
  if (typeof value !== 'object') {
    throw new TypeError(`规范化 JSON 不接受 ${typeof value} 类型`)
  }
  if (seen.has(value)) {
    throw new TypeError('规范化 JSON 不接受循环引用')
  }
  seen.add(value)

  let serialized: string
  if (Array.isArray(value)) {
    const items = value.map((item) => {
      if (item === undefined) {
        throw new TypeError('规范化 JSON 的数组项不能是 undefined')
      }
      return serialize(item, seen, depth + 1)
    })
    serialized = `[${items.join(',')}]`
  } else {
    const prototype = Object.getPrototypeOf(value) as unknown
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('规范化 JSON 只接受普通对象')
    }
    const entries: string[] = []
    for (const key of Object.keys(value).sort()) {
      const entryValue = (value as Record<string, unknown>)[key]
      if (entryValue === undefined) continue
      entries.push(`${JSON.stringify(key)}:${serialize(entryValue, seen, depth + 1)}`)
    }
    serialized = `{${entries.join(',')}}`
  }

  seen.delete(value)
  return serialized
}

/**
 * 对 JSON 值生成键顺序稳定的文本，用于计划完整性和请求绑定摘要。
 */
export function canonicalJson(value: unknown): string {
  return serialize(value, new Set(), 0)
}

export function digestJson(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}
