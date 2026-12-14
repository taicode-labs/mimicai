import {
  ReferenceTag,
  type ReferenceTagDetailField,
} from '@taicode/common-web/components/reference-tag'

const PROTOCOL_LABELS: Readonly<Record<string, string>> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-gemini': 'Google Gemini',
}

export function protocolLabel(protocol: string): string {
  return PROTOCOL_LABELS[protocol] ?? protocol
}

interface ProtocolReferenceProps {
  readonly protocol: string
  readonly label?: string
  readonly description?: string
  readonly fields?: readonly ReferenceTagDetailField[]
}

export function ProtocolReference(props: ProtocolReferenceProps) {
  const { protocol, label, description = 'AI 协议引用', fields = [] } = props
  const display = label ?? protocolLabel(protocol)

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
      {display}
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
      mono
      truncate
      toneKey={name}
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
      mono
      truncate
      toneKey={name}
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
      truncate
      toneKey={name}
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
      truncate
      toneKey={name}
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
