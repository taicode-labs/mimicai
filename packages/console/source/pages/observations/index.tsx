import { useEffect, useMemo, useState } from 'react'
import { ActivityIcon, CheckCircle2Icon, TimerIcon, XIcon, ZapIcon } from 'lucide-react'

import { useCore, useServiceState } from '@taicode/common-web/core'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import {
  FilterBar,
  createSelectFilterField,
  createTextFilterField,
} from '@taicode/common-web/components/filter-bar'
import { RefreshButton } from '@taicode/common-web/components/list-actions'
import { Stat, StatGroup } from '@taicode/common-web/components'
import { ConfirmDialog } from '@taicode/common-web/features/confirm-dialog'
import { Button, Tabs, TabsList, TabsTrigger } from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { formatMs, formatPercent, formatSpeed } from '@root/format'
import { useServices } from '@root/services/core'

import { ObservationTable } from './widgets/observation-table'

const HOUR_OPTIONS = [1, 6, 24, 72] as const
const STATUS_OPTIONS = [
  { value: 'success', label: '成功' },
  { value: 'miss', label: '未命中' },
  { value: 'error', label: '错误' },
] as const

type ObservationStatus = typeof STATUS_OPTIONS[number]['value']

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function ObservationsPage() {
  const { toaster } = useCore()
  const mimicaiService = useServices().mimicai
  const { observations } = useServiceState(mimicaiService)
  const [hours, setHours] = useState(24)
  const [status, setStatus] = useState<ObservationStatus | undefined>()
  const [keyword, setKeyword] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    void mimicaiService.loadObservations(hours).catch(() => {})
    const timer = window.setInterval(() => {
      void mimicaiService.loadObservations(hours).catch(() => {})
    }, 10_000)
    return () => window.clearInterval(timer)
  }, [hours, mimicaiService])

  const filteredRows = useMemo(() => {
    const needle = keyword.trim().toLocaleLowerCase()
    return observations.rows.filter((row) => {
      if (status !== undefined && row.status.toLocaleLowerCase() !== status) return false
      if (needle === '') return true
      return [
        row.requestId,
        row.model ?? '',
        row.protocol ?? '',
        row.path,
        row.cassetteName ?? '',
        row.matchMode ?? '',
        row.clientIp ?? '',
        row.userAgent ?? '',
        row.errorCode ?? '',
      ].some((value) => value.toLocaleLowerCase().includes(needle))
    })
  }, [keyword, observations.rows, status])

  const filtering = status !== undefined || keyword.trim() !== ''

  const fields = [
    createSelectFilterField({
      key: 'status',
      label: '请求状态',
      value: status,
      options: STATUS_OPTIONS,
      onChange: (value) => setStatus(value as ObservationStatus | undefined),
      allLabel: '全部状态',
      defaultActive: true,
      editorWidth: 220,
    }),
    createTextFilterField({
      key: 'keyword',
      label: '关键词',
      value: keyword,
      onChange: setKeyword,
      inputPlaceholder: '搜索请求、模型、路径或数据',
      defaultActive: true,
      editorWidth: 320,
      debounceMs: 400,
    }),
  ]

  async function clearAll() {
    setClearing(true)
    try {
      const deleted = await mimicaiService.clearReplayRequests()
      toaster.success(`已清空 ${deleted} 条请求记录`)
      setConfirmClear(false)
    } catch (cause) {
      toaster.error(errorMessage(cause))
    } finally {
      setClearing(false)
    }
  }

  const refresh = () => {
    void mimicaiService.loadObservations(hours).catch(() => {})
  }

  return (
    <Tabs value={String(hours)} onValueChange={(value) => setHours(Number(value))} className="contents">
      <ManageContent
        title="请求观测"
        description="查看网关到 MimicAI 的最近回放请求，以及延迟、速度和匹配结果。"
        navigation={(
          <TabsList aria-label="统计区间">
            {HOUR_OPTIONS.map((value) => (
              <TabsTrigger key={value} value={String(value)}>{value}h</TabsTrigger>
            ))}
          </TabsList>
        )}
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
          <div className="flex shrink-0 items-center gap-2">
            <RefreshButton label="刷新" loading={observations.loading} onClick={refresh} />
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={observations.summary?.total === 0}
              onClick={() => setConfirmClear(true)}
            >
              <XIcon className="size-4" />
              <span>清空</span>
            </Button>
          </div>
        )}
      >
        <StatGroup columns={4}>
          <Stat
            label="请求总数"
            value={observations.summary?.total ?? '-'}
            hint={`最近 ${hours} 小时`}
            icon={ActivityIcon}
          />
          <Stat
            label="匹配成功率"
            value={formatPercent(observations.summary?.matchRate ?? null)}
            hint={observations.summary === null
              ? undefined
              : `成功 ${observations.summary.success} / 未命中 ${observations.summary.miss} / 错误 ${observations.summary.error}`}
            tone={observations.summary?.error ? 'warning' : 'default'}
            icon={CheckCircle2Icon}
          />
          <Stat
            label="延迟 P50"
          value={formatMs(observations.summary?.latencyP50Ms ?? null)}
          hint={`P95 ${formatMs(observations.summary?.latencyP95Ms ?? null)}`}
            icon={TimerIcon}
          />
          <Stat
          label="平均生成速度"
          value={formatSpeed(observations.summary?.generationSpeedAvg ?? null)}
          hint={`吞吐速度 ${formatSpeed(observations.summary?.throughputSpeedAvg ?? null)}`}
            icon={ZapIcon}
          />
        </StatGroup>

        {observations.error === null ? null : (
          <ErrorDetails
            error={observations.error}
            title="请求观测加载失败"
            action={(
              <Button variant="outline" size="sm" onClick={refresh}>
                重试
              </Button>
            )}
          />
        )}

        <ObservationTable
          rows={filteredRows}
          totalCount={observations.rows.length}
          loading={observations.loading}
        />

        <ConfirmDialog
          open={confirmClear}
          onOpenChange={setConfirmClear}
          title="清空请求记录"
          description="只删除请求观测数据，不会影响已安装的测试数据集。"
          confirmText="确认清空"
          variant="destructive"
          loading={clearing}
          loadingText="正在清空…"
          impact={(
            <span className="flex items-center gap-2">
              <ActivityIcon className="size-4" />
              将删除当前库中的全部回放请求记录。
            </span>
          )}
          onConfirm={clearAll}
        />
      </ManageContent>
    </Tabs>
  )
}
