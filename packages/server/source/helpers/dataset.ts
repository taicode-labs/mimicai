import { createHash } from 'node:crypto'

import { z } from 'zod'

export const DEFAULT_DATASET_VERSION = '1.0.0'

export const DatasetSourceSchema = z.enum(['builtin', 'official', 'upload'])

export type DatasetSource = z.infer<typeof DatasetSourceSchema>

export const DatasetVersionSchema = z.string()
  .trim()
  .min(1)
  .max(40)
  .regex(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    '版本号必须符合 SemVer，例如 1.0.0',
  )

export const DatasetChecksumSchema = z.string()
  .trim()
  .regex(/^[a-fA-F0-9]{64}$/, 'SHA-256 必须由 64 位十六进制字符组成')
  .transform((value) => value.toLowerCase())

export function sha256Buffer(value: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, stableValue(item)]),
  )
}

export function sha256Json(value: unknown): string {
  return sha256Buffer(JSON.stringify(stableValue(value)))
}
