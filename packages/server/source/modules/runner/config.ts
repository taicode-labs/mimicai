import { SystemError } from '@errors'

import { type RunConfig,RunConfigSchema } from './schema'

export function parseRunConfig(value: unknown): RunConfig {
  const parsed = RunConfigSchema.safeParse(value)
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
