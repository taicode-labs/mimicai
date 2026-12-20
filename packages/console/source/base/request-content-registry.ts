import {
  BracesIcon,
  DatabaseIcon,
  type LucideIcon,
} from 'lucide-react'

import { formatBytes } from '@taicode/common-base/format'

import type {
  DatasetProtocol,
  DatasetRevisionSummary,
} from '@root/services/mimicai'
import { joinList, translate } from '@root/locale'

export interface RequestContentContext {
  readonly requestDatasetRevision: DatasetRevisionSummary | null
  readonly protocol: DatasetProtocol | null
  readonly model: string | null
  readonly prompt: string
  readonly streaming: boolean
}

export interface RequestContentMetric {
  readonly label: string
  readonly value: string
  readonly detail?: string
  readonly mono?: boolean
}

type RequestContentBadgeVariant =
  | 'default'
  | 'outline'
  | 'info'
  | 'success'
  | 'warning'

export interface RequestContentResolution {
  readonly title: string
  readonly description: string
  readonly badge: string
  readonly badgeVariant: RequestContentBadgeVariant
  readonly icon: LucideIcon
  readonly metrics: readonly RequestContentMetric[]
}

export interface RequestContentTypeDefinition {
  readonly key: string
  matches(context: RequestContentContext): boolean
  resolve(context: RequestContentContext): RequestContentResolution
}

type LoadRange = NonNullable<DatasetRevisionSummary['loadShape']>['requestBytes']

function rangeLabel(range: LoadRange, format: (value: number) => string): string {
  if (range.sampleCount === 0 || range.min === null || range.max === null) {
    return '-'
  }
  if (range.min === range.max) return format(range.min)
  return `${format(range.min)}-${format(range.max)}`
}

function numberRangeLabel(range: LoadRange): string {
  return rangeLabel(range, (value) => `${Math.round(value)}`)
}

function bytesRangeLabel(range: LoadRange): string {
  return rangeLabel(range, formatBytes)
}

function compactPrompt(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ')
  if (normalized === '') return translate("协议默认内容")
  return normalized.length > 42 ? `${normalized.slice(0, 42)}...` : normalized
}

function datasetModelLabel(datasetRevision: DatasetRevisionSummary): string {
  return datasetRevision.models.length === 0
    ? translate("未标注")
    : joinList(datasetRevision.models)
}

function datasetMetrics(context: RequestContentContext, datasetRevision: DatasetRevisionSummary): readonly RequestContentMetric[] {
  const shape = datasetRevision.loadShape
  return [
    {
      label: translate("模型"),
      value: datasetModelLabel(datasetRevision),
      mono: true,
    },
    {
      label: translate("可回放请求"),
      value: translate("{value0} 条", { value0: datasetRevision.entryCount }),
      detail: datasetRevision.requestPath ?? undefined,
      mono: true,
    },
    {
      label: translate("请求体大小"),
      value: shape === null ? '-' : bytesRangeLabel(shape.requestBytes),
      mono: true,
    },
    {
      label: translate("输入计量"),
      value: shape === null ? '-' : numberRangeLabel(shape.inputUnits),
      detail: context.protocol?.measurement.usageLabel ?? undefined,
      mono: true,
    },
  ]
}

function datasetResolution(context: RequestContentContext): RequestContentResolution {
  const datasetRevision = context.requestDatasetRevision
  if (datasetRevision === null) return syntheticResolution(context)
  const protocolTitle = context.protocol?.title ?? datasetRevision.protocol
  return {
    title: `${datasetRevision.datasetName} / v${datasetRevision.version}`,
    description: datasetRevision.description?.trim()
      || translate("{value0} 请求数据集，仅控制发往网关的请求体。", { value0: protocolTitle }),
    badge: translate("请求数据集"),
    badgeVariant: 'outline',
    icon: DatabaseIcon,
    metrics: datasetMetrics(context, datasetRevision),
  }
}

function syntheticResolution(context: RequestContentContext): RequestContentResolution {
  const protocolTitle = context.protocol?.title ?? translate("当前协议")
  const requestPath = context.protocol?.requestPaths[0]
    ?? context.protocol?.endpointPathTemplate
    ?? translate("由协议决定")
  return {
    title: protocolTitle,
    description: translate("按 {value0} 自动构造合法请求，不依赖录制数据。", { value0: protocolTitle }),
    badge: translate("协议构造"),
    badgeVariant: 'info',
    icon: BracesIcon,
    metrics: [
      {
        label: translate("模型"),
        value: context.model ?? translate("未配置"),
        mono: true,
      },
      {
        label: translate("请求方式"),
        value: context.streaming ? translate("SSE 流式") : translate("JSON 非流式"),
      },
      {
        label: translate("请求路径"),
        value: requestPath,
        mono: true,
      },
      {
        label: 'Prompt',
        value: compactPrompt(context.prompt),
      },
    ],
  }
}

export const REQUEST_CONTENT_TYPE_DEFINITIONS: readonly RequestContentTypeDefinition[] = [
  {
    key: 'protocol-synthetic',
    matches: (context) => context.requestDatasetRevision === null,
    resolve: syntheticResolution,
  },
  {
    key: 'request-dataset',
    matches: (context) => context.requestDatasetRevision !== null,
    resolve: datasetResolution,
  },
]

export function resolveRequestContentType(context: RequestContentContext, definitions: readonly RequestContentTypeDefinition[] = REQUEST_CONTENT_TYPE_DEFINITIONS): RequestContentResolution {
  const definition = definitions.find((item) => item.matches(context))
  return definition === undefined
    ? syntheticResolution(context)
    : definition.resolve(context)
}
