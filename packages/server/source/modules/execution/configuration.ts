import type { ProtocolPathInput } from '@root/protocols'
import { requireProtocolAdapter } from '@root/protocols'

export function resolveExecutionPath(protocol: string, input: ProtocolPathInput): string {
  return requireProtocolAdapter(protocol).resolvePath(input)
}

/**
 * 将协议路径拼到入口地址，同时兼容入口已经包含 /v1 或 /v1beta 等公共前缀的情况。
 */
export function endpointRequestUrl(baseUrl: string, requestPath: string): string {
  const base = new URL(baseUrl)
  const basePath = base.pathname.replace(/\/+$/u, '')
  const normalizedRequestPath = requestPath.startsWith('/') ? requestPath : `/${requestPath}`
  const requestSegments = normalizedRequestPath.split('/').filter(Boolean)

  let appendedPath = normalizedRequestPath
  if (basePath !== '' && normalizedRequestPath.startsWith(`${basePath}/`)) {
    appendedPath = normalizedRequestPath.slice(basePath.length)
  } else if (
    basePath !== ''
    && requestSegments.length > 0
    && basePath.endsWith(`/${requestSegments[0]}`)
  ) {
    appendedPath = `/${requestSegments.slice(1).join('/')}`
  }

  base.pathname = `${basePath}${appendedPath}`.replace(/\/{2,}/gu, '/')
  base.search = ''
  base.hash = ''
  return base.toString()
}
