import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { RotateCwIcon, XIcon } from 'lucide-react'

import {
  FilterBar,
  Pagination,
  createSelectFilterField,
  createTextFilterField,
} from '@taicode/common-web/components'
import {
  Alert,
  AlertDescription,
  Button,
} from '@taicode/common-web/ui'
import { getErrorMessage } from '@taicode/common-base/error'

import {
  EvidenceTable,
  type EvidenceRecord,
} from '@root/base/evidence-table'
import type { DataTableSort } from '@root/base/data-table'
import type { MeasurementLabels } from '@root/measurement'
import { useServices } from '@root/services/core'

import type {
  QueryRunRequestsInput,
  RunRequestSummary,
} from '@root/services/mimicai'

const PAGE_SIZE = 20
const DEFAULT_SORT: DataTableSort = { key: 'startedTime', order: 'asc' }
const SERVER_SORT_KEYS = new Set<string>([
  'startedTime',
  'sequence',
  'concurrency',
  'latencyMilliseconds',
  'mimicaiServiceLatencyMilliseconds',
  'gatewayEmptyLatencyMilliseconds',
  'gatewayPayloadLatencyMilliseconds',
  'gatewayLatencyMilliseconds',
  'speedLoss',
  'generationSpeedLoss',
  'throughputSpeedLoss',
])

type RequestPhaseFilter = NonNullable<QueryRunRequestsInput['filter']['phases']>[number]
type RequestProbeEndpointFilter = NonNullable<QueryRunRequestsInput['filter']['probeEndpoint']>
type RequestResultFilter = NonNullable<QueryRunRequestsInput['filter']['result']>
type RequestAttributionFilter = NonNullable<QueryRunRequestsInput['filter']['attribution']>

const PHASE_OPTIONS = [
  { value: 'formal', label: '正式请求' },
  { value: 'warmup', label: '预热请求' },
  { value: 'probe', label: '空任务探测' },
] as const satisfies ReadonlyArray<{
  readonly value: RequestPhaseFilter
  readonly label: string
}>

const PROBE_ENDPOINT_OPTIONS = [
  { value: 'gateway', label: '经目标网关' },
  { value: 'mimicai', label: '直连 MimicAI' },
] as const satisfies ReadonlyArray<{
  readonly value: RequestProbeEndpointFilter
  readonly label: string
}>

const RESULT_OPTIONS = [
  { value: 'succeeded', label: '成功' },
  { value: 'failed', label: '失败' },
] as const satisfies ReadonlyArray<{
  readonly value: RequestResultFilter
  readonly label: string
}>

const ATTRIBUTION_OPTIONS = [
  { value: 'valid', label: '有效' },
  { value: 'degraded', label: '归因降级' },
  { value: 'invalid', label: '归因无效' },
  { value: 'unavailable', label: '无归因' },
] as const satisfies ReadonlyArray<{
  readonly value: RequestAttributionFilter
  readonly label: string
}>

interface ReportRequestTableProps {
  readonly runId: string
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly refreshVersion: number
  readonly showConcurrency: boolean
  readonly concurrencyOptions: readonly number[]
}

function querySortOf(sort: DataTableSort | null): QueryRunRequestsInput['sort'] {
  if (sort === null || !SERVER_SORT_KEYS.has(sort.key)) return undefined
  return [{
    key: sort.key as NonNullable<QueryRunRequestsInput['sort']>[number]['key'],
    order: sort.order === 'asc' ? 'ASC' : 'DESC',
  }]
}

