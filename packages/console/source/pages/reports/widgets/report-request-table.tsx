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
import { translate } from '@root/locale'

const PAGE_SIZE = 20
const DEFAULT_SORT: DataTableSort = { key: 'startedTime', order: 'desc' }
const SERVER_SORT_KEYS = new Set<string>([
  'startedTime',
  'sequence',
  'concurrency',
  'latencyMilliseconds',
  'latencyOrProbeDurationMilliseconds',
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
type RequestProbePurposeFilter = NonNullable<QueryRunRequestsInput['filter']['probePurpose']>
type RequestResultFilter = NonNullable<QueryRunRequestsInput['filter']['result']>
type RequestAttributionFilter = NonNullable<QueryRunRequestsInput['filter']['attribution']>

const PHASE_OPTIONS = [
  { value: 'formal', get label() { return translate("正式请求") } },
  { value: 'probe', get label() { return translate("空任务探测") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestPhaseFilter
  readonly label: string
}>

const PROBE_ENDPOINT_OPTIONS = [
  { value: 'gateway', get label() { return translate("经目标网关空任务") } },
  { value: 'mimicai', get label() { return translate("MimicAI 自测探测") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestProbeEndpointFilter
  readonly label: string
}>

const PROBE_PURPOSE_OPTIONS = [
  { value: 'startup', get label() { return translate("启动预检") } },
  { value: 'measurement', get label() { return translate("批前探测") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestProbePurposeFilter
  readonly label: string
}>

const RESULT_OPTIONS = [
  { value: 'succeeded', get label() { return translate("成功") } },
  { value: 'failed', get label() { return translate("失败") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestResultFilter
  readonly label: string
}>

const ATTRIBUTION_OPTIONS = [
  { value: 'valid', get label() { return translate("损失可用") } },
  { value: 'degraded', get label() { return translate("测量降级") } },
  { value: 'invalid', get label() { return translate("测量异常") } },
  { value: 'unavailable', get label() { return translate("暂无可比损失") } },
] as const satisfies ReadonlyArray<{
  readonly value: RequestAttributionFilter
  readonly label: string
}>

interface ReportRequestTableProps {
  readonly runId: string
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly gatewayName: string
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
  const [probePurposeFilter, setProbePurposeFilter] = useState<RequestProbePurposeFilter>()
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
    || probePurposeFilter !== undefined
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
    if (probePurposeFilter !== undefined) filter.probePurpose = probePurposeFilter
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
    probePurposeFilter,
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
    setProbePurposeFilter(undefined)
    setResultFilter(undefined)
    setAttributionFilter(undefined)
    setConcurrencyFilter(undefined)
    setPageIndex(1)
  }

  const fields = [
    createTextFilterField({
      key: 'keyword',
      label: translate("关键词"),
      value: keyword,
      onChange: (value) => {
        setKeyword(value)
        setPageIndex(1)
      },
      inputPlaceholder: translate("搜索 #序号、用途、阶段、链路、错误码或模型"),
      defaultActive: true,
      editorWidth: 340,
      debounceMs: 400,
    }),
    createSelectFilterField<RequestPhaseFilter>({
      key: 'phase',
      label: translate("请求类型"),
      value: phaseFilter,
      options: PHASE_OPTIONS,
      onChange: (value) => {
        setPhaseFilter(value)
        setPageIndex(1)
      },
      allLabel: translate("全部请求"),
      editorWidth: 180,
    }),
    createSelectFilterField<RequestProbeEndpointFilter>({
      key: 'probeEndpoint',
      label: translate("探测链路"),
      value: probeEndpointFilter,
      options: PROBE_ENDPOINT_OPTIONS,
      onChange: (value) => {
        setProbeEndpointFilter(value)
        setPageIndex(1)
      },
      allLabel: translate("全部探测链路"),
      editorWidth: 190,
    }),
    createSelectFilterField<RequestProbePurposeFilter>({
      key: 'probePurpose',
      label: translate("探测用途"),
      value: probePurposeFilter,
      options: PROBE_PURPOSE_OPTIONS,
      onChange: (value) => {
        setProbePurposeFilter(value)
        setPageIndex(1)
      },
      allLabel: translate("全部探测用途"),
      editorWidth: 180,
    }),
    createSelectFilterField<RequestResultFilter>({
      key: 'result',
      label: translate("结果"),
      value: resultFilter,
      options: RESULT_OPTIONS,
      onChange: (value) => {
        setResultFilter(value)
        setPageIndex(1)
      },
      allLabel: translate("全部结果"),
      editorWidth: 180,
    }),
    createSelectFilterField<RequestAttributionFilter>({
      key: 'attribution',
      label: translate("测量状态"),
      value: attributionFilter,
      options: ATTRIBUTION_OPTIONS,
      onChange: (value) => {
        setAttributionFilter(value)
        setPageIndex(1)
      },
      allLabel: translate("全部测量状态"),
      editorWidth: 200,
    }),
    ...(props.concurrencyOptions.length > 1 ? [
      createSelectFilterField<string>({
        key: 'concurrency',
        label: translate("并发"),
        value: concurrencyFilter === undefined ? undefined : String(concurrencyFilter),
        options: props.concurrencyOptions.map((value) => ({
          value: String(value),
          label: translate("{value0} 并发", { value0: (value) }),
        })),
        onChange: (value) => {
          setConcurrencyFilter(value === undefined ? undefined : Number(value))
          setPageIndex(1)
        },
        allLabel: translate("全部并发"),
        editorWidth: 180,
      }),
    ] : []),
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h3 className="text-ui-sm font-semibold text-foreground">{translate("请求证据")}</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            {' '}{translate("本次运行的全部正式请求、批前探测与启动预检。点击任意一行查看完整证据。")}{' '}</p>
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
                {' '}{translate("清除筛选")}{' '}</Button>
            ) : undefined}
          />
        </div>
      </div>

      {error === null ? null : (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{translate("请求证据加载失败：")}{getErrorMessage(error)}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => { setRetryVersion((current) => current + 1) }}
            >
              <RotateCwIcon />
              {' '}{translate("重试")}{' '}</Button>
          </AlertDescription>
        </Alert>
      )}

      {error === null ? (
        <EvidenceTable
          rows={rows}
          totalCount={total}
          storageKey="report-requests-v12"
          loading={loading}
          probeMode={false}
          labels={props.labels}
          protocolTitle={props.protocolTitle}
          protocolIconKey={props.protocolIconKey}
          gatewayName={props.gatewayName}
          mobileLabel={translate("测试请求与探测证据")}
          emptyTitle={translate("还没有请求证据")}
          emptyDescription={translate("任务开始后会记录启动预检；每批正式请求发送前会先并发保存经目标网关空任务探测与 MimicAI 自测探测。")}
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
