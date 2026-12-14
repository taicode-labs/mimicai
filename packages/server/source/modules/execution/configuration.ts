import { UserError } from '@errors'
import {
  DEFAULT_PROTOCOL_ID,
  getProtocolAdapter,
  inferProtocolFromPath,
  normalizeProtocolPath,
} from '@root/protocols'

export function resolveExecutionProtocol(input: {
  readonly bodyProtocol?: string
  readonly cassetteProtocol?: string
  readonly path: string
  readonly fallback?: string
}): string {
  const protocol = input.bodyProtocol
    ?? input.cassetteProtocol
    ?? inferProtocolFromPath(input.path)?.id
    ?? input.fallback
    ?? DEFAULT_PROTOCOL_ID
  if (getProtocolAdapter(protocol) === null) {
    throw new UserError('UNSUPPORTED_PROTOCOL', { protocol }, `协议「${protocol}」尚未注册执行适配器`)
  }
  if (input.bodyProtocol !== undefined
    && input.cassetteProtocol !== undefined
    && input.bodyProtocol !== input.cassetteProtocol) {
    throw new UserError(
      'PROTOCOL_CASSETTE_MISMATCH',
      { protocol: input.bodyProtocol, cassetteProtocol: input.cassetteProtocol },
      '请求协议与测试数据协议不一致',
    )
  }
  return protocol
}

export function resolveExecutionPath(protocol: string, candidate: string | undefined, streaming: boolean): string {
  const adapter = getProtocolAdapter(protocol)
  const path = candidate?.trim()
    || adapter?.descriptor.requestPaths[0]
    || '/v1/chat/completions'
  return normalizeProtocolPath(path, protocol, streaming)
}