export function ReportRequestTable(props: ReportRequestTableProps) {
  const mimicaiService = useServices().mimicai
  const [rows, setRows] = useState<readonly RunRequestSummary[]>([])
  const [total, setTotal] = useState(0)
  const [pageIndex, setPageIndex] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [phaseFilter, setPhaseFilter] = useState<RequestPhaseFilter>()
  const [probeEndpointFilter, setProbeEndpointFilter] = useState<RequestProbeEndpointFilter>()
  const [resultFilter, setResultFilter] = useState<RequestResultFilter>()
  const [attributionFilter, setAttributionFilter] = useState<RequestAttributionFilter>()
  const [concurrencyFilter, setConcurrencyFilter] = useState<number>()
  const [sort, setSort] = useState<DataTableSort | null>(DEFAULT_SORT)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [retryVersion, setRetryVersion] = useState(0)
  const queryId = useRef(0)
  const filtering = keyword.trim() !== ''
    || phaseFilter !== undefined
    || probeEndpointFilter !== undefined
    || resultFilter !== undefined
    || attributionFilter !== undefined
    || concurrencyFilter !== undefined

  useEffect(() => {
    const current = ++queryId.current
    setLoading(true)
    setError(null)

    const filter: NonNullable<QueryRunRequestsInput['filter']> = {
      ...(phaseFilter === undefined ? {} : { phases: [phaseFilter] }),
    }
    if (keyword.trim() !== '') filter.keyword = keyword.trim()
    if (probeEndpointFilter !== undefined) filter.probeEndpoint = probeEndpointFilter
    if (resultFilter !== undefined) filter.result = resultFilter
    if (attributionFilter !== undefined) filter.attribution = attributionFilter
    if (concurrencyFilter !== undefined) filter.concurrency = concurrencyFilter

    void mimicaiService.queryRunRequests(props.runId, {
      filter,
      paging: { index: pageIndex, size: PAGE_SIZE },
      ...(sort === null ? {} : { sort: querySortOf(sort) }),
    }).then((response) => {
      if (current !== queryId.current) return
      const lastPage = Math.max(1, Math.ceil(response.total / PAGE_SIZE))
      if (pageIndex > lastPage) {
        setPageIndex(lastPage)
        return
      }
      setRows(response.list)
      setTotal(response.total)
      setLoading(false)
    }).catch((cause: unknown) => {
      if (current !== queryId.current) return
      setRows([])
      setTotal(0)
      setLoading(false)
      setError(cause)
    })

    return () => {
      queryId.current += 1
    }
  }, [
    attributionFilter,
    concurrencyFilter,
    keyword,
    mimicaiService,
    pageIndex,
    phaseFilter,
    probeEndpointFilter,
    props.refreshVersion,
    props.runId,
    resultFilter,
    retryVersion,
    sort,
  ])

  const loadDetail = useCallback(
    (row: EvidenceRecord) => mimicaiService.getRunRequest(row.id),
    [mimicaiService],
  )

  const clearFilters = () => {
    setKeyword('')
    setPhaseFilter(undefined)
    setProbeEndpointFilter(undefined)
    setResultFilter(undefined)
    setAttributionFilter(undefined)
    setConcurrencyFilter(undefined)
    setPageIndex(1)
  }

  const fields = [
    createTextFilterField({
      key: 'keyword',
      label: '关键词',
      value: keyword,
      onChange: (value) => {
        setKeyword(value)
        setPageIndex(1)
      },
      inputPlaceholder: '搜索 #序号、错误码、模型或路径',
      defaultActive: true,
      editorWidth: 340,
      debounceMs: 400,
    }),
    createSelectFilterField<RequestPhaseFilter>({
      key: 'phase',
      label: '请求类型',
      value: phaseFilter,
      options: PHASE_OPTIONS,
      onChange: (value) => {
        setPhaseFilter(value)
        setPageIndex(1)
      },
      allLabel: '全部请求',
      editorWidth: 180,
    }),
    createSelectFilterField<RequestProbeEndpointFilter>({
      key: 'probeEndpoint',
      label: '探测链路',
      value: probeEndpointFilter,
      options: PROBE_ENDPOINT_OPTIONS,
      onChange: (value) => {
        setProbeEndpointFilter(value)
        setPageIndex(1)
      },
      allLabel: '全部探测链路',
      editorWidth: 190,
    }),
    createSelectFilterField<RequestResultFilter>({
      key: 'result',
      label: '结果',
      value: resultFilter,
      options: RESULT_OPTIONS,
      onChange: (value) => {
        setResultFilter(value)
        setPageIndex(1)
      },
      allLabel: '全部结果',
      editorWidth: 180,
    }),
    createSelectFilterField<RequestAttributionFilter>({
      key: 'attribution',
      label: '归因状态',
      value: attributionFilter,
      options: ATTRIBUTION_OPTIONS,
      onChange: (value) => {
        setAttributionFilter(value)
        setPageIndex(1)
      },
      allLabel: '全部归因状态',
      editorWidth: 200,
    }),
    ...(props.concurrencyOptions.length > 1 ? [
      createSelectFilterField<string>({
        key: 'concurrency',
        label: '并发',
        value: concurrencyFilter === undefined ? undefined : String(concurrencyFilter),
        options: props.concurrencyOptions.map((value) => ({
          value: String(value),
          label: `${value} 并发`,
        })),
        onChange: (value) => {
          setConcurrencyFilter(value === undefined ? undefined : Number(value))
          setPageIndex(1)
        },
        allLabel: '全部并发',
        editorWidth: 180,
      }),
    ] : []),
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h3 className="text-ui-sm font-semibold text-foreground">请求证据</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            正式请求、预热请求与两类空任务探测统一展示；点击任意一行查看同组对照详情。
          </p>
        </div>
        <div className="flex min-w-0 justify-end xl:flex-1">
          <FilterBar
            className="w-full xl:w-auto"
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
        </div>
      </div>

      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>请求证据加载失败：{getErrorMessage(error)}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => { setRetryVersion((current) => current + 1) }}
            >
              <RotateCwIcon />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {error === null ? (
        <EvidenceTable
          rows={rows}
          totalCount={total}
          storageKey="report-requests-v8"
          loading={loading}
          probeMode={false}
          labels={props.labels}
          protocolTitle={props.protocolTitle}
          protocolIconKey={props.protocolIconKey}
          mobileLabel="测试请求与对照证据"
          emptyTitle="还没有请求证据"
          emptyDescription="任务开始后会写入预热请求，并为每条正式请求并发保存经网关与直连 MimicAI 的空任务探测。"
          showConcurrency={props.showConcurrency}
          filtering={filtering}
          onClearFilters={clearFilters}
          sort={sort}
          onSortChange={(next) => {
            setSort(next)
            setPageIndex(1)
          }}
          footer={(
            <Pagination
              currentPage={pageIndex}
              pageSize={PAGE_SIZE}
              total={total}
              onPageChange={setPageIndex}
            />
          )}
          loadDetail={loadDetail}
        />
      ) : null}
    </div>
  )
}
