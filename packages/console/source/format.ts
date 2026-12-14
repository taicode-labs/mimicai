export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-'
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`
  return `${Math.round(value)}ms`
}

export function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '-'
  return value.toFixed(digits)
}

export function formatSpeed(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined) return '-'
  return `${value.toFixed(digits)} tok/s`
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-'
  return `${(value * 100).toFixed(1)}%`
}

export function formatBytes(value: number | null | undefined): string {
  if (value === null || value === undefined || value <= 0) return '-'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value >= 10 * 1024 ? 0 : 1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '-'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const minutes = Math.floor(ms / 60_000)
  const seconds = Math.round((ms % 60_000) / 1000)
  return `${minutes}m ${seconds}s`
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
