import { Tabs, TabsContent, TabsList, TabsTrigger } from '@taicode/common-web/ui'

import {
  EvidenceTable,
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

function toEvidenceRecord(sample: MonitorSample): EvidenceRecord {
  return {
    ...sample,
    concurrency: null,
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
  const monitorRows = latestSamples(detail.monitorSamples)
  const baselineRows = latestSamples(detail.baselineSamples)

  return (
    <Tabs defaultValue="monitor" className="gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-ui-sm font-semibold text-foreground">样本明细</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            预览最近 20 条样本；点击任意一行查看完整归因与原始证据。
          </p>
        </div>
        <TabsList>
          <TabsTrigger value="monitor">
            监控样本
            <span className="font-mono text-ui-xs text-muted-foreground">
              {detail.summary.total}
            </span>
          </TabsTrigger>
          <TabsTrigger value="baseline">
            基础探测
            <span className="font-mono text-ui-xs text-muted-foreground">
              {detail.summary.baselineCount}
            </span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="monitor">
        <EvidenceTable
          rows={monitorRows}
          totalCount={detail.summary.total}
          storageKey="monitor-samples-monitor-v5"
          loading={refreshing}
          baselineMode={false}
          labels={labels}
          protocolTitle={protocolTitle}
          protocolIconKey={props.protocolIconKey}
          mobileLabel="监控样本"
          emptyTitle="还没有监控样本"
          emptyDescription="监控启用后会按固定间隔写入监控样本，并展示网关额外延迟与两类速度损失。"
        />
      </TabsContent>

      <TabsContent value="baseline">
        <EvidenceTable
          rows={baselineRows}
          totalCount={detail.summary.baselineCount}
          storageKey="monitor-samples-baseline-v4"
          loading={refreshing}
          baselineMode
          labels={labels}
          protocolTitle={protocolTitle}
          protocolIconKey={props.protocolIconKey}
          mobileLabel="基础探测样本"
          emptyTitle="还没有基础探测样本"
          emptyDescription="启用监控后，首次采样会先补足启动基线，之后每个采样批次前穿插执行同协议探测。"
        />
      </TabsContent>
    </Tabs>
  )
}
