import type { StatusTextTone } from '@taicode/common-web/components'

import {
  conclusionReasonText,
  mimicaiMeasurementFailureLabel,
} from '@root/measurement'
import type { MonitorView } from '@root/services/mimicai'
import { joinSentences, translate } from '@root/locale'

export interface MonitorState {
  readonly label: string
  readonly tone: StatusTextTone
}

export function monitorWaitingForSamples(monitor: MonitorView): boolean {
  if (!monitor.enabled || monitor.lastErrorCode !== null) return false
  if (monitor.conclusion.formal.total === 0) return true
  if (monitor.conclusion.formal.failed > 0) return false
  return (
    monitor.conclusion.validity === 'invalid'
    && monitor.conclusion.validityReasons.length > 0
    && monitor.conclusion.validityReasons.every((reason) => (
      reason.code.startsWith('INSUFFICIENT_')
    ))
  )
}

export function monitorState(monitor: MonitorView): MonitorState {
  if (!monitor.enabled) {
    return { label: translate("已停用"), tone: 'warning' }
  }
  if (monitorWaitingForSamples(monitor)) {
    return { label: translate("等待样本"), tone: 'info' }
  }
  const mimicaiFailure = mimicaiMeasurementFailureLabel(monitor.conclusion)
  if (mimicaiFailure !== null) {
    return { label: mimicaiFailure, tone: 'danger' }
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
