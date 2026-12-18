import {
  EvidenceTable,
  type EvidenceAttributionStatus,
  type EvidenceRecord,
} from '@root/base/evidence-table'
import type { MeasurementLabels } from '@root/measurement'

import type { MonitorDetail, MonitorSample } from '@root/services/mimicai'

const SAMPLE_PREVIEW_LIMIT = 20

interface MonitorSampleTableProps {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
  readonly refreshing: boolean
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
}

function sampleAttributionStatus(sample: MonitorSample): EvidenceAttributionStatus {
  if (sample.phase === 'probe') return 'not_applicable'
  if (!sample.succeeded || sample.attribution === null) return 'unavailable'
  if (!sample.attribution.planAssociationValid || sample.attribution.validity === 'invalid') {
    return 'invalid'
  }
  return sample.attribution.validity
}

function toEvidenceRecord(sample: MonitorSample): EvidenceRecord {
  const attributionStatus = sampleAttributionStatus(sample)
  const attribution = attributionStatus === 'valid' || attributionStatus === 'degraded'
    ? sample.attribution
    : null

  return {
    ...sample,
    concurrency: null,
    attributionStatus,
    mimicaiServiceLatencyMilliseconds: attribution?.mimicaiServiceLatencyMilliseconds ?? null,
    gatewayEmptyLatencyMilliseconds: attribution?.gatewayEmptyLatencyMilliseconds ?? null,
    gatewayPayloadLatencyMilliseconds: attribution?.gatewayPayloadLatencyMilliseconds ?? null,
    gatewayLatencyMilliseconds: attribution?.gatewayLatencyMilliseconds ?? null,
    generationSpeedLoss: attribution?.generationSpeedLoss ?? null,
    throughputSpeedLoss: attribution?.throughputSpeedLoss ?? null,
  }
}

function latestSamples(samples: readonly MonitorSample[]): readonly EvidenceRecord[] {
  return [...samples]
    .sort((left, right) => (
      right.startedTime.localeCompare(left.startedTime)
      || right.sequence - left.sequence
    ))
    .slice(0, SAMPLE_PREVIEW_LIMIT)
    .map(toEvidenceRecord)
}

export function MonitorSampleTable(props: MonitorSampleTableProps) {
  const { detail, labels, refreshing, protocolTitle } = props
  const rows = latestSamples([
    ...detail.monitorSamples,
    ...detail.probeSamples,
  ])
  const totalCount = detail.summary.total
    + detail.summary.gatewayProbeCount
    + detail.summary.mimicaiProbeCount

  return (
    <EvidenceTable
      rows={rows}
      totalCount={totalCount}
      storageKey="monitor-samples-v6"
      loading={refreshing}
      probeMode={false}
      labels={labels}
      protocolTitle={protocolTitle}
      protocolIconKey={props.protocolIconKey}
      mobileLabel="监控样本与对照证据"
      emptyTitle="还没有监控样本"
      emptyDescription="监控启用后会按固定间隔写入正式样本，并为每次采样并发保存经网关与直连 MimicAI 的空任务探测。"
    />
  )
}
