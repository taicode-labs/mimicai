import {
  getReferenceTagToneClassName,
  ReferenceTag,
  type ReferenceTagDetailField,
} from '@taicode/common-web/components/reference-tag'
import { summarizeJsonValue } from '@taicode/common-web/components/json-value-tag'
import { JsonView } from '@taicode/common-web/components/json-view/lazy'
import { formatBytes } from '@taicode/common-base/format'

const PROTOCOL_ICON_PATHS: Readonly<Record<string, string>> = {
  'openai-chat': 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
  'openai-responses': 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
  'anthropic-messages': 'M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z',
  'google-gemini': 'M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81',
}

const PROTOCOL_LABELS: Readonly<Record<string, string>> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-gemini': 'Google Gemini',
}

export function protocolLabel(protocol: string): string {
  return PROTOCOL_LABELS[protocol] ?? protocol
}

interface ProtocolBrandIconProps {
  readonly protocol: string
}

interface ProtocolIconBadgeProps {
  readonly protocol: string
  readonly className: string
}

function ProtocolBrandIcon(props: ProtocolBrandIconProps) {
  const path = PROTOCOL_ICON_PATHS[props.protocol]
  if (path === undefined) return null
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-3.5 shrink-0"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}

function ProtocolIconBadge(props: ProtocolIconBadgeProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${getReferenceTagToneClassName(props.protocol)} ${props.className}`}
    >
      <ProtocolBrandIcon protocol={props.protocol} />
    </span>
  )
}

interface ProtocolReferenceProps {
  readonly protocol: string
  readonly label?: string | null
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
  readonly iconOnly?: boolean
}

export function ProtocolReference(props: ProtocolReferenceProps) {
  const {
    protocol,
    label,
    description = 'AI 协议引用',
    fields = [],
    iconOnly = false,
  } = props
  const display = label ?? protocolLabel(protocol)
  const detail = {
    title: display,
    description,
    fields: [
      { label: '协议标识', value: protocol, mono: true },
      ...fields,
    ],
    copyValue: protocol,
  }

  if (iconOnly) {
    return (
      <ReferenceTag
        neutral
        aria-label={`查看协议：${display}`}
        title={display}
        className="h-7 gap-0.5 px-1.5"
        detail={detail}
      >
        <ProtocolIconBadge protocol={protocol} className="size-5" />
      </ReferenceTag>
    )
  }

  return (
    <ReferenceTag
      truncate
      toneKey={protocol}
      detail={detail}
    >
      <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
        <ProtocolBrandIcon protocol={protocol} />
        <span className="min-w-0 truncate">{display}</span>
      </span>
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
    protocolById.get(endpoint.protocol) ?? protocolLabel(endpoint.protocol)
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
                className="flex items-center gap-2.5 rounded-(--radius-ui-sm) bg-(--cf-surface-recessed) px-2.5 py-2"
              >
                <ProtocolIconBadge protocol={endpoint.protocol} className="size-7" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-ui-xs font-medium text-foreground">
                    {protocolById.get(endpoint.protocol) ?? protocolLabel(endpoint.protocol)}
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
        <span className="sr-only">支持的协议：{names.join('、')}</span>
        {endpoints[0] === undefined ? (
          <span className="text-ui-xs text-muted-foreground">未配置</span>
        ) : (
          <ProtocolIconBadge
            protocol={endpoints[0].protocol}
            className="size-5"
          />
        )}
        {names[0] === undefined ? null : (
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
    : props.protocolTitle ?? protocolLabel(props.protocol)
  const hasBrandIcon = props.protocol !== undefined && PROTOCOL_ICON_PATHS[props.protocol] !== undefined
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
          <ProtocolBrandIcon protocol={props.protocol} />
          {hasBrandIcon ? null : (
            <span className="shrink-0 text-ui-2xs text-muted-foreground">{protocolDisplay}</span>
          )}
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
    : props.protocolTitle ?? protocolLabel(props.protocol)
  const hasBrandIcon = props.protocol !== null && PROTOCOL_ICON_PATHS[props.protocol] !== undefined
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
        {props.protocol === null ? null : <ProtocolBrandIcon protocol={props.protocol} />}
        {props.protocol !== null && !hasBrandIcon ? (
          <span className="shrink-0 text-ui-2xs text-muted-foreground">{protocolDisplay}</span>
        ) : null}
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
  const protocolDisplay = props.protocolTitle ?? protocolLabel(props.protocol)
  const responseMode = props.streaming ? 'SSE 流式' : 'JSON 非流式'
  const cassetteLabel = props.cassetteName ?? '通用 Prompt'
  const profileLabel = props.profileName ?? '自定义节奏'
  const hasBrandIcon = PROTOCOL_ICON_PATHS[props.protocol] !== undefined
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
        <ProtocolBrandIcon protocol={props.protocol} />
        {hasBrandIcon ? null : (
          <span className="shrink-0 text-ui-2xs text-muted-foreground">{protocolDisplay}</span>
        )}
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
