import { formatMs } from '@taicode/common-base/format'

export const DURATION_AXIS_WIDTH = 56
export const PERCENT_AXIS_WIDTH = 48

export function formatDurationAxisTick(value: number): string {
  return formatMs(value)
}

export function formatPercentAxisTick(value: number): string {
  if (!Number.isFinite(value)) return '-'
  return `${Number.isInteger(value) ? value : Number(value.toFixed(1))}%`
}
