import { formatDate, formatDateTime } from '@taicode/common-base/datetime'
import { formatMs } from '@taicode/common-base/format'

export const MISSING_VALUE = '—'

export function formatOptionalDate(value: string | null | undefined): string {
  return value === null || value === undefined ? MISSING_VALUE : formatDate(value)
}

export function formatOptionalDateTime(value: string | null | undefined): string {
  return value === null || value === undefined ? MISSING_VALUE : formatDateTime(value)
}

export function formatOptionalMs(value: number | null | undefined): string {
  return value === null || value === undefined ? MISSING_VALUE : formatMs(value)
}

export function formatSpeed(value: number | null | undefined, unit: string, digits = 1): string {
  if (value === null || value === undefined) return MISSING_VALUE
  return `${value.toFixed(digits)} ${unit}`
}

export function responseModeLabel(streaming: boolean): string {
  return streaming ? 'SSE 流式' : 'JSON 非流式'
}

export function experimentSummaryLabel(streaming: boolean, cassetteName: string | null): string {
  return `${streaming ? 'SSE' : 'JSON'} · ${cassetteName ?? '通用 Prompt'}`
}

export function statusTone(status: string): 'success' | 'danger' | 'warning' | 'info' | 'neutral' {
  switch (status.toLowerCase()) {
    case 'success':
    case 'ok':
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

export function runStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return '等待中'
    case 'running':
      return '运行中'
    case 'success':
      return '已完成'
    case 'failed':
      return '失败'
    case 'cancelled':
      return '已取消'
    default:
      return status
  }
}

export function runTriggerLabel(trigger: string): string {
  switch (trigger.toLowerCase()) {
    case 'manual':
      return '手动'
    case 'schedule':
    case 'scheduled':
      return '定时'
    case 'once':
      return '单次'
    default:
      return trigger
  }
}

export function isRunActive(status: string): boolean {
  const normalized = status.toLowerCase()
  return normalized === 'pending' || normalized === 'running'
}

export function taskModeLabel(mode: string): string {
  switch (mode.toLowerCase()) {
    case 'manual':
      return '手动'
    case 'once':
      return '单次'
    case 'cron':
      return '定时'
    default:
      return mode
  }
}

export function monitorStatusLabel(status: string | null, enabled: boolean): string {
  if (!enabled) return '已停用'
  if (status === null) return '等待采样'
  switch (status.toLowerCase()) {
    case 'success':
      return '采样正常'
    case 'failed':
      return '采样失败'
    case 'error':
      return '目标异常'
    default:
      return status
  }
}
