import {
  BracesIcon,
  DatabaseIcon,
  FileJsonIcon,
  Layers3Icon,
  RadioIcon,
  type LucideIcon,
} from 'lucide-react'

import { formatBytes } from '@taicode/common-base/format'

import type {
  DatasetProtocol,
  DatasetRevisionSummary,
} from '@root/services/mimicai'
import { joinList, translate } from '@root/locale'

export interface RequestContentContext {
  readonly datasetRevision: DatasetRevisionSummary | null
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

interface DatasetResolutionText {
  readonly badge: string
  readonly badgeVariant: RequestContentBadgeVariant
  readonly description: string
  readonly icon: LucideIcon
}

type LoadRange = NonNullable<DatasetRevisionSummary['loadShape']>['requestBytes']

function rangeLabel(range: LoadRange, format: (value: number) => string): string {
  if (range.sampleCount === 0 || range.min === null || range.max === null) {
    return '—'
  }
  if (range.min === range.max) return format(range.min)
  return `${format(range.min)}–${format(range.max)}`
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
  return normalized.length > 42 ? `${normalized.slice(0, 42)}…` : normalized
}

function datasetModelLabel(datasetRevision: DatasetRevisionSummary): string {
  return datasetRevision.models.length === 0
    ? translate("未标注")
    : joinList(datasetRevision.models)
}

function datasetMetrics(context: RequestContentContext, datasetRevision: DatasetRevisionSummary): readonly RequestContentMetric[] {
  const shape = datasetRevision.loadShape
  const usageLabel = context.protocol?.measurement.usageLabel ?? translate("计量")
  return [
    {
      label: translate("模型"),
      value: datasetModelLabel(datasetRevision),
      mono: true,
    },
    {
      label: translate("可回放记录"),
      value: translate("{value0} 条", { value0: (datasetRevision.entryCount) }),
      detail: datasetRevision.requestPath ?? undefined,
      mono: true,
    },
    {
      label: translate("输入 / 输出（{value0}）", { value0: (usageLabel) }),
      value: shape === null
        ? '—'
        : `${numberRangeLabel(shape.inputUnits)} / ${numberRangeLabel(shape.outputUnits)}`,
      mono: true,
    },
    {
      label: translate("请求 / 响应体"),
      value: shape === null
        ? '—'
        : `${bytesRangeLabel(shape.requestBytes)} / ${bytesRangeLabel(shape.responseBytes)}`,
      mono: true,
    },
  ]
}

function datasetTitle(datasetRevision: DatasetRevisionSummary): string {
  return `${datasetRevision.datasetName} · v${datasetRevision.version}`
}

function datasetDescription(context: RequestContentContext, fallback: string): string {
  const description = context.datasetRevision?.description?.trim()
  if (description !== undefined && description !== '') return description
  const protocolTitle = context.protocol?.title ?? context.datasetRevision?.protocol
  return protocolTitle === undefined
    ? fallback
    : translate("{value0} 数据集，{value1}", { value0: (protocolTitle), value1: (fallback) })
}

function datasetResolution(context: RequestContentContext, input: DatasetResolutionText): RequestContentResolution {
  const datasetRevision = context.datasetRevision
  if (datasetRevision === null) {
    return syntheticResolution(context)
  }
  return {
    title: datasetTitle(datasetRevision),
    description: datasetDescription(context, input.description),
    badge: input.badge,
    badgeVariant: input.badgeVariant,
    icon: input.icon,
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
    description: translate("按 {value0} 自动构造请求与合法响应，不依赖录制数据。", { value0: (protocolTitle) }),
    badge: translate("协议合成"),
    badgeVariant: 'info',
    icon: BracesIcon,
    metrics: [
      {
        label: translate("模型"),
        value: context.model ?? translate("未配置"),
        mono: true,
      },
      {
        label: translate("响应方式"),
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

function responseModeShape(context: RequestContentContext) {
  const shape = context.datasetRevision?.loadShape
  if (shape === undefined || shape === null) return null
  return shape.responseModes
}

export const REQUEST_CONTENT_TYPE_DEFINITIONS: readonly RequestContentTypeDefinition[] = [
  {
    key: 'protocol-synthetic',
    matches: (context) => context.datasetRevision === null,
    resolve: syntheticResolution,
  },
  {
    key: 'recorded-streaming',
    matches: (context) => {
      const modes = responseModeShape(context)
      return modes !== null && modes.streaming > 0 && modes.nonStreaming === 0
    },
    resolve: (context) => datasetResolution(context, {
      badge: translate("流式回放"),
      badgeVariant: 'info',
      description: translate("循环回放录制的 SSE 流式请求与响应。"),
      icon: RadioIcon,
    }),
  },
  {
    key: 'recorded-non-streaming',
    matches: (context) => {
      const modes = responseModeShape(context)
      return modes !== null && modes.streaming === 0 && modes.nonStreaming > 0
    },
    resolve: (context) => datasetResolution(context, {
      badge: translate("非流式回放"),
      badgeVariant: 'outline',
      description: translate("循环回放录制的非流式请求与完整 JSON 响应。"),
      icon: FileJsonIcon,
    }),
  },
  {
    key: 'recorded-mixed',
    matches: (context) => {
      const modes = responseModeShape(context)
      return modes !== null && modes.streaming > 0 && modes.nonStreaming > 0
    },
    resolve: (context) => datasetResolution(context, {
      badge: translate("混合回放"),
      badgeVariant: 'default',
      description: translate("按记录顺序混合回放流式与非流式请求。"),
      icon: Layers3Icon,
    }),
  },
  {
    key: 'recorded-unknown',
    matches: (context) => context.datasetRevision !== null,
    resolve: (context) => datasetResolution(context, {
      badge: translate("录制回放"),
      badgeVariant: 'outline',
      description: translate("循环回放录制请求，响应方式以每条记录为准。"),
      icon: DatabaseIcon,
    }),
  },
]

export function resolveRequestContentType(context: RequestContentContext, definitions: readonly RequestContentTypeDefinition[] = REQUEST_CONTENT_TYPE_DEFINITIONS): RequestContentResolution {
  const definition = definitions.find((item) => item.matches(context))
  return definition === undefined
    ? syntheticResolution(context)
    : definition.resolve(context)
}
