import { useCallback } from 'react'

import { EvidenceQueryTable, type EvidenceQueryBody } from '@root/base/evidence-query-table'
import type { EvidenceRecord } from '@root/base/evidence-table'
import type { MeasurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'
import type {
  MonitorDetail,
  MonitorSampleSummary,
  QueryMonitorSamplesInput,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

type MonitorSamplePhase = 'monitor' | 'probe'
type MonitorSampleSortKey = NonNullable<QueryMonitorSamplesInput['sort']>[number]['key']

const PHASE_OPTIONS = [
  { value: 'monitor', get label() { return translate("正式采样") } },
  { value: 'probe', get label() { return translate("空任务探测") } },
] as const satisfies ReadonlyArray<{
  readonly value: MonitorSamplePhase
  readonly label: string
}>

interface MonitorSampleTableProps {
  readonly detail: MonitorDetail
  readonly labels: MeasurementLabels
  readonly refreshVersion: number
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
}

export function MonitorSampleTable(props: MonitorSampleTableProps) {
  const { detail, refreshVersion } = props
  const monitorId = detail.id
  const windowDays = detail.analysisWindowDays
  const mimicaiService = useServices().mimicai
  const query = useCallback((body: EvidenceQueryBody) => {
    const phases = body.filter.phases?.filter((phase): phase is MonitorSamplePhase => (
      phase === 'monitor' || phase === 'probe'
    ))
    const filter: QueryMonitorSamplesInput['filter'] = {
      ...(body.filter.keyword === undefined ? {} : { keyword: body.filter.keyword }),
      ...(phases === undefined || phases.length === 0 ? {} : { phases }),
      ...(body.filter.probeEndpoint === undefined
        ? {}
        : { probeEndpoint: body.filter.probeEndpoint }),
      ...(body.filter.probePurpose === undefined
        ? {}
        : { probePurpose: body.filter.probePurpose }),
      ...(body.filter.result === undefined ? {} : { result: body.filter.result }),
      ...(body.filter.attribution === undefined
        ? {}
        : { attribution: body.filter.attribution }),
    }
    const sort = body.sort?.map((item) => ({
      key: item.key as MonitorSampleSortKey,
      order: item.order,
    }))
    return mimicaiService.queryMonitorSamples(monitorId, windowDays, {
      filter,
      paging: body.paging,
      ...(sort === undefined ? {} : { sort }),
    })
  }, [mimicaiService, monitorId, windowDays])
  const loadDetail = useCallback(
    (row: EvidenceRecord) => mimicaiService.getMonitorSample(row.id),
    [mimicaiService],
  )

  return (
    <EvidenceQueryTable<MonitorSampleSummary>
      title={translate("监控样本")}
      description={translate("统计窗口内的正式采样、启动预检与批前双探测。点击任意一行查看完整证据。")}
      storageKey="monitor-samples-v9"
      mobileLabel={translate("监控样本与探测证据")}
      emptyTitle={translate("还没有监控样本")}
      emptyDescription={translate("监控启用后会按固定间隔写入正式样本；启动预检只确认链路，每次采样前另会并发保存一组参与损耗测算的批前双探测。")}
      keywordPlaceholder={translate("搜索 #序号、用途、阶段、链路、错误码或模型")}
      labels={props.labels}
      protocolTitle={props.protocolTitle}
      protocolIconKey={props.protocolIconKey}
      gatewayName={detail.experimentSpecification.gatewayEndpoint.gatewayName}
      refreshVersion={refreshVersion}
      showConcurrency={false}
      phaseOptions={PHASE_OPTIONS}
      query={query}
      loadDetail={loadDetail}
    />
  )
}
