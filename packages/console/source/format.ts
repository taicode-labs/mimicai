import { formatDate, formatDateTime } from '@taicode/common-base/datetime'

import { taskModeLabel as scheduleModeLabel } from '@root/base/schedule-modes'
import { translate } from '@root/locale'

export const MISSING_VALUE = '—'

export function formatOptionalDate(value: string | null | undefined): string {
  return value === null || value === undefined ? MISSING_VALUE : formatDate(value)
}

export function formatOptionalDateTime(value: string | null | undefined): string {
  return value === null || value === undefined ? MISSING_VALUE : formatDateTime(value)
}

export function formatSpeed(value: number | null | undefined, unit: string, digits = 1): string {
  if (value === null || value === undefined) return MISSING_VALUE
  return `${value.toFixed(digits)} ${unit}`
}

export function formatCompactSpeed(value: number | null | undefined, unit: string, digits = 1): string {
  if (value === null || value === undefined) return MISSING_VALUE
  const magnitude = Math.abs(value)
  if (magnitude >= 1_000_000) return `${(value / 1_000_000).toFixed(digits)}M ${unit}`
  if (magnitude >= 10_000) return `${(value / 1_000).toFixed(digits)}k ${unit}`
  return formatSpeed(value, unit, digits)
}

export function statusTone(status: string): 'success' | 'danger' | 'warning' | 'info' | 'neutral' {
  switch (status.toLowerCase()) {
    case 'success':
      return 'success'
    case 'failed':
    case 'error':
      return 'danger'
    case 'miss':
    case 'pending':
    case 'cancelled':
      return 'warning'
    case 'running':
      return 'info'
    default:
      return 'neutral'
  }
}

export function executionStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return translate("等待中")
    case 'running':
      return translate("运行中")
    case 'success':
      return translate("已完成")
    case 'failed':
      return translate("失败")
    case 'cancelled':
      return translate("已取消")
    default:
      return status
  }
}

export function executionTriggerLabel(trigger: string): string {
  switch (trigger.toLowerCase()) {
    case 'manual':
      return translate("手动")
    case 'schedule':
      return translate("定时")
    default:
      return trigger
  }
}

export function isExecutionActive(status: string): boolean {
  const normalized = status.toLowerCase()
  return normalized === 'pending' || normalized === 'running'
}

export function taskModeLabel(mode: string): string {
  return scheduleModeLabel(mode)
}

export function monitorStatusLabel(status: string | null, enabled: boolean): string {
  if (!enabled) return translate("已停用")
  if (status === null) return translate("等待采样")
  switch (status.toLowerCase()) {
    case 'success':
      return translate("采样正常")
    case 'failed':
      return translate("采样失败")
    case 'error':
      return translate("目标异常")
    default:
      return status
  }
}
