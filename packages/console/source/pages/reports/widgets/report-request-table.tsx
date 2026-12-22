import { useCallback } from 'react'

import { EvidenceQueryTable, type EvidenceQueryBody } from '@root/base/evidence-query-table'
import type { EvidenceRecord } from '@root/base/evidence-table'
import type { MeasurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'
import type {
  QueryExecutionRequestsInput,
  ExecutionRequestSummary,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

type RequestPhase = 'formal' | 'probe'
type RequestSortKey = NonNullable<QueryExecutionRequestsInput['sort']>[number]['key']

const PHASE_OPTIONS = [
  { value: 'formal', get label() { return translate("正式请求") } },
  { value: 'probe', get label() { return translate("空任务探测") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestPhase
  readonly label: string
}>

interface ReportRequestTableProps {
  readonly executionId: string
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly gatewayName: string
  readonly refreshVersion: number
  readonly showConcurrency: boolean
  readonly concurrencyOptions: readonly number[]
}

export function ReportRequestTable(props: ReportRequestTableProps) {
  const { executionId } = props
  const mimicaiService = useServices().mimicai
  const query = useCallback((body: EvidenceQueryBody) => {
    const phases = body.filter.phases?.filter((phase): phase is RequestPhase => (
      phase === 'formal' || phase === 'probe'
    ))
    const filter: QueryExecutionRequestsInput['filter'] = {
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
      ...(body.filter.concurrency === undefined
        ? {}
        : { concurrency: body.filter.concurrency }),
    }
    const sort = body.sort?.map((item) => ({
      key: item.key as RequestSortKey,
      order: item.order,
    }))
    return mimicaiService.queryExecutionRequests(executionId, {
      filter,
      paging: body.paging,
      ...(sort === undefined ? {} : { sort }),
    })
  }, [mimicaiService, executionId])
  const loadDetail = useCallback(
    (row: EvidenceRecord) => mimicaiService.getExecutionRequest(row.id),
    [mimicaiService],
  )

  return (
    <EvidenceQueryTable<ExecutionRequestSummary>
      title={translate("请求证据")}
      description={translate("本次运行的全部正式请求、批前探测与启动预检。点击任意一行查看完整证据。")}
      storageKey="report-requests-v13"
      mobileLabel={translate("测试请求与探测证据")}
      emptyTitle={translate("还没有请求证据")}
      emptyDescription={translate("任务开始后会记录启动预检；每批正式请求发送前会先并发保存经目标网关空任务探测与 MimicAI 自测探测。")}
      keywordPlaceholder={translate("搜索 #序号、用途、阶段、链路、错误码或模型")}
      labels={props.labels}
      protocolTitle={props.protocolTitle}
      protocolIconKey={props.protocolIconKey}
      gatewayName={props.gatewayName}
      refreshVersion={props.refreshVersion}
      showConcurrency={props.showConcurrency}
      concurrencyOptions={props.concurrencyOptions}
      phaseOptions={PHASE_OPTIONS}
      query={query}
      loadDetail={loadDetail}
    />
  )
}
