import { useEffect, useRef, useState } from 'react'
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

import type { DataTableSort } from '@root/base/data-table'
import { ManageContent } from '@root/base/layout/manage/layout'
import type { ReportsListSearch } from '@root/base/route-search'
import { isExecutionActive } from '@root/format'
import { useServices } from '@root/services/core'

import { ReportTable } from './widgets/report-table'

import type {
  QueryReportsInput,
  TestExecutionView,
} from '@root/services/mimicai'
import { translate, useLocaleNavigate } from '@root/locale'

const PAGE_SIZE = 20
const DEFAULT_SORT: DataTableSort = { key: 'startedTime', order: 'desc' }
type ReportSortKey = NonNullable<QueryReportsInput['sort']>[number]['key']

export function ReportsPage(props: WebRouteComponentProps<'reports', ReportsListSearch>) {
  const { search, updateSearch } = props
  const { toaster } = useCore()
  const navigate = useLocaleNavigate()
  const mimicaiService = useServices().mimicai
  const { gateways, tasks } = useServiceState(mimicaiService)
  const keyword = search.keyword
  const gatewayId = search.gateway
  const status = search.status
  const [executions, setExecutions] = useState<readonly TestExecutionView[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [pageIndex, setPageIndex] = useState(1)
  const [sort, setSort] = useState<DataTableSort | null>(DEFAULT_SORT)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const queryId = useRef(0)

  useEffect(() => {
    void Promise.all([
      mimicaiService.loadGateways(),
      mimicaiService.loadTasks(),
    ]).catch(() => {})
  }, [mimicaiService])

  useEffect(() => {
    const current = ++queryId.current
    setLoading(true)
    setError(null)

    const filter: QueryReportsInput['filter'] = {
      ...(gatewayId === undefined ? {} : { gatewayId }),
      ...(status === undefined ? {} : { status }),
      ...(keyword.trim() === '' ? {} : { keyword: keyword.trim() }),
    }
    const sortParameters = sort === null
      ? undefined
      : [{
          key: sort.key as ReportSortKey,
          order: sort.order === 'asc' ? 'ASC' as const : 'DESC' as const,
        }]

    void mimicaiService.queryReports({
      filter,
      paging: { index: pageIndex, size: PAGE_SIZE },
      ...(sortParameters === undefined ? {} : { sort: sortParameters }),
    }).then((response) => {
      if (current !== queryId.current) return
      const lastPage = Math.max(1, Math.ceil(response.total / PAGE_SIZE))
      if (pageIndex > lastPage) {
        setPageIndex(lastPage)
        return
      }
      setExecutions(response.list)
      setTotal(response.total)
      setLoading(false)
    }).catch((cause: unknown) => {
      if (current !== queryId.current) return
      setExecutions([])
      setTotal(0)
      setLoading(false)
      setError(cause)
    })

    return () => {
      queryId.current += 1
    }
  }, [
    gatewayId,
    keyword,
    mimicaiService,
    pageIndex,
    refreshVersion,
    sort,
    status,
  ])

  const hasActiveExecution = executions.some((execution) => (
    isExecutionActive(execution.status)
  ))

  useEffect(() => {
    if (!hasActiveExecution) return
    const timer = window.setInterval(() => {
      setRefreshVersion((version) => version + 1)
    }, 8_000)
    return () => window.clearInterval(timer)
  }, [hasActiveExecution])

  const filtering = keyword.trim() !== '' || gatewayId !== undefined || status !== undefined
  const clearFilters = () => {
    updateSearch({
      gateway: undefined,
      status: undefined,
      keyword: '',
    }, { replace: true })
    setPageIndex(1)
  }

  async function cancelExecution(execution: TestExecutionView) {
    setCancellingId(execution.id)
    try {
      const cancelled = await mimicaiService.cancelExecution(execution.id)
      toaster.success(cancelled ? translate("已取消测试运行") : translate("任务已结束，无需取消"))
      setRefreshVersion((version) => version + 1)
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
        setPageIndex(1)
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
        setPageIndex(1)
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
        setPageIndex(1)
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
      description={translate("按运行查看网关造成的延迟损失、耗时损失与速度损失，再下钻到请求证据。")}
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
          loading={loading}
          onClick={() => {
            void Promise.all([
              mimicaiService.loadGateways(),
              mimicaiService.loadTasks(),
            ]).catch(() => {})
            setRefreshVersion((version) => version + 1)
          }}
        />
      )}
    >
      {error === null ? null : (
        <ErrorDetails
          error={error}
          title={translate("测试报告加载失败")}
          action={(
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setRefreshVersion((version) => version + 1) }}
            >
              {' '}{translate("重试")}{' '}</Button>
          )}
        />
      )}

      <ReportTable
        executions={executions}
        protocols={tasks.protocols}
        totalCount={total}
        pageIndex={pageIndex}
        pageSize={PAGE_SIZE}
        sort={sort}
        loading={loading}
        filtering={filtering}
        onClearFilters={clearFilters}
        onPageChange={setPageIndex}
        onSortChange={(next) => {
          setSort(next)
          setPageIndex(1)
        }}
        cancellingId={cancellingId}
        onView={(run) => {
          navigate({
            to: '/reports/:executionId',
            params: { executionId: run.id },
          })
        }}
        onCancel={(execution) => { void cancelExecution(execution) }}
      />
    </ManageContent>
  )
}
