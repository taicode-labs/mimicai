import {
  ReferenceTag,
  type ReferenceTagDetailField,
} from '@taicode/common-web/components/reference-tag'
import { summarizeJsonValue } from '@taicode/common-web/components/json-value-tag'
import { JsonView } from '@taicode/common-web/components/json-view/lazy'
import { formatBytes } from '@taicode/common-base/format'

import { ProtocolLogo } from '@root/base/protocol-logo'
import { joinList, translate } from '@root/locale'

interface ProtocolReferenceProps {
  readonly protocol: string
  readonly label?: string | null
  readonly iconKey?: string | null
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
  readonly iconOnly?: boolean
  readonly ariaLabel?: string
  readonly className?: string
}

export function ProtocolReference(props: ProtocolReferenceProps) {
  const {
    protocol,
    label,
    iconKey,
    description = translate("AI 协议引用"),
    fields = [],
    iconOnly = false,
    ariaLabel,
    className,
  } = props
  const display = label ?? protocol

  return (
    <ReferenceTag
      truncate
      toneKey={protocol}
      aria-label={ariaLabel ?? (iconOnly ? translate("查看协议：{value0}", { value0: (display) }) : undefined)}
      title={iconOnly ? display : undefined}
      className={iconOnly
        ? ['px-1.5 [&>svg]:hidden', className].filter(Boolean).join(' ')
        : className}
      detail={{
        title: display,
        description,
        fields: [
          { label: translate("协议标识"), value: protocol, mono: true },
          ...fields,
        ],
        copyValue: protocol,
      }}
    >
      {iconOnly ? (
        <ProtocolLogo iconKey={iconKey} className="size-3.5" />
      ) : (
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ProtocolLogo iconKey={iconKey} className="size-3.5" />
          <span className="min-w-0 truncate">{display}</span>
        </span>
      )}
    </ReferenceTag>
  )
}

interface GatewayProtocolsReferenceProps {
  readonly endpoints: readonly {
    readonly protocol: string
    readonly baseUrl: string
  }[]
  readonly protocols?: readonly {
    readonly id: string
    readonly title: string
    readonly iconKey: string
  }[]
}

