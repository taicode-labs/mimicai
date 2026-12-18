import type { StatusTone } from '@taicode/common-web/components'

import { conclusionReasonText } from '@root/measurement'
import type { MonitorView } from '@root/services/mimicai'

export interface MonitorState {
  readonly label: string
  readonly tone: StatusTone
}

export function monitorWaitingForSamples(monitor: MonitorView): boolean {
  return (
    monitor.enabled
    && monitor.conclusion.formal.total === 0
    && monitor.lastErrorCode === null
  )
}

export function monitorState(monitor: MonitorView): MonitorState {
  if (!monitor.enabled) {
    return { label: '已停用', tone: 'warning' }
  }
  if (monitorWaitingForSamples(monitor)) {
    return { label: '等待样本', tone: 'info' }
  }
  if (monitor.conclusion.validity === 'valid') {
    return { label: '运行正常', tone: 'success' }
  }
  if (monitor.conclusion.validity === 'degraded') {
    return { label: '最近测量降级', tone: 'warning' }
  }
  return { label: '最近测量异常', tone: 'danger' }
}

export function monitorStateDetail(monitor: MonitorView): string | null {
  if (!monitor.enabled) return null

  const reason = conclusionReasonText(monitor.conclusion)
  const error = monitor.lastErrorCode === null ? null : `错误码 ${monitor.lastErrorCode}`
  const detail = [reason, error]
    .filter((value): value is string => value !== null && value !== '')
    .join('；')
  return detail === '' ? null : detail
}
