import { Tabs, TabsContent, TabsList, TabsTrigger } from '@taicode/common-web/ui'

import { EvidenceTable } from '@root/base/evidence-table'
import type { MeasurementLabels } from '@root/measurement'

import type { RunSample } from '@root/services/mimicai'

interface ReportRequestTableProps {
  readonly requests: readonly RunSample[]
  readonly loading: boolean
  readonly labels: MeasurementLabels
  readonly formalCount: number
  readonly warmupCount: number
  readonly baselineCount: number
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
}

export function ReportRequestTable(props: ReportRequestTableProps) {
  const { requests, loading, labels, protocolTitle } = props
  const requestRows = requests.filter((request) => request.phase !== 'baseline')
  const baselineRows = requests.filter((request) => request.phase === 'baseline')
  const requestCount = props.formalCount + props.warmupCount

  return (
    <Tabs defaultValue="requests" className="gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-ui-sm font-semibold text-foreground">请求证据</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            点击任意一行查看单条请求的完整归因、原始观测与附加详情。
          </p>
        </div>
        <TabsList>
          <TabsTrigger value="requests">
            执行请求
            <span className="font-mono text-ui-xs text-muted-foreground">
              {requestCount}
            </span>
          </TabsTrigger>
          <TabsTrigger value="baseline">
            基础探测
            <span className="font-mono text-ui-xs text-muted-foreground">
              {props.baselineCount}
            </span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="requests">
        <EvidenceTable
          rows={requestRows}
          totalCount={requestCount}
          storageKey="report-requests-execution-v6"
          loading={loading}
          baselineMode={false}
          labels={labels}
          protocolTitle={protocolTitle}
          protocolIconKey={props.protocolIconKey}
          mobileLabel="测试请求证据"
          emptyTitle="还没有测试请求"
          emptyDescription="任务开始后会先执行基础探测，随后逐条写入预热与正式请求。"
        />
      </TabsContent>

      <TabsContent value="baseline">
        <EvidenceTable
          rows={baselineRows}
          totalCount={props.baselineCount}
          storageKey="report-requests-baseline-v5"
          loading={loading}
          baselineMode
          labels={labels}
          protocolTitle={protocolTitle}
          protocolIconKey={props.protocolIconKey}
          mobileLabel="基础探测证据"
          emptyTitle="还没有基础探测记录"
          emptyDescription="任务开始前会执行同协议基础探测，用于扣除目标网关之外的网络耗时。"
        />
      </TabsContent>
    </Tabs>
  )
}
