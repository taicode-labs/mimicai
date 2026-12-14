import { useEffect, useMemo, useState } from 'react'
import { XIcon } from 'lucide-react'

import { useCore, useServiceState } from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  FilterBar,
  createSelectFilterField,
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { useServices } from '@root/services/core'

import { ReportDetailDialog } from './widgets/report-detail-dialog'
import { ReportTable } from './widgets/report-table'

import type { TestRunView } from '@root/services/mimicai'

type ReportStatus = 'Pending' | 'Running' | 'Success' | 'Failed' | 'Cancelled'

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function ReportsPage() {
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { reports } = useServiceState(mimicaiService)
  const [keyword, setKeyword] = useState('')
  const [status, setStatus] = useState<ReportStatus | undefined>()
  const [selectedRun, setSelectedRun] = useState<TestRunView | null>(null)
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  useEffect(() => {
    void mimicaiService.loadReports().catch(() => {})
    const timer = window.setInterval(() => {
      void mimicaiService.loadReports().catch(() => {})
    }, 8_000)
    return () => window.clearInterval(timer)
  }, [mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return reports.runs.filter((run) => {
      if (status !== undefined && run.status.toLocaleLowerCase() !== status.toLocaleLowerCase()) return false
      if (needle === '') return true
      return [run.taskName, run.id, run.trigger, run.status]
        .some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [keyword, reports.runs, status])

  const filtering = keyword.trim() !== '' || status !== undefined

  async function cancelRun(run: TestRunView) {
    setCancellingId(run.id)
    try {
      const cancelled = await mimicaiService.cancelRun(run.id)
      toaster.success(cancelled ? '已取消测试运行' : '任务已结束，无需取消')
    } catch (cause) {
      toaster.error(errorMessage(cause))
    } finally {
      setCancellingId(null)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'status',
      label: '报告状态',
      value: status,
      options: [
        { value: 'Pending', label: '等待中' },
        { value: 'Running', label: '运行中' },
        { value: 'Success', label: '已完成' },
        { value: 'Failed', label: '失败' },
        { value: 'Cancelled', label: '已取消' },
      ],
      onChange: (value) => setStatus(value as ReportStatus | undefined),
      allLabel: '全部状态',
      defaultActive: true,
      editorWidth: 220,
    }),
    createTextFilterField({
      key: 'keyword',
      label: '关键词',
      value: keyword,
      onChange: setKeyword,
      inputPlaceholder: '搜索任务名称、报告编号或触发方式',
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title="测试报告"
      description="查看网关压测结果、TTFT / TPS 分布和 nop 基线扣除后的网关增量。"
      filters={(
        <FilterBar
          fields={fields}
          actions={filtering ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                setStatus(undefined)
                setKeyword('')
              }}
            >
              <XIcon />
              清除筛选
            </Button>
          ) : undefined}
        />
      )}
      toolbar={(
        <RefreshButton
          label="刷新"
          loading={reports.loading}
          onClick={() => { void mimicaiService.loadReports().catch(() => {}) }}
        />
      )}
    >
      {reports.error === null ? null : (
        <ErrorDetails
          error={reports.error}
          title="测试报告加载失败"
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadReports().catch(() => {}) }}>
              重试
            </Button>
          )}
        />
      )}

      <ReportTable
        runs={filtered}
        totalCount={reports.runs.length}
        loading={reports.loading}
        cancellingId={cancellingId}
        onView={setSelectedRun}
        onCancel={(run) => { void cancelRun(run) }}
      />

      <ReportDetailDialog
        open={selectedRun !== null}
        run={selectedRun}
        cancelling={selectedRun !== null && cancellingId === selectedRun.id}
        onOpenChange={(open) => { if (!open) setSelectedRun(null) }}
        onCancel={(run) => { void cancelRun(run) }}
      />
    </ManageContent>
  )
}
