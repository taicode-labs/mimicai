import { useEffect, useMemo, useState } from 'react'
import { XIcon } from 'lucide-react'

import {
  useCore,
  useNavigate,
  useServiceState,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  FilterBar,
  createSelectFilterField,
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { getErrorMessage } from '@taicode/common-base/error'
import { Button } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import type { ReportsListSearch } from '@root/base/route-search'
import { isRunActive } from '@root/format'
import { useServices } from '@root/services/core'

import { ReportTable } from './widgets/report-table'

import type { TestRunView } from '@root/services/mimicai'

export function ReportsPage(props: WebRouteComponentProps<'reports', ReportsListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { gateways, reports, tasks } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const gatewayId = search.gateway
  const status = search.status
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  useEffect(() => {
    void Promise.all([
      mimicaiService.loadReports(),
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
    ]).catch(() => {})
  }, [mimicaiService])

  const hasActiveRun = reports.runs.some((run) => isRunActive(run.status))

  useEffect(() => {
    if (!hasActiveRun) return
    const timer = window.setInterval(() => {
      void mimicaiService.loadReports({ silent: true }).catch(() => {})
    }, 8_000)
    return () => window.clearInterval(timer)
  }, [hasActiveRun, mimicaiService])

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return reports.runs.filter((run) => {
      if (gatewayId !== undefined && run.gatewayId !== gatewayId) return false
      if (status !== undefined && run.status.toLocaleLowerCase() !== status.toLocaleLowerCase()) return false
      if (needle === '') return true
      const protocolTitle = tasks.protocols.find((protocol) => protocol.id === run.config.protocol)?.title ?? ''
      return [
        run.taskName,
        run.id,
        run.trigger,
        run.status,
        run.gatewayName,
        run.config.protocol,
        protocolTitle,
      ]
        .some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [gatewayId, keyword, reports.runs, status, tasks.protocols])

  const filtering = keyword.trim() !== '' || gatewayId !== undefined || status !== undefined
  const clearFilters = () => {
    updateSearch({
      gateway: undefined,
      status: undefined,
      keyword: '',
    }, { replace: true })
  }

  async function cancelRun(run: TestRunView) {
    setCancellingId(run.id)
    try {
      const cancelled = await mimicaiService.cancelRun(run.id)
      toaster.success(cancelled ? '已取消测试运行' : '任务已结束，无需取消')
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setCancellingId(null)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'gateway',
      label: '目标网关',
      value: gatewayId,
      options: gateways.gateways.map((gateway) => ({
        value: gateway.id,
        label: gateway.name,
      })),
      onChange: (value) => {
        updateSearch({ gateway: value as string | undefined }, { replace: true })
      },
      allLabel: '全部网关',
      defaultActive: true,
      editorWidth: 240,
    }),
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
      onChange: (value) => {
        updateSearch({ status: value as ReportsListSearch['status'] }, { replace: true })
      },
      allLabel: '全部状态',
      defaultActive: true,
      editorWidth: 220,
    }),
    createTextFilterField({
      key: 'keyword',
      label: '关键词',
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: '搜索任务、网关、报告编号或触发方式',
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title="测试报告"
      description="对比模拟基准与实测结果，查看网关额外延迟、生成速度、吞吐速度与失败率。"
      filters={(
        <FilterBar
          fields={fields}
          actions={filtering ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={clearFilters}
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
          onClick={() => {
            void Promise.all([
              mimicaiService.loadReports(),
              mimicaiService.loadGateways(),
              mimicaiService.loadTasks(),
            ]).catch(() => {})
          }}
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
        protocols={tasks.protocols}
        totalCount={reports.runs.length}
        loading={reports.loading}
        filtering={filtering}
        onClearFilters={clearFilters}
        cancellingId={cancellingId}
        onView={(run) => {
          navigate({
            to: '/reports/:runId',
            params: { runId: run.id },
          })
        }}
        onCancel={(run) => { void cancelRun(run) }}
      />
    </ManageContent>
  )
}
