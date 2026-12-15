import { SystemError } from '@errors'

import { type RunConfig,RunConfigSchema } from './schema'

export function parseRunConfig(value: unknown): RunConfig {
  // 迁移会删除旧版 protocolConfig；部署尚未完成时，历史报告仍可能携带该字段。
  const normalized = (
    typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && Object.hasOwn(value, 'protocolConfig')
  )
    ? (() => {
        const config = { ...value as Record<string, unknown> }
        delete config.protocolConfig
        return config
      })()
    : value
  const parsed = RunConfigSchema.safeParse(normalized)
  if (!parsed.success) {
    throw new SystemError(
      'UNKNOWN_ERROR',
      {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
      '测试运行配置快照不符合当前 schema',
    )
  }
  return parsed.data
}
