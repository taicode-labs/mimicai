import {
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
import { translate } from '@root/locale'

const PAGE_SIZE = 20
const DEFAULT_SORT: DataTableSort = { key: 'startedTime', order: 'desc' }

export type EvidenceQueryPhase = 'formal' | 'probe' | 'monitor'
export type EvidenceQuerySortKey =
  | 'startedTime'
  | 'sequence'
  | 'succeeded'
  | 'concurrency'
  | 'latencyMilliseconds'
  | 'latencyOrProbeDurationMilliseconds'
  | 'mimicaiServiceLatencyMilliseconds'
  | 'gatewayEmptyLatencyMilliseconds'
  | 'gatewayPayloadLatencyMilliseconds'
  | 'gatewayLatencyMilliseconds'
  | 'gatewayDurationMilliseconds'
  | 'speedLoss'
  | 'generationSpeedLoss'
  | 'throughputSpeedLoss'

export interface EvidenceQueryBody {
  readonly filter: {
    readonly keyword?: string
    readonly phases?: readonly EvidenceQueryPhase[]
    readonly probeEndpoint?: 'gateway' | 'mimicai'
    readonly probePurpose?: 'startup' | 'measurement'
    readonly result?: 'succeeded' | 'failed'
    readonly attribution?: 'valid' | 'degraded' | 'invalid' | 'unavailable'
    readonly concurrency?: number
  }
  readonly paging: { readonly index: number; readonly size: number }
  readonly sort?: readonly {
    readonly key: EvidenceQuerySortKey
    readonly order: 'ASC' | 'DESC'
  }[]
}

export interface EvidenceQueryPage<TRow extends EvidenceRecord> {
  readonly total: number
  readonly list: readonly TRow[]
}

interface EvidenceQueryTableProps<TRow extends EvidenceRecord> {
  readonly title: string
  readonly description: string
  readonly storageKey: string
  readonly mobileLabel: string
  readonly emptyTitle: string
  readonly emptyDescription: string
  readonly keywordPlaceholder: string
  readonly labels: MeasurementLabels
  readonly protocolTitle?: string | null
  readonly protocolIconKey?: string | null
  readonly gatewayName: string
  readonly refreshVersion: number
  readonly showConcurrency: boolean
  readonly concurrencyOptions?: readonly number[]
  readonly phaseOptions: readonly {
    readonly value: EvidenceQueryPhase
    readonly label: string
  }[]
  readonly query: (body: EvidenceQueryBody) => Promise<EvidenceQueryPage<TRow>>
  readonly loadDetail: (row: EvidenceRecord) => Promise<EvidenceRecord>
}

const PROBE_ENDPOINT_OPTIONS = [
  { value: 'gateway', get label() { return translate("经目标网关空任务") } },
  { value: 'mimicai', get label() { return translate("MimicAI 自测探测") } },
] as const

const PROBE_PURPOSE_OPTIONS = [
  { value: 'startup', get label() { return translate("启动预检") } },
  { value: 'measurement', get label() { return translate("同批探测") } },
] as const

const RESULT_OPTIONS = [
  { value: 'succeeded', get label() { return translate("成功") } },
  { value: 'failed', get label() { return translate("失败") } },
] as const

const ATTRIBUTION_OPTIONS = [
  { value: 'valid', get label() { return translate("损失可用") } },
  { value: 'degraded', get label() { return translate("测量降级") } },
  { value: 'invalid', get label() { return translate("测量异常") } },
  { value: 'unavailable', get label() { return translate("暂无可比损失") } },
] as const

type ProbeEndpointFilter = NonNullable<EvidenceQueryBody['filter']['probeEndpoint']>
type ProbePurposeFilter = NonNullable<EvidenceQueryBody['filter']['probePurpose']>
type ResultFilter = NonNullable<EvidenceQueryBody['filter']['result']>
type AttributionFilter = NonNullable<EvidenceQueryBody['filter']['attribution']>

function querySortOf(sort: DataTableSort | null): EvidenceQueryBody['sort'] {
  if (sort === null) return undefined
  return [{
    key: sort.key as EvidenceQuerySortKey,
    order: sort.order === 'asc' ? 'ASC' : 'DESC',
  }]
}

export function EvidenceQueryTable<TRow extends EvidenceRecord>(
  props: EvidenceQueryTableProps<TRow>,
) {
  const { query, refreshVersion } = props
  const [rows, setRows] = useState<readonly TRow[]>([])
  const [total, setTotal] = useState(0)
  const [pageIndex, setPageIndex] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [phaseFilter, setPhaseFilter] = useState<EvidenceQueryPhase>()
  const [probeEndpointFilter, setProbeEndpointFilter] = useState<ProbeEndpointFilter>()
  const [probePurposeFilter, setProbePurposeFilter] = useState<ProbePurposeFilter>()
  const [resultFilter, setResultFilter] = useState<ResultFilter>()
  const [attributionFilter, setAttributionFilter] = useState<AttributionFilter>()
  const [concurrencyFilter, setConcurrencyFilter] = useState<number>()
  const [sort, setSort] = useState<DataTableSort | null>(DEFAULT_SORT)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [retryVersion, setRetryVersion] = useState(0)
  const queryId = useRef(0)
  const concurrencyOptions = props.concurrencyOptions ?? []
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

    const filter: {
      keyword?: string
      phases?: readonly EvidenceQueryPhase[]
      probeEndpoint?: ProbeEndpointFilter
      probePurpose?: ProbePurposeFilter
      result?: ResultFilter
      attribution?: AttributionFilter
      concurrency?: number
    } = {
      ...(phaseFilter === undefined ? {} : { phases: [phaseFilter] }),
    }
    if (keyword.trim() !== '') filter.keyword = keyword.trim()
    if (probeEndpointFilter !== undefined) filter.probeEndpoint = probeEndpointFilter
    if (probePurposeFilter !== undefined) filter.probePurpose = probePurposeFilter
    if (resultFilter !== undefined) filter.result = resultFilter
    if (attributionFilter !== undefined) filter.attribution = attributionFilter
    if (concurrencyFilter !== undefined) filter.concurrency = concurrencyFilter

    void query({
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
    pageIndex,
    phaseFilter,
    probeEndpointFilter,
    probePurposeFilter,
    query,
    refreshVersion,
    resultFilter,
    retryVersion,
    sort,
  ])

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
      inputPlaceholder: props.keywordPlaceholder,
      defaultActive: true,
      editorWidth: 340,
      debounceMs: 400,
    }),
    ...(props.phaseOptions.length > 1
      ? [createSelectFilterField<EvidenceQueryPhase>({
          key: 'phase',
          label: translate("请求类型"),
          value: phaseFilter,
          options: props.phaseOptions,
          onChange: (value) => {
            setPhaseFilter(value)
            setPageIndex(1)
          },
          allLabel: translate("全部请求"),
          editorWidth: 180,
        })]
      : []),
    createSelectFilterField<ProbeEndpointFilter>({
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
    createSelectFilterField<ProbePurposeFilter>({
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
    createSelectFilterField<ResultFilter>({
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
    createSelectFilterField<AttributionFilter>({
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
    ...(concurrencyOptions.length > 1
      ? [createSelectFilterField<string>({
          key: 'concurrency',
          label: translate("并发"),
          value: concurrencyFilter === undefined ? undefined : String(concurrencyFilter),
          options: concurrencyOptions.map((value) => ({
            value: String(value),
            label: translate("{value0} 并发", { value0: (value) }),
          })),
          onChange: (value) => {
            setConcurrencyFilter(value === undefined ? undefined : Number(value))
            setPageIndex(1)
          },
          allLabel: translate("全部并发"),
          editorWidth: 180,
        })]
      : []),
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h3 className="text-ui-sm font-semibold text-foreground">{props.title}</h3>
          <p className="mt-0.5 text-ui-xs text-muted-foreground">
            {props.description}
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
          storageKey={props.storageKey}
          loading={loading}
          probeMode={false}
          labels={props.labels}
          protocolTitle={props.protocolTitle}
          protocolIconKey={props.protocolIconKey}
          gatewayName={props.gatewayName}
          mobileLabel={props.mobileLabel}
          emptyTitle={props.emptyTitle}
          emptyDescription={props.emptyDescription}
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
          loadDetail={props.loadDetail}
        />
      ) : null}
    </div>
  )
}
