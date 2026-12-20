import { useEffect, useMemo, useState } from 'react'
import { XIcon } from 'lucide-react'

import {
  useCore,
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
import { translate, useLocaleNavigate } from '@root/locale'

export function ReportsPage(props: WebRouteComponentProps<'reports', ReportsListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const navigate = useLocaleNavigate()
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
      const protocolTitle = tasks.protocols.find((protocol) => protocol.id === run.requestProtocol)?.title ?? ''
      return [
        run.taskName,
        run.id,
        run.trigger,
        run.status,
        run.gatewayName,
        run.requestProtocol,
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
      toaster.success(cancelled ? translate("已取消测试运行") : translate("任务已结束，无需取消"))
    } catch (cause) {
      toaster.error(getErrorMessage(cause))
    } finally {
      setCancellingId(null)
    }
  }

  const fields = [
    createSelectFilterField({
      key: 'gateway',
      label: translate("目标网关"),
      value: gatewayId,
      options: gateways.gateways.map((gateway) => ({
        value: gateway.id,
        label: gateway.name,
      })),
      onChange: (value) => {
        updateSearch({ gateway: value as string | undefined }, { replace: true })
      },
      allLabel: translate("全部网关"),
      defaultActive: true,
      editorWidth: 240,
    }),
    createSelectFilterField({
      key: 'status',
      label: translate("报告状态"),
      value: status,
      options: [
        { value: 'Pending', label: translate("等待中") },
        { value: 'Running', label: translate("运行中") },
        { value: 'Success', label: translate("已完成") },
        { value: 'Failed', label: translate("失败") },
        { value: 'Cancelled', label: translate("已取消") },
      ],
      onChange: (value) => {
        updateSearch({ status: value as ReportsListSearch['status'] }, { replace: true })
      },
      allLabel: translate("全部状态"),
      defaultActive: true,
      editorWidth: 220,
    }),
    createTextFilterField({
      key: 'keyword',
      label: translate("关键词"),
      value: keyword,
      onChange: (value) => {
        updateSearch({ keyword: value }, { replace: true })
      },
      inputPlaceholder: translate("搜索任务、网关、报告编号或触发模式"),
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  return (
    <ManageContent
      title={translate("测试报告")}
      description={translate("按运行查看网关造成的延迟损失与速度损失，再下钻到请求证据。")}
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
              {' '}{translate("清除筛选")}{' '}</Button>
          ) : undefined}
        />
      )}
      toolbar={(
        <RefreshButton
          label={translate("刷新")}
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
          title={translate("测试报告加载失败")}
          action={(
            <Button variant="outline" size="sm" onClick={() => { void mimicaiService.loadReports().catch(() => {}) }}>
              {' '}{translate("重试")}{' '}</Button>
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
