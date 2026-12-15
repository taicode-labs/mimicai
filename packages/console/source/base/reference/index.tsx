import {
  ReferenceTag,
  type ReferenceTagDetailField,
} from '@taicode/common-web/components/reference-tag'
import { summarizeJsonValue } from '@taicode/common-web/components/json-value-tag'
import { JsonView } from '@taicode/common-web/components/json-view/lazy'
import { formatBytes } from '@taicode/common-base/format'

interface ProtocolReferenceProps {
  readonly protocol: string
  readonly label?: string | null
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function ProtocolReference(props: ProtocolReferenceProps) {
  const {
    protocol,
    label,
    description = 'AI 协议引用',
    fields = [],
  } = props
  const display = label ?? protocol

  return (
    <ReferenceTag
      truncate
      toneKey={protocol}
      detail={{
        title: display,
        description,
        fields: [
          { label: '协议标识', value: protocol, mono: true },
          ...fields,
        ],
        copyValue: protocol,
      }}
    >
      <span className="min-w-0 truncate">{display}</span>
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
  }[]
}

export function GatewayProtocolsReference(props: GatewayProtocolsReferenceProps) {
  const { endpoints } = props
  const protocolById = new Map(
    (props.protocols ?? []).map((protocol) => [protocol.id, protocol.title]),
  )
  const names = endpoints.map((endpoint) => (
    protocolById.get(endpoint.protocol) ?? endpoint.protocol
  ))

  return (
    <ReferenceTag
      neutral
      truncate
      detail={{
        title: '支持的协议',
        description: `${endpoints.length} 个协议的网关入口配置`,
        widthClassName: 'w-[25rem]',
        content: (
          <div className="space-y-1.5">
            {endpoints.map((endpoint) => (
              <div
                key={endpoint.protocol}
                className="min-w-0 rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) px-2.5 py-2"
              >
                <div className="truncate text-ui-xs font-medium text-foreground">
                  {protocolById.get(endpoint.protocol) ?? endpoint.protocol}
                </div>
                <div
                  className="truncate font-mono text-ui-2xs text-muted-foreground"
                  title={endpoint.baseUrl}
                >
                  {endpoint.baseUrl}
                </div>
              </div>
            ))}
          </div>
        ),
      }}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className="sr-only">支持的协议：{names.join('、')}</span>
        {names[0] === undefined ? (
          <span className="text-ui-xs text-muted-foreground">未配置</span>
        ) : (
          <span
            className={`min-w-0 truncate text-ui-xs ${
              names.length > 1 ? 'max-w-[7.5rem]' : 'max-w-full'
            }`}
          >
            {names[0]}
          </span>
        )}
        {names.length > 1 ? (
          <span className="shrink-0 text-ui-2xs text-muted-foreground tabular-nums">
            +{names.length - 1}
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
  readonly model: string
  readonly streaming: boolean
  readonly path: string
  readonly prompt: string | null
  readonly cassetteName: string | null
}

export function RequestDefinitionReference(props: RequestDefinitionReferenceProps) {
  const responseMode = props.streaming ? 'SSE 流式' : 'JSON 非流式'
  const cassetteLabel = props.cassetteName ?? '通用 Prompt'
  const protocolDisplay = props.protocol === undefined
    ? null
    : props.protocolTitle ?? props.protocol
  const requestDefinition = JSON.stringify({
    model: props.model,
    stream: props.streaming,
    prompt: props.prompt,
    cassette: props.cassetteName,
  }, null, 2)

  return (
    <ReferenceTag
      neutral
      truncate
      aria-label={props.ariaLabel}
      title={protocolDisplay === null ? props.model : `${protocolDisplay} · ${props.model}`}
      className="max-w-full"
      detail={{
        title: protocolDisplay === null ? props.model : `${protocolDisplay} · ${props.model}`,
        description: '当前监控使用的目标网关、协议、请求内容与响应参数',
        widthClassName: 'w-96',
        fields: [
          ...(props.gatewayName === undefined
            ? []
            : [
                { label: '目标网关', value: props.gatewayName },
                ...(props.gatewayId === undefined
                  ? []
                  : [{ label: '网关标识', value: props.gatewayId ?? '—', mono: props.gatewayId !== null }]),
              ]),
          ...(props.protocol === undefined
            ? []
            : [
                { label: '协议', value: protocolDisplay },
                { label: '协议标识', value: props.protocol, mono: true },
              ]),
          { label: '模型', value: props.model, mono: true },
          { label: '请求路径', value: props.path, mono: true },
          { label: '响应方式', value: responseMode },
          { label: '测试数据', value: cassetteLabel, mono: props.cassetteName !== null },
        ],
        content: (
          <div>
            <p className="mb-1.5 text-ui-xs font-medium text-muted-foreground">请求定义</p>
            <pre className="max-h-48 overflow-auto rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) p-2.5 font-mono text-ui-xs leading-5 text-foreground">
              {requestDefinition}
            </pre>
          </div>
        ),
      }}
    >
      {props.protocol === undefined ? (
        <span className="truncate font-mono">
          {`${props.model} · ${cassetteLabel} · ${props.streaming ? 'SSE' : 'JSON'}`}
        </span>
      ) : (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
          <span className="min-w-0 max-w-[45%] truncate text-ui-2xs text-muted-foreground">
            {protocolDisplay}
          </span>
          <span className="min-w-0 truncate">{props.model}</span>
        </span>
      )}
    </ReferenceTag>
  )
}

interface ObservedRequestReferenceProps {
  readonly ariaLabel: string
  readonly protocol: string | null
  readonly protocolTitle?: string | null
  readonly model: string | null
  readonly method?: string | null
  readonly path: string
  readonly streaming: boolean
  readonly requestBytes?: number | null
  readonly responseBytes?: number | null
}

export function ObservedRequestReference(props: ObservedRequestReferenceProps) {
  const model = props.model ?? '未知模型'
  const protocolDisplay = props.protocol === null
    ? null
    : props.protocolTitle ?? props.protocol
  const title = protocolDisplay === null ? model : `${protocolDisplay} · ${model}`
  const responseMode = props.streaming ? 'SSE 流式' : 'JSON 非流式'

  return (
    <ReferenceTag
      neutral
      truncate
      aria-label={props.ariaLabel}
      title={title}
      className="max-w-full"
      detail={{
        title,
        description: '本次请求使用的协议、模型、路径与响应参数',
        widthClassName: 'w-96',
        fields: [
          ...(props.protocol === null
            ? []
            : [
                { label: '协议', value: protocolDisplay },
                { label: '协议标识', value: props.protocol, mono: true },
              ]),
          { label: '模型', value: model, mono: true },
          ...(props.method === undefined || props.method === null
            ? []
            : [{ label: '请求方法', value: props.method, mono: true }]),
          { label: '请求路径', value: props.path, mono: true },
          { label: '响应方式', value: responseMode },
          ...(props.requestBytes === undefined || props.requestBytes === null
            ? []
            : [{ label: '请求大小', value: formatBytes(props.requestBytes), mono: true }]),
          ...(props.responseBytes === undefined || props.responseBytes === null
            ? []
            : [{ label: '响应大小', value: formatBytes(props.responseBytes), mono: true }]),
        ],
      }}
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        {protocolDisplay === null ? null : (
          <span className="min-w-0 max-w-[45%] truncate text-ui-2xs text-muted-foreground">
            {protocolDisplay}
          </span>
        )}
        <span className="min-w-0 truncate">{model}</span>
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
  readonly model: string
  readonly path: string
  readonly streaming: boolean
  readonly cassetteName: string | null
  readonly prompt: string | null
  readonly profileName: string | null
  readonly concurrency: number
  readonly requestsPerStage: number
  readonly turbo?: boolean
  readonly baselineRequests?: number
  readonly warmupRequests?: number
}

export function ExperimentReference(props: ExperimentReferenceProps) {
  const protocolDisplay = props.protocolTitle ?? props.protocol
  const responseMode = props.streaming ? 'SSE 流式' : 'JSON 非流式'
  const cassetteLabel = props.cassetteName ?? '通用 Prompt'
  const profileLabel = props.profileName ?? '自定义节奏'
  const loadLabel = props.turbo === true
    ? `${props.concurrency} 起并发阶梯翻倍 · 每级 ${props.requestsPerStage} 次`
    : `${props.concurrency} 并发 · ${props.requestsPerStage} 次请求`
  const requestDefinition = JSON.stringify({
    protocol: props.protocol,
    model: props.model,
    stream: props.streaming,
    prompt: props.prompt,
    cassette: props.cassetteName,
  }, null, 2)

  return (
    <ReferenceTag
      truncate
      toneKey={props.protocol}
      aria-label={props.ariaLabel}
      title={`${protocolDisplay} · ${props.model}`}
      className="max-w-full"
      detail={{
        title: `${protocolDisplay} · ${props.model}`,
        description: '实验使用的目标网关、协议、请求内容、测试数据与模拟节奏',
        widthClassName: 'w-[min(28rem,calc(100vw-2rem))]',
        fields: [
          ...(props.gatewayName === undefined
            ? []
            : [
                { label: '目标网关', value: props.gatewayName },
                ...(props.gatewayId === undefined
                  ? []
                  : [{ label: '网关标识', value: props.gatewayId ?? '—', mono: props.gatewayId !== null }]),
                ...(props.gatewayBaseUrl === undefined
                  ? []
                  : [{ label: '入口地址', value: props.gatewayBaseUrl ?? '—', mono: true }]),
              ]),
          { label: '协议', value: protocolDisplay },
          { label: '协议标识', value: props.protocol, mono: true },
          { label: '模型', value: props.model, mono: true },
          { label: '请求路径', value: props.path, mono: true },
          { label: '响应方式', value: responseMode },
          { label: '测试数据', value: cassetteLabel, mono: props.cassetteName !== null },
          { label: '时延预设', value: profileLabel },
          { label: '执行负载', value: loadLabel },
          ...(props.warmupRequests === undefined
            ? []
            : [{ label: '预热请求', value: `${props.warmupRequests} 次` }]),
          ...(props.baselineRequests === undefined
            ? []
            : [{ label: '基础探测', value: `${props.baselineRequests} 次` }]),
        ],
        content: (
          <div>
            <p className="mb-1.5 text-ui-xs font-medium text-muted-foreground">请求定义</p>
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
        <span className="min-w-0 truncate">{props.model}</span>
      </span>
    </ReferenceTag>
  )
}

interface CassetteReferenceProps {
  readonly name: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function CassetteReference(props: CassetteReferenceProps) {
  const { name, description = '回放测试数据引用', fields = [] } = props

  return (
    <ReferenceTag
      neutral
      mono
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: '数据集标识', value: name, mono: true },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {name}
    </ReferenceTag>
  )
}

interface ProfileReferenceProps {
  readonly name: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function ProfileReference(props: ProfileReferenceProps) {
  const { name, description = '时延预设引用', fields = [] } = props

  return (
    <ReferenceTag
      neutral
      mono
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: '预设标识', value: name, mono: true },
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
  const { name, description = '目标网关引用', fields = [] } = props

  return (
    <ReferenceTag
      neutral
      truncate
      detail={{
        title: name,
        description,
        fields: [
          { label: '网关名称', value: name },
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
  const { name, label, description = '测试数据集引用', fields = [] } = props

  return (
    <ReferenceTag
      neutral
      truncate
      detail={{
        title: label ?? name,
        description,
        fields: [
          { label: '数据集标识', value: name, mono: true },
          ...fields,
        ],
        copyValue: name,
      }}
    >
      {label ?? name}
    </ReferenceTag>
  )
}