export function GatewayProtocolsReference(props: GatewayProtocolsReferenceProps) {
  const protocols = props.protocols ?? []
  const protocolOrder = new Map(
    protocols.map((protocol, index) => [protocol.id, index]),
  )
  const protocolById = new Map(
    protocols.map((protocol) => [protocol.id, protocol]),
  )
  const endpoints = [...props.endpoints].sort((left, right) => (
    (protocolOrder.get(left.protocol) ?? Number.MAX_SAFE_INTEGER)
    - (protocolOrder.get(right.protocol) ?? Number.MAX_SAFE_INTEGER)
  ))
  const names = endpoints.map((endpoint) => (
    protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol
  ))
  const visible = endpoints.slice(0, 3)

  return (
    <ReferenceTag
      neutral
      truncate
      aria-label={translate("{value0} 个协议入口", { value0: (endpoints.length) })}
      detail={{
        title: translate("支持的协议"),
        description: translate("{value0} 个协议的网关入口配置", { value0: (endpoints.length) }),
        widthClassName: 'w-[25rem]',
        content: (
          <div className="space-y-1.5">
            {endpoints.map((endpoint) => (
              <div
                key={endpoint.protocol}
                className="flex min-w-0 items-start gap-2 rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) px-2.5 py-2"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md border border-(--cf-line) bg-background text-foreground">
                  <ProtocolLogo
                    iconKey={protocolById.get(endpoint.protocol)?.iconKey}
                    className="size-3.5"
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui-xs font-medium text-foreground">
                    {protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol}
                  </div>
                  <div
                    className="truncate font-mono text-ui-2xs text-muted-foreground"
                    title={endpoint.baseUrl}
                  >
                    {endpoint.baseUrl}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ),
      }}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className="sr-only">{translate("支持的协议：")}{joinList(names)}</span>
        {visible.length === 0 ? (
          <span className="text-ui-xs text-muted-foreground">{translate("未配置")}</span>
        ) : (
          <span className="flex items-center">
            {visible.map((endpoint, index) => (
              <span
                key={endpoint.protocol}
                className={[
                  'grid size-6 place-items-center rounded-full border border-(--cf-line) bg-background text-foreground shadow-xs',
                  index === 0 ? '' : '-ml-1.5',
                ].join(' ')}
                title={protocolById.get(endpoint.protocol)?.title ?? endpoint.protocol}
              >
                <ProtocolLogo
                  iconKey={protocolById.get(endpoint.protocol)?.iconKey}
                  className="size-3.5"
                />
              </span>
            ))}
          </span>
        )}
        {endpoints.length > visible.length && visible.length > 0 ? (
          <span className="shrink-0 text-ui-2xs text-muted-foreground tabular-nums">
            +{endpoints.length - visible.length}
          </span>
        ) : null}
      </span>
    </ReferenceTag>
  )
}

interface RequestDefinitionReferenceProps {
  readonly ariaLabel: string
  readonly gatewayName?: string
  readonly gatewayId?: string | null
  readonly protocol?: string
  readonly protocolTitle?: string | null
  readonly model?: string
  readonly streaming: boolean
  readonly path: string
  readonly prompt: string | null
  readonly requestDatasetRevisionName: string | null
  readonly responseSourceLabel: string
  readonly timingPresetName?: string | null
  readonly loadLabel?: string
  readonly startupComparisonGroupCount?: number
}

export function RequestDefinitionReference(props: RequestDefinitionReferenceProps) {
  const responseMode = props.streaming ? translate("SSE 流式") : translate("JSON 非流式")
  const requestDatasetRevisionLabel = props.requestDatasetRevisionName
    ?? translate("协议自动构造请求")
  const protocolDisplay = props.protocol === undefined
    ? null
    : props.protocolTitle ?? props.protocol
  const title = `${requestDatasetRevisionLabel} / ${props.responseSourceLabel}`
  const requestDefinition = JSON.stringify({
    model: props.model,
    stream: props.streaming,
    prompt: props.prompt,
    requestDatasetRevision: props.requestDatasetRevisionName,
    responseSource: props.responseSourceLabel,
    timingPreset: props.timingPresetName,
    load: props.loadLabel,
    startupComparisonGroupCount: props.startupComparisonGroupCount,
  }, null, 2)

  return (
    <ReferenceTag
      neutral
      truncate
      aria-label={props.ariaLabel}
      title={title}
      className="max-w-full"
      detail={{
        title,
        description: translate("当前任务使用的目标网关、协议、请求内容与执行参数"),
        widthClassName: 'w-96',
        fields: [
          ...(props.gatewayName === undefined
            ? []
            : [
                { label: translate("目标网关"), value: props.gatewayName },
                ...(props.gatewayId === undefined
                  ? []
                  : [{ label: translate("网关标识"), value: props.gatewayId ?? '—', mono: props.gatewayId !== null }]),
              ]),
          ...(props.protocol === undefined
            ? []
            : [
                { label: translate("协议"), value: protocolDisplay },
                { label: translate("协议标识"), value: props.protocol, mono: true },
              ]),
          ...(props.model === undefined
            ? []
            : [{ label: translate("模型"), value: props.model, mono: true }]),
          { label: translate("请求路径"), value: props.path, mono: true },
          { label: translate("响应方式"), value: responseMode },
          {
            label: translate("请求数据集"),
            value: requestDatasetRevisionLabel,
            mono: props.requestDatasetRevisionName !== null,
          },
          { label: translate("响应来源"), value: props.responseSourceLabel },
          ...(props.timingPresetName === undefined
            ? []
            : [{ label: translate("时延预设"), value: props.timingPresetName ?? translate("自定义节奏") }]),
          ...(props.loadLabel === undefined
            ? []
            : [{ label: translate("执行负载"), value: props.loadLabel }]),
          ...(props.startupComparisonGroupCount === undefined
            ? []
            : [{ label: translate("启动预检组"), value: translate("{value0} 组", { value0: (props.startupComparisonGroupCount) }) }]),
        ],
        content: (
          <div>
            <p className="mb-1.5 text-ui-xs font-medium text-muted-foreground">{translate("请求定义")}</p>
            <pre className="max-h-48 overflow-auto rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) p-2.5 font-mono text-ui-xs leading-5 text-foreground">
              {requestDefinition}
            </pre>
          </div>
        ),
      }}
    >
      <span className="min-w-0 truncate">{requestDatasetRevisionLabel}</span>
    </ReferenceTag>
  )
}

interface ObservedRequestReferenceProps {
  readonly ariaLabel: string
  readonly protocol: string | null
  readonly protocolTitle?: string | null
  readonly method?: string | null
  readonly path: string
  readonly streaming: boolean
  readonly requestBytes?: number | null
  readonly responseBytes?: number | null
}

export function ObservedRequestReference(props: ObservedRequestReferenceProps) {
  const protocolDisplay = props.protocol === null
    ? null
    : props.protocolTitle ?? props.protocol
  const title = protocolDisplay === null ? props.path : `${protocolDisplay} · ${props.path}`
  const responseMode = props.streaming ? translate("SSE 流式") : translate("JSON 非流式")

  return (
    <ReferenceTag
      neutral
      truncate
      aria-label={props.ariaLabel}
      title={title}
      className="max-w-full"
      detail={{
        title,
        description: translate("本次请求使用的协议、路径与响应参数"),
        widthClassName: 'w-96',
        fields: [
          ...(props.protocol === null
            ? []
            : [
                { label: translate("协议"), value: protocolDisplay },
                { label: translate("协议标识"), value: props.protocol, mono: true },
              ]),
          ...(props.method === undefined || props.method === null
            ? []
            : [{ label: translate("请求方法"), value: props.method, mono: true }]),
          { label: translate("请求路径"), value: props.path, mono: true },
          { label: translate("响应方式"), value: responseMode },
          ...(props.requestBytes === undefined || props.requestBytes === null
            ? []
            : [{ label: translate("请求大小"), value: formatBytes(props.requestBytes), mono: true }]),
          ...(props.responseBytes === undefined || props.responseBytes === null
            ? []
            : [{ label: translate("响应大小"), value: formatBytes(props.responseBytes), mono: true }]),
        ],
      }}
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        {protocolDisplay === null ? null : (
          <span className="min-w-0 max-w-[45%] truncate text-ui-2xs text-muted-foreground">
            {protocolDisplay}
          </span>
        )}
        <span className="min-w-0 truncate font-mono">{props.path}</span>
      </span>
    </ReferenceTag>
  )
}

interface JsonPayloadReferenceProps {
  readonly value: unknown
  readonly label: string
  readonly description: string
  readonly maxLength?: number
}

export function JsonPayloadReference(props: JsonPayloadReferenceProps) {
  let rawValue: string
  try {
    rawValue = JSON.stringify(props.value ?? null)
  } catch {
    rawValue = String(props.value)
  }

  return (
    <ReferenceTag
      neutral
      mono
      truncate
      className="max-w-full"
      detail={{
        title: props.label,
        description: props.description,
        widthClassName: 'w-[min(34rem,calc(100vw-2rem))]',
        content: (
          <JsonView
            value={props.value}
            readonly
            className="h-[min(28rem,55dvh)]"
            minHeight={180}
          />
        ),
        copyValue: rawValue,
      }}
    >
      {summarizeJsonValue(props.value, props.maxLength ?? 16)}
    </ReferenceTag>
  )
}

interface ExperimentReferenceProps {
  readonly ariaLabel: string
  readonly gatewayName?: string
  readonly gatewayId?: string | null
  readonly gatewayBaseUrl?: string | null
  readonly protocol: string
  readonly protocolTitle?: string | null
  readonly path: string
  readonly streaming: boolean
  readonly requestDatasetRevisionName: string | null
  readonly responseSourceLabel?: string
  readonly prompt: string | null
  readonly timingPresetName: string | null
  readonly concurrency: number
  readonly requestsPerStage: number
  readonly turbo?: boolean
  readonly startupComparisonGroupCount?: number
}

export function ExperimentReference(props: ExperimentReferenceProps) {
  const protocolDisplay = props.protocolTitle ?? props.protocol
  const responseMode = props.streaming ? translate("SSE 流式") : translate("JSON 非流式")
  const requestDatasetRevisionLabel = props.requestDatasetRevisionName
    ?? translate("协议自动构造请求")
  const responseSourceLabel = props.responseSourceLabel ?? translate("按实际协议自动生成")
  const timingPresetLabel = props.timingPresetName ?? translate("自定义节奏")
  const loadLabel = props.turbo === true
    ? translate("{value0} 起并发阶梯翻倍 · 每级 {value1} 次", { value0: (props.concurrency), value1: (props.requestsPerStage) })
    : translate("{value0} 并发 · {value1} 次请求", { value0: (props.concurrency), value1: (props.requestsPerStage) })
  const title = `${protocolDisplay} · ${requestDatasetRevisionLabel}`
  const requestDefinition = JSON.stringify({
    protocol: props.protocol,
    stream: props.streaming,
    prompt: props.prompt,
    requestDatasetRevision: props.requestDatasetRevisionName,
    responseSource: responseSourceLabel,
    startupComparisonGroupCount: props.startupComparisonGroupCount,
  }, null, 2)

  return (
    <ReferenceTag
      truncate
      toneKey={props.protocol}
      aria-label={props.ariaLabel}
      title={title}
      className="max-w-full"
      detail={{
        title,
        description: translate("实验使用的目标网关、协议、请求内容、测试数据与模拟节奏"),
        widthClassName: 'w-[min(28rem,calc(100vw-2rem))]',
        fields: [
          ...(props.gatewayName === undefined
            ? []
            : [
                { label: translate("目标网关"), value: props.gatewayName },
                ...(props.gatewayId === undefined
                  ? []
                  : [{ label: translate("网关标识"), value: props.gatewayId ?? '—', mono: props.gatewayId !== null }]),
                ...(props.gatewayBaseUrl === undefined
                  ? []
                  : [{ label: translate("入口地址"), value: props.gatewayBaseUrl ?? '—', mono: true }]),
              ]),
          { label: translate("协议"), value: protocolDisplay },
          { label: translate("协议标识"), value: props.protocol, mono: true },
          { label: translate("请求路径"), value: props.path, mono: true },
          { label: translate("响应方式"), value: responseMode },
          {
            label: translate("请求数据集"),
            value: requestDatasetRevisionLabel,
            mono: props.requestDatasetRevisionName !== null,
          },
          { label: translate("响应来源"), value: responseSourceLabel },
          { label: translate("时延预设"), value: timingPresetLabel },
          { label: translate("执行负载"), value: loadLabel },
          ...(props.startupComparisonGroupCount === undefined
            ? []
            : [{ label: translate("启动预检组"), value: translate("{value0} 组", { value0: (props.startupComparisonGroupCount) }) }]),
        ],
        content: (
          <div>
            <p className="mb-1.5 text-ui-xs font-medium text-muted-foreground">{translate("请求定义")}</p>
            <pre className="max-h-48 overflow-auto rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) p-2.5 font-mono text-ui-xs leading-5 text-foreground">
              {requestDefinition}
            </pre>
          </div>
        ),
      }}
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <span className="min-w-0 max-w-[45%] truncate text-ui-2xs text-muted-foreground">
          {protocolDisplay}
        </span>
        <span className="min-w-0 truncate">{requestDatasetRevisionLabel}</span>
      </span>
    </ReferenceTag>
  )
}

interface DatasetRevisionReferenceProps {
  readonly name: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function DatasetRevisionReference(props: DatasetRevisionReferenceProps) {
  const { name, description = translate("测试数据版本引用"), fields = [] } = props

  return (
    <ReferenceTag
      neutral
      mono
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: translate("数据集标识"), value: name, mono: true },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {name}
    </ReferenceTag>
  )
}

interface TimingPresetReferenceProps {
  readonly name: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function TimingPresetReference(props: TimingPresetReferenceProps) {
  const { name, description = translate("时延预设引用"), fields = [] } = props

  return (
    <ReferenceTag
      neutral
      mono
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: translate("预设标识"), value: name, mono: true },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {name}
    </ReferenceTag>
  )
}

interface GatewayReferenceProps {
  readonly name: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function GatewayReference(props: GatewayReferenceProps) {
  const { name, description = translate("目标网关引用"), fields = [] } = props

  return (
    <ReferenceTag
      neutral
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: translate("网关名称"), value: name },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {name}
    </ReferenceTag>
  )
}

interface DatasetReferenceProps {
  readonly name: string
  readonly label?: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function DatasetReference(props: DatasetReferenceProps) {
  const { name, label, description = translate("测试数据集引用"), fields = [] } = props

  return (
    <ReferenceTag
      neutral
      truncate
      detail={{
        title: label ?? name,
        description,
        fields: [
          { label: translate("数据集标识"), value: name, mono: true },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {label ?? name}
    </ReferenceTag>
  )
}
