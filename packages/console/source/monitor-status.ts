import type { StatusTone } from '@taicode/common-web/components'

import { conclusionReasonText } from '@root/measurement'
import type { MonitorView } from '@root/services/mimicai'
import { joinSentences, translate } from '@root/locale'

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
    return { label: translate("已停用"), tone: 'warning' }
  }
  if (monitorWaitingForSamples(monitor)) {
    return { label: translate("等待样本"), tone: 'info' }
  }
  if (monitor.conclusion.validity === 'valid') {
    return { label: translate("运行正常"), tone: 'success' }
  }
  if (monitor.conclusion.validity === 'degraded') {
    return { label: translate("最近测量降级"), tone: 'warning' }
  }
  return { label: translate("最近测量异常"), tone: 'danger' }
}

export function monitorStateDetail(monitor: MonitorView): string | null {
  if (!monitor.enabled) return null

  const reason = conclusionReasonText(monitor.conclusion)
  const error = monitor.lastErrorCode === null ? null : translate("错误码 {value0}", { value0: (monitor.lastErrorCode) })
  const detail = joinSentences([reason, error]
    .filter((value): value is string => value !== null && value !== ''))
  return detail === '' ? null : detail
}
