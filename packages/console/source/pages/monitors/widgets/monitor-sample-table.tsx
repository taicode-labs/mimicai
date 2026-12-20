import {
  EvidenceTable,
  type EvidenceAttributionStatus,
  type EvidenceRecord,
} from '@root/base/evidence-table'
import type { MeasurementLabels } from '@root/measurement'

import type { MonitorDetail, MonitorSample } from '@root/services/mimicai'
import { translate } from '@root/locale'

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

function monitorSequenceByGroup(detail: MonitorDetail): ReadonlyMap<string, number> {
  const sequenceByGroup = new Map<string, number>()
  for (const sample of detail.monitorSamples) {
    if (sample.comparisonGroupId === null) continue
    sequenceByGroup.set(sample.comparisonGroupId, sample.sequence)
  }
  return sequenceByGroup
}

function sampleSequenceOf(sample: MonitorSample, sequenceByGroup: ReadonlyMap<string, number>): number | null {
  if (sample.phase === 'monitor') return sample.sequence
  if (sample.comparisonGroupId === null) return null
  return sequenceByGroup.get(sample.comparisonGroupId) ?? null
}

function toEvidenceRecord(sample: MonitorSample, sampleSequence: number | null): EvidenceRecord {
  const attributionStatus = sampleAttributionStatus(sample)
  const attribution = attributionStatus === 'valid' || attributionStatus === 'degraded'
    ? sample.attribution
    : null

  return {
    ...sample,
    sampleSequence,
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

function latestSamples(samples: readonly MonitorSample[], sequenceByGroup: ReadonlyMap<string, number>): readonly EvidenceRecord[] {
  return [...samples]
    .sort((left, right) => (
      right.startedTime.localeCompare(left.startedTime)
      || right.sequence - left.sequence
    ))
    .slice(0, SAMPLE_PREVIEW_LIMIT)
    .map((sample) => toEvidenceRecord(sample, sampleSequenceOf(sample, sequenceByGroup)))
}

export function MonitorSampleTable(props: MonitorSampleTableProps) {
  const { detail, labels, refreshing, protocolTitle } = props
  const rows = latestSamples([
    ...detail.monitorSamples,
    ...detail.probeSamples,
  ], monitorSequenceByGroup(detail))
  const physicalRecordCount = detail.summary.total
    + detail.summary.gatewayProbeCount
    + detail.summary.mimicaiProbeCount

  return (
    <EvidenceTable
      rows={rows}
      totalCount={physicalRecordCount}
      storageKey="monitor-samples-v8"
      loading={refreshing}
      probeMode={false}
      labels={labels}
      protocolTitle={protocolTitle}
      protocolIconKey={props.protocolIconKey}
      gatewayName={detail.experimentSpecification.gatewayEndpoint.gatewayName}
      mobileLabel={translate("监控样本与探测证据")}
      emptyTitle={translate("还没有监控样本")}
      emptyDescription={translate("监控启用后会按固定间隔写入正式样本；启动预检只确认链路，每次采样前另会并发保存一组参与损耗测算的批前双探测。")}
    />
  )
}
