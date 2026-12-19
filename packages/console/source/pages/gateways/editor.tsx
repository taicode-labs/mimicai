import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  BoxesIcon,
  BracesIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  DatabaseZapIcon,
  ExternalLinkIcon,
  Globe2Icon,
  InfoIcon,
  KeyRoundIcon,
  LaptopIcon,
  ListFilterIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  OrbitIcon,
  RouteIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import {
  useCore,
  useNavigate,
  useServiceState,
  type DefaultSearch,
  type WebRouteComponentProps,
} from '@taicode/common-web/core'
import {
  CopyButton,
  LoadingState,
  StatusText,
  SurfaceCard,
  type StatusTone,
} from '@taicode/common-web/components'
import { ErrorDetails } from '@taicode/common-web/components/error-details'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Checkbox,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupTextarea,
  Label,
  Step,
  Switch,
  Toggle,
} from '@taicode/common-web/ui'

import { ManageContent } from '@root/base/layout/manage/layout'
import { useServices } from '@root/services/core'

import {
  EMPTY_GATEWAY_VERIFICATION,
  GATEWAY_SETUP_TEMPLATES,
  applyGatewayTemplate,
  buildGatewaySubmitPayload,
  createGatewayDraft,
  createNewGatewayDraft,
  fullEndpointPreview,
  gatewayTemplateById,
  hasProtocolPath,
  isHttpUrl,
  normalizeBaseUrl,
  type FieldCheck,
  type GatewayDraft,
  type GatewaySetupTemplate,
  type GatewayVerificationState,
  type VerificationCheck,
  type VerificationStatus,
} from './gateway-access-model'
import { GatewayVerificationSheet } from './widgets/gateway-verification-sheet'

import type {
  DatasetProtocol,
  GatewayConnectionTestInput,
  GatewayConnectionTestResult,
  GatewayView,
} from '@root/services/mimicai'

const STEPS = [
  { key: 'setup', label: '接入方式', title: '网络位置与协议' },
  { key: 'target-gateway', label: '配置目标网关', title: '目标网关 → MimicAI' },
  { key: 'register-gateway', label: '登记目标网关', title: 'MimicAI → 目标网关' },
] as const

const STEP_CLASS_NAME = [
  '[&>ol>li>span]:mx-1 [&>ol>li>span]:min-w-1.5',
  '[&>ol>li>button]:gap-1 [&>ol>li>div]:gap-1',
  'sm:[&>ol>li>span]:mx-3 sm:[&>ol>li>span]:min-w-4',
  'sm:[&>ol>li>button]:gap-2.5 sm:[&>ol>li>div]:gap-2.5',
].join(' ')

interface GatewayDraftIssue {
  readonly step: 0 | 1 | 2
  readonly message: string
}

interface ConnectionOutcome {
  readonly protocol: DatasetProtocol
  readonly result?: GatewayConnectionTestResult
  readonly error?: string
}

type VerificationTone = StatusTone

function templateIcon(icon: GatewaySetupTemplate['icon']): ComponentType<{ className?: string }> {
  if (icon === 'boxes') return BoxesIcon
  if (icon === 'laptop') return LaptopIcon
  return Globe2Icon
}

function protocolIcon(protocolId: string): ComponentType<{ className?: string }> {
  if (protocolId === 'openai-chat-completions') return MessageSquareTextIcon
  if (protocolId === 'openai-responses') return BracesIcon
  if (protocolId === 'anthropic-messages') return SparklesIcon
  if (protocolId === 'google-gemini') return OrbitIcon
  return BoxesIcon
}

function gatewayUrlCheckKey(protocolId: string): string {
  return `gatewayUrl:${protocolId}`
}

function verificationMeta(status: VerificationStatus): {
  readonly label: string
  readonly icon: ComponentType<{ className?: string }>
  readonly tone: VerificationTone
  readonly buttonClassName: string
} {
  if (status === 'testing') {
    return {
      label: '验证中…',
      icon: LoaderCircleIcon,
      tone: 'info',
      buttonClassName: 'border-primary/30 bg-primary/8 text-primary',
    }
  }
  if (status === 'passed') {
    return {
      label: '验证通过 · 可重新验证',
      icon: CircleCheckIcon,
      tone: 'success',
      buttonClassName: 'border-(--cf-success)/35 bg-(--cf-success)/8 text-(--cf-success)',
    }
  }
  if (status === 'failed') {
    return {
      label: '验证未通过 · 查看结果',
      icon: TriangleAlertIcon,
      tone: 'danger',
      buttonClassName: 'border-destructive/35 bg-destructive/8 text-destructive',
    }
  }
  if (status === 'stale') {
    return {
      label: '配置已变化 · 重新验证',
      icon: TriangleAlertIcon,
      tone: 'warning',
      buttonClassName: 'border-(--cf-warning)/35 bg-(--cf-warning)/8 text-(--cf-warning)',
    }
  }
  return {
    label: '验证接入',
    icon: ShieldCheckIcon,
    tone: 'neutral',
    buttonClassName: '',
  }
}

function fieldFeedbackTone(status: FieldCheck['status']): StatusTone {
  if (status === 'passed') return 'success'
  if (status === 'warning') return 'warning'
  if (status === 'failed') return 'danger'
  if (status === 'testing') return 'info'
  return 'neutral'
}

function fieldButtonIcon(status: FieldCheck['status'], className?: string): ReactNode {
  if (status === 'testing') return <LoaderCircleIcon className={className} />
  if (status === 'passed') return <CheckIcon className={className} />
  if (status === 'warning' || status === 'failed') {
    return <TriangleAlertIcon className={className} />
  }
  return <ShieldCheckIcon className={className} />
}

function createVerificationChecks(): readonly VerificationCheck[] {
  return [
    {
      key: 'configuration',
      title: '配置完整性',
      description: '检查网关名称、协议、MimicAI 地址、目标网关根地址和默认模型。',
      status: 'pending',
    },
    {
      key: 'mimicai',
      title: 'MimicAI 地址可访问',
      description: '从 MimicAI 服务侧访问配置的上游根地址，并确认协议已注册。',
      status: 'pending',
    },
    {
      key: 'gateway',
      title: '目标网关可访问与鉴权',
      description: '从 MimicAI 服务侧访问目标网关，并验证协议入口和鉴权配置。',
      status: 'pending',
    },
    {
      key: 'loop',
      title: '目标网关闭环转发',
      description: '确认目标网关能把请求转发回 MimicAI，并收到合法模拟响应。',
      status: 'pending',
    },
  ]
}

function buildGatewayTestInput(draft: GatewayDraft, gateway: GatewayView | null, protocolId: string): GatewayConnectionTestInput | null {
  const baseUrl = normalizeBaseUrl(draft.gatewayUrls[protocolId] ?? '')
  const mimicaiBaseUrl = normalizeBaseUrl(draft.mimicaiBaseUrl)
  if (!isHttpUrl(baseUrl) || !isHttpUrl(mimicaiBaseUrl)) return null

  const apiKey = draft.clearApiKey
    ? ''
    : draft.apiKey.trim() !== ''
      ? draft.apiKey.trim()
      : gateway?.apiKeySet
        ? undefined
        : ''

  return {
    ...(gateway === null ? {} : { gatewayId: gateway.id }),
    mimicaiBaseUrl,
    model: draft.defaultModel.trim() || 'mimicai-demo',
    protocol: protocolId,
    baseUrl,
    ...(apiKey === undefined ? {} : { apiKey }),
  }
}

function describeOutcomeMessage(outcomes: readonly ConnectionOutcome[], pick: (outcome: ConnectionOutcome) => string | undefined): string {
  return outcomes
    .map((outcome) => {
      const message = pick(outcome)
      return message === undefined || message.trim() === ''
        ? undefined
        : `${outcome.protocol.title}：${message}`
    })
    .filter((message): message is string => message !== undefined)
    .join('；')
}

interface FieldFeedbackProps {
  readonly check: FieldCheck | undefined
  readonly idleText?: string
}

function FieldFeedback(props: FieldFeedbackProps) {
  if (props.check === undefined || props.check.status === 'idle') {
    return props.idleText === undefined
      ? null
      : <p className="text-ui-xs leading-5 text-muted-foreground">{props.idleText}</p>
  }
  return (
    <StatusText
      tone={fieldFeedbackTone(props.check.status)}
      size="xs"
      emphasize={props.check.status === 'failed'}
      className="leading-5"
    >
      {props.check.message}
    </StatusText>
  )
}

interface FieldVerifyButtonProps {
  readonly check: FieldCheck | undefined
  readonly label: string
  readonly disabled?: boolean
  readonly onClick: () => void
}

function FieldVerifyButton(props: FieldVerifyButtonProps) {
  const status = props.check?.status ?? 'idle'
  const testing = status === 'testing'
  return (
    <InputGroupButton
      type="button"
      variant="outline"
      size="sm"
      disabled={testing || props.disabled === true}
      onClick={props.onClick}
    >
      {fieldButtonIcon(status, testing ? 'animate-spin' : undefined)}
      {testing ? '验证中' : props.label}
    </InputGroupButton>
  )
}

interface PageSectionHeaderProps {
  readonly icon: ComponentType<{ className?: string }>
  readonly eyebrow: string
  readonly title: string
  readonly description: string
}

function PageSectionHeader(props: PageSectionHeaderProps) {
  const Icon = props.icon
  return (
    <div className="border-b border-(--cf-line-overlay) px-5 py-5">
      <div className="mb-1.5 flex items-center gap-1.5 text-ui-xs font-semibold text-primary">
        <Icon className="size-3.5" />
        {props.eyebrow}
      </div>
      <h2 className="text-lg font-semibold text-foreground">{props.title}</h2>
      <p className="mt-1.5 max-w-3xl text-ui-sm leading-6 text-muted-foreground">
        {props.description}
      </p>
    </div>
  )
}

interface GatewayEditorProps {
  readonly gatewayId?: string
}

function GatewayEditor(props: GatewayEditorProps) {
  const { toaster } = useCore()
  const navigate = useNavigate()
  const mimicaiService = useServices().mimicai
  const { gateways } = useServiceState(mimicaiService)
  const [draft, setDraft] = useState<GatewayDraft | null>(null)
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [verificationOpen, setVerificationOpen] = useState(false)
  const [verification, setVerification] = useState<GatewayVerificationState>(
    EMPTY_GATEWAY_VERIFICATION,
  )
  const [fieldChecks, setFieldChecks] = useState<Readonly<Record<string, FieldCheck>>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const fieldRevisions = useRef<Record<string, number>>({})
  const verificationRevision = useRef(0)

  const editingGateway = useMemo<GatewayView | null>(() => {
    if (props.gatewayId === undefined) return null
    return gateways.gateways.find((gateway) => gateway.id === props.gatewayId) ?? null
  }, [gateways.gateways, props.gatewayId])

  useEffect(() => {
    void mimicaiService.loadGateways().catch(() => {})
  }, [mimicaiService])

  useEffect(() => {
    if (draft !== null || !gateways.loaded || gateways.protocols.length === 0) return
    if (props.gatewayId === undefined) {
      setDraft(createNewGatewayDraft(gateways.protocols))
      return
    }
    if (editingGateway !== null) {
      setDraft(createGatewayDraft(editingGateway, gateways.protocols))
    }
  }, [
    draft,
    editingGateway,
    gateways.loaded,
    gateways.protocols,
    props.gatewayId,
  ])

  const protocols = gateways.protocols
  const selectedProtocols = useMemo(() => {
    if (draft === null) return []
    return protocols.filter((protocol) => draft.protocolIds.includes(protocol.id))
  }, [draft, protocols])
  const template = gatewayTemplateById(draft?.templateId ?? 'compose')
  const isEditing = props.gatewayId !== undefined
  const isVerified = verification.status === 'passed'
  const verificationInfo = verificationMeta(verification.status)
  const VerifyIcon = verificationInfo.icon
  const firstSelectedProtocol = selectedProtocols[0]
  const firstGatewayUrl = draft === null || firstSelectedProtocol === undefined
    ? ''
    : draft.gatewayUrls[firstSelectedProtocol.id] ?? ''
  const loadError = gateways.error === null ? null : getErrorMessage(gateways.error)

  function invalidateFieldCheck(key: string): void {
    fieldRevisions.current[key] = (fieldRevisions.current[key] ?? 0) + 1
    setFieldChecks((current) => {
      if (!(key in current)) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  function invalidateAllFieldChecks(): void {
    for (const key of Object.keys(fieldRevisions.current)) {
      fieldRevisions.current[key] = (fieldRevisions.current[key] ?? 0) + 1
    }
    setFieldChecks({})
  }

  function invalidateVerification(): void {
    verificationRevision.current += 1
    setVerification((current) => (
      current.status === 'idle'
        ? current
        : { status: 'stale', checks: [] }
    ))
  }

  function mutateDraft(updater: (current: GatewayDraft) => GatewayDraft, invalidatedFieldKeys: readonly string[] = []): void {
    setDraft((current) => current === null ? current : updater(current))
    invalidateVerification()
    for (const key of invalidatedFieldKeys) invalidateFieldCheck(key)
    setSaveError(null)
  }

  function beginFieldCheck(key: string): number {
    const revision = (fieldRevisions.current[key] ?? 0) + 1
    fieldRevisions.current[key] = revision
    setFieldChecks((current) => ({
      ...current,
      [key]: {
        status: 'testing',
        message: '正在验证当前输入…',
        revision,
      },
    }))
    return revision
  }

  function finishFieldCheck(key: string, revision: number, result: Pick<FieldCheck, 'status' | 'message'>): void {
    if (fieldRevisions.current[key] !== revision) return
    setFieldChecks((current) => ({
      ...current,
      [key]: { ...result, revision },
    }))
  }

  function validateGatewayName(): void {
    if (draft === null) return
    const revision = beginFieldCheck('gatewayName')
    const value = draft.name.trim()
    if (value === '') {
      finishFieldCheck('gatewayName', revision, { status: 'failed', message: '请填写网关名称' })
    } else if (value.length > 120) {
      finishFieldCheck('gatewayName', revision, {
        status: 'failed',
        message: '网关名称不能超过 120 个字符',
      })
    } else {
      finishFieldCheck('gatewayName', revision, { status: 'passed', message: '名称格式可用' })
    }
  }

  function validateDefaultModel(): void {
    if (draft === null) return
    const revision = beginFieldCheck('defaultModel')
    const value = draft.defaultModel.trim()
    if (value === '') {
      finishFieldCheck('defaultModel', revision, {
        status: 'failed',
        message: '默认测试模型不能为空',
      })
    } else if (value.length > 200) {
      finishFieldCheck('defaultModel', revision, {
        status: 'failed',
        message: '默认测试模型不能超过 200 个字符',
      })
    } else {
      finishFieldCheck('defaultModel', revision, {
        status: 'passed',
        message: '模型名可用，协议路径已生成',
      })
    }
  }

  async function validateMimicaiBaseUrl(): Promise<void> {
    if (draft === null) return
    const revision = beginFieldCheck('mimicaiBaseUrl')
    const value = normalizeBaseUrl(draft.mimicaiBaseUrl)
    if (!isHttpUrl(value)) {
      finishFieldCheck('mimicaiBaseUrl', revision, {
        status: 'failed',
        message: '请输入有效的 HTTP 或 HTTPS 地址',
      })
      return
    }
    if (hasProtocolPath(value)) {
      finishFieldCheck('mimicaiBaseUrl', revision, {
        status: 'failed',
        message: '这里应填写 MimicAI 根地址，不要包含 /v1 或 /v1beta 路径',
      })
      return
    }
    const protocol = firstSelectedProtocol ?? protocols[0]
    if (protocol === undefined) {
      finishFieldCheck('mimicaiBaseUrl', revision, {
        status: 'failed',
        message: '当前没有可验证的协议',
      })
      return
    }
    try {
      const result = await mimicaiService.testGatewayMimicai({
        mimicaiBaseUrl: value,
        protocol: protocol.id,
      })
      finishFieldCheck('mimicaiBaseUrl', revision, {
        status: result.succeeded ? 'passed' : 'failed',
        message: result.message,
      })
    } catch (cause) {
      finishFieldCheck('mimicaiBaseUrl', revision, {
        status: 'failed',
        message: getErrorMessage(cause),
      })
    }
  }

  async function validateGatewayUrl(protocolId: string): Promise<void> {
    if (draft === null) return
    const key = gatewayUrlCheckKey(protocolId)
    const revision = beginFieldCheck(key)
    const value = normalizeBaseUrl(draft.gatewayUrls[protocolId] ?? '')
    if (!isHttpUrl(value)) {
      finishFieldCheck(key, revision, {
        status: 'failed',
        message: '请输入有效的 HTTP 或 HTTPS 地址',
      })
      return
    }
    if (hasProtocolPath(value)) {
      finishFieldCheck(key, revision, {
        status: 'failed',
        message: '这里应填写根地址，不要包含 /v1 或 /v1beta 路径',
      })
      return
    }
    if (!isHttpUrl(draft.mimicaiBaseUrl) || draft.defaultModel.trim() === '') {
      finishFieldCheck(key, revision, {
        status: 'failed',
        message: '请先填写有效的 MimicAI 地址和默认测试模型',
      })
      return
    }
    const input = buildGatewayTestInput(draft, editingGateway, protocolId)
    if (input === null) {
      finishFieldCheck(key, revision, {
        status: 'failed',
        message: '当前配置不足以发起目标网关探测',
      })
      return
    }
    try {
      const result = await mimicaiService.testGatewayConnection(input)
      const probe = result.gateway
      if (probe.statusCode === null) {
        finishFieldCheck(key, revision, {
          status: 'failed',
          message: probe.message,
        })
        return
      }
      if (probe.statusCode === 401 || probe.statusCode === 403) {
        finishFieldCheck(key, revision, {
          status: 'failed',
          message: `鉴权未通过：${probe.message}`,
        })
        return
      }
      if (probe.statusCode >= 500) {
        finishFieldCheck(key, revision, {
          status: 'warning',
          message: `地址可访问，但${probe.message}`,
        })
        return
      }
      if (probe.statusCode >= 400) {
        finishFieldCheck(key, revision, {
          status: 'failed',
          message: probe.message,
        })
        return
      }
      finishFieldCheck(key, revision, {
        status: 'passed',
        message: `地址可访问 · 网关已响应 HTTP ${probe.statusCode}`,
      })
    } catch (cause) {
      finishFieldCheck(key, revision, {
        status: 'failed',
        message: getErrorMessage(cause),
      })
    }
  }

  async function validateApiKey(): Promise<void> {
    if (draft === null) return
    const revision = beginFieldCheck('apiKey')
    const protocol = selectedProtocols.find((item) => (
      isHttpUrl(draft.gatewayUrls[item.id] ?? '')
    ))
    if (
      protocol === undefined
      || !isHttpUrl(draft.mimicaiBaseUrl)
      || draft.defaultModel.trim() === ''
    ) {
      finishFieldCheck('apiKey', revision, {
        status: 'failed',
        message: '请先填写有效的目标网关根地址、MimicAI 地址和默认测试模型',
      })
      return
    }
    const input = buildGatewayTestInput(draft, editingGateway, protocol.id)
    if (input === null) {
      finishFieldCheck('apiKey', revision, {
        status: 'failed',
        message: '当前配置不足以测试目标网关鉴权',
      })
      return
    }
    try {
      const result = await mimicaiService.testGatewayConnection(input)
      const probe = result.gateway
      if (probe.statusCode === null) {
        finishFieldCheck('apiKey', revision, {
          status: 'failed',
          message: probe.message,
        })
      } else if (probe.statusCode === 401 || probe.statusCode === 403) {
        finishFieldCheck('apiKey', revision, {
          status: 'failed',
          message: `鉴权未通过：${probe.message}`,
        })
      } else if (probe.statusCode >= 500) {
        finishFieldCheck('apiKey', revision, {
          status: 'warning',
          message: `目标网关已响应 HTTP ${probe.statusCode}，暂时无法确认鉴权`,
        })
      } else if (probe.statusCode >= 400) {
        finishFieldCheck('apiKey', revision, {
          status: 'failed',
          message: probe.message,
        })
      } else {
        finishFieldCheck('apiKey', revision, {
          status: 'passed',
          message: `鉴权预检通过 · 网关已响应 HTTP ${probe.statusCode}`,
        })
      }
    } catch (cause) {
      finishFieldCheck('apiKey', revision, {
        status: 'failed',
        message: getErrorMessage(cause),
      })
    }
  }

  function findVerificationIssue(current: GatewayDraft): GatewayDraftIssue | null {
    if (current.name.trim() === '') {
      return { step: 0, message: '请先填写网关名称' }
    }
    if (current.protocolIds.length === 0) {
      return { step: 0, message: '至少选择一个协议入口' }
    }
    const mimicaiBaseUrl = normalizeBaseUrl(current.mimicaiBaseUrl)
    if (!isHttpUrl(mimicaiBaseUrl) || hasProtocolPath(mimicaiBaseUrl)) {
      return { step: 1, message: '请填写有效的 MimicAI 根地址' }
    }
    if (current.defaultModel.trim() === '') {
      return { step: 2, message: '默认测试模型不能为空' }
    }
    const active = protocols.filter((protocol) => current.protocolIds.includes(protocol.id))
    const invalid = active.find((protocol) => {
      const value = normalizeBaseUrl(current.gatewayUrls[protocol.id] ?? '')
      return !isHttpUrl(value) || hasProtocolPath(value)
    })
    if (invalid !== undefined) {
      return {
        step: 2,
        message: `请检查「${invalid.title}」的目标网关根地址`,
      }
    }
    return null
  }

  function findSaveIssue(current: GatewayDraft): GatewayDraftIssue | null {
    const verificationIssue = findVerificationIssue(current)
    if (verificationIssue !== null) return verificationIssue
    if (!current.acknowledged) {
      return { step: 1, message: '请确认已经完成目标网关上游配置' }
    }
    return null
  }

  async function runVerification(): Promise<void> {
    if (draft === null) return
    setVerificationOpen(true)
    const revision = ++verificationRevision.current
    const baseChecks = createVerificationChecks()
    const issue = findVerificationIssue(draft)
    if (issue !== null) {
      setVerification({
        status: 'failed',
        checks: baseChecks.map((check, index) => (
          index === 0
            ? { ...check, status: 'failed', detail: issue.message }
            : check
        )),
      })
      return
    }

    setVerification({
      status: 'testing',
      checks: baseChecks.map((check, index) => {
        if (index === 0) return { ...check, status: 'passed', detail: '当前配置完整' }
        if (index === 1) return { ...check, status: 'active' }
        return check
      }),
    })

    const outcomes = await Promise.all(selectedProtocols.map(async (protocol): Promise<ConnectionOutcome> => {
      const input = buildGatewayTestInput(draft, editingGateway, protocol.id)
      if (input === null) {
        return { protocol, error: '当前协议缺少可测试的目标网关地址' }
      }
      try {
        return {
          protocol,
          result: await mimicaiService.testGatewayConnection(input),
        }
      } catch (cause) {
        return { protocol, error: getErrorMessage(cause) }
      }
    }))
    if (revision !== verificationRevision.current) return

    const mimicaiFailures = outcomes.filter((outcome) => (
      outcome.error !== undefined || outcome.result?.mimicai.succeeded !== true
    ))
    const mimicaiCheck: VerificationCheck = mimicaiFailures.length === 0
      ? {
          ...baseChecks[1]!,
          status: 'passed',
          detail: `所有 ${outcomes.length} 个协议均确认 MimicAI 上游可访问`,
        }
      : {
          ...baseChecks[1]!,
          status: 'failed',
          detail: describeOutcomeMessage(mimicaiFailures, (outcome) => (
            outcome.error ?? outcome.result?.mimicai.message
          )),
        }

    const unreachable = outcomes.filter((outcome) => (
      outcome.error !== undefined || outcome.result?.gateway.statusCode === null
    ))
    const authFailures = outcomes.filter((outcome) => (
      outcome.result?.gateway.statusCode === 401 || outcome.result?.gateway.statusCode === 403
    ))
    const clientFailures = outcomes.filter((outcome) => {
      const statusCode = outcome.result?.gateway.statusCode
      return statusCode !== null
        && statusCode !== undefined
        && statusCode >= 400
        && statusCode < 500
        && statusCode !== 401
        && statusCode !== 403
    })
    let gatewayCheck: VerificationCheck
    if (unreachable.length > 0) {
      gatewayCheck = {
        ...baseChecks[2]!,
        status: 'failed',
        detail: describeOutcomeMessage(unreachable, (outcome) => (
          outcome.error ?? outcome.result?.gateway.message
        )),
      }
    } else if (authFailures.length > 0) {
      gatewayCheck = {
        ...baseChecks[2]!,
        status: 'failed',
        detail: describeOutcomeMessage(authFailures, (outcome) => (
          outcome.result?.gateway.message
        )),
      }
    } else if (clientFailures.length > 0) {
      gatewayCheck = {
        ...baseChecks[2]!,
        status: 'failed',
        detail: describeOutcomeMessage(clientFailures, (outcome) => {
          return outcome.result?.gateway.message
        }),
      }
    } else {
      const serverErrors = outcomes.filter((outcome) => (
        (outcome.result?.gateway.statusCode ?? 0) >= 500
      ))
      gatewayCheck = {
        ...baseChecks[2]!,
        status: 'passed',
        detail: serverErrors.length === 0
          ? '所有目标网关协议入口均已响应'
          : `目标网关均已响应；${serverErrors.length} 个协议返回 5xx，请继续检查上游配置`,
      }
    }

    const loopFailures = outcomes.filter((outcome) => (
      outcome.error !== undefined
      || outcome.result?.succeeded !== true
      || outcome.result.gateway.mimicaiDetected !== true
    ))
    const loopCheck: VerificationCheck = loopFailures.length === 0
      ? {
          ...baseChecks[3]!,
          status: 'passed',
          detail: 'MimicAI → 目标网关 → MimicAI 完整闭环通过',
        }
      : {
          ...baseChecks[3]!,
          status: 'failed',
          detail: describeOutcomeMessage(loopFailures, (outcome) => (
            outcome.error ?? outcome.result?.gateway.message
          )),
        }
    const checks: readonly VerificationCheck[] = [
      {
        ...baseChecks[0]!,
        status: 'passed',
        detail: `已选择 ${selectedProtocols.length} 个协议，地址与模型配置完整`,
      },
      mimicaiCheck,
      gatewayCheck,
      loopCheck,
    ]
    setVerification({
      status: checks.every((check) => check.status === 'passed') ? 'passed' : 'failed',
      checks,
    })
  }

  async function saveGateway(): Promise<void> {
    if (draft === null || saving) return
    const issue = findSaveIssue(draft)
    if (issue !== null) {
      setStep(issue.step)
      setSaveError(issue.message)
      toaster.error(issue.message)
      return
    }
    if (verification.status !== 'passed') {
      setVerificationOpen(true)
      await runVerification()
      return
    }

    setSaving(true)
    setSaveError(null)
    try {
      const payload = buildGatewaySubmitPayload(draft, editingGateway, protocols)
      if (editingGateway === null) {
        await mimicaiService.createGateway(payload.create)
        toaster.success('目标网关已接入')
      } else {
        await mimicaiService.updateGateway(editingGateway.id, payload.update)
        toaster.success('目标网关接入已更新')
      }
      navigate({ to: '/gateways' })
    } catch (cause) {
      const message = getErrorMessage(cause)
      setSaveError(message)
      toaster.error(message)
    } finally {
      setSaving(false)
    }
  }

  function selectStep(target: 0 | 1 | 2): void {
    if (target === step) return
    if (draft !== null && target > step) {
      if (step === 0 && draft.protocolIds.length === 0) {
        toaster.error('至少选择一个协议入口')
        return
      }
      if (target > 1 && step <= 1 && !draft.acknowledged) {
        if (isVerified) {
          setStep(target)
          return
        }
        setStep(1)
        toaster.error('请先确认已在目标网关保存上游配置')
        return
      }
    }
    setStep(target)
  }

  function renderStepContent() {
    if (draft === null) return null

    if (step === 0) {
      return (
        <>
          <PageSectionHeader
            icon={RouteIcon}
            eyebrow="准备接入"
            title="先确认两端怎么互相访问"
            description="选择部署方式后，页面会自动生成两段建议地址。再勾选目标网关需要承载的协议即可。"
          />
          <div className="space-y-6 px-5 py-5">
            <section>
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="text-ui-sm font-semibold text-foreground">
                    MimicAI 和目标网关运行在哪里？
                  </h3>
                  <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                    这决定两边分别使用服务名、宿主机地址还是远程域名。
                  </p>
                </div>
                <span className="text-ui-xs text-muted-foreground">自动生成双向地址</span>
              </div>
              <div className="grid gap-2.5 md:grid-cols-3">
                {GATEWAY_SETUP_TEMPLATES.map((item) => {
                  const Icon = templateIcon(item.icon)
                  const selected = draft.templateId === item.id
                  return (
                    <Toggle
                      key={item.id}
                      type="button"
                      variant="outline"
                      pressed={selected}
                      onPressedChange={() => {
                        mutateDraft(
                          (current) => applyGatewayTemplate(current, item.id, protocols),
                        )
                        invalidateAllFieldChecks()
                      }}
                      className={[
                        'h-auto min-h-36 w-full flex-col items-stretch justify-start gap-0 rounded-(--radius-ui-md) px-3.5 py-3 text-left whitespace-normal',
                        selected
                          ? 'border-primary/35 bg-primary/5'
                          : 'bg-background',
                      ].join(' ')}
                    >
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="grid size-8 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-background text-foreground">
                          <Icon className="size-4" />
                        </span>
                        {item.recommended ? (
                          <StatusText tone="info" size="xs">推荐</StatusText>
                        ) : selected ? (
                          <StatusText tone="info" size="xs">已选择</StatusText>
                        ) : null}
                      </span>
                      <strong className="mt-3 text-ui-sm text-foreground">{item.title}</strong>
                      <span className="mt-1.5 text-ui-xs leading-5 text-muted-foreground">
                        {item.description}
                      </span>
                      <span className="mt-3 grid gap-1 font-mono text-ui-xs text-muted-foreground">
                        <span className="truncate">→ {item.mimicaiBaseUrl}</span>
                        <span className="truncate">← {item.gatewayBaseUrl}</span>
                      </span>
                    </Toggle>
                  )
                })}
              </div>
            </section>

            <section>
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="text-ui-sm font-semibold text-foreground">
                    需要接入哪些协议？
                  </h3>
                  <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                    只选择目标网关已经开放的协议，后续配置和验证都会围绕这些入口展开。
                  </p>
                </div>
                <span className="text-ui-xs text-muted-foreground">
                  已选 {draft.protocolIds.length} 个
                </span>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {protocols.map((protocol) => {
                  const Icon = protocolIcon(protocol.id)
                  const selected = draft.protocolIds.includes(protocol.id)
                  return (
                    <Toggle
                      key={protocol.id}
                      type="button"
                      variant="outline"
                      pressed={selected}
                      onPressedChange={(pressed) => {
                        mutateDraft((current) => {
                          if (pressed) {
                            if (current.protocolIds.includes(protocol.id)) return current
                            return {
                              ...current,
                              protocolIds: [...current.protocolIds, protocol.id],
                              gatewayUrls: {
                                ...current.gatewayUrls,
                                [protocol.id]: current.gatewayUrls[protocol.id]
                                  ?? gatewayTemplateById(current.templateId).gatewayBaseUrl,
                              },
                            }
                          }
                          if (current.protocolIds.length === 1) {
                            toaster.error('至少保留一个协议入口')
                            return current
                          }
                          return {
                            ...current,
                            protocolIds: current.protocolIds.filter((id) => id !== protocol.id),
                          }
                        }, [gatewayUrlCheckKey(protocol.id)])
                      }}
                      className={[
                        'h-auto w-full items-start justify-between gap-3 rounded-(--radius-ui-md) px-3 py-2.5 text-left whitespace-normal',
                        selected
                          ? 'border-primary/35 bg-primary/5'
                          : 'bg-background',
                      ].join(' ')}
                    >
                      <span className="flex min-w-0 items-start gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-background">
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <strong className="block text-ui-sm font-medium text-foreground">
                            {protocol.title}
                          </strong>
                          <code className="mt-0.5 block truncate font-mono text-ui-xs text-muted-foreground">
                            {protocol.endpointPathTemplate}
                          </code>
                        </span>
                      </span>
                      <span
                        className={[
                          'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border',
                          selected
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-(--cf-line-strong) bg-background text-transparent',
                        ].join(' ')}
                        aria-hidden="true"
                      >
                        <CheckIcon className="size-3" />
                      </span>
                    </Toggle>
                  )
                })}
              </div>
            </section>
          </div>
        </>
      )
    }

    if (step === 1) {
      const mimicaiCheck = fieldChecks.mimicaiBaseUrl
      return (
        <>
          <PageSectionHeader
            icon={ServerIcon}
            eyebrow="第 1 段接线 · 目标网关 → MimicAI"
            title="在目标网关中，把 MimicAI 配置为上游"
            description="打开目标网关的上游、供应商或模型渠道配置，按协议粘贴 MimicAI 地址。"
          />
          <div className="space-y-5 px-5 py-5">
            <Alert variant="muted">
              <ExternalLinkIcon />
              <AlertTitle>在目标网关完成</AlertTitle>
              <AlertDescription>
                当前只操作目标网关，不需要在 MimicAI 中填写表单。接入方式：{template.title}。
              </AlertDescription>
            </Alert>

            <div className="rounded-(--radius-ui-md) border border-border bg-background px-4 py-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Label htmlFor="gateway-mimicai-base-url">
                    目标网关访问 MimicAI 的根地址
                  </Label>
                  <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                    所有已选协议都会基于这个根地址生成完整上游入口。
                  </p>
                </div>
                <StatusText tone="info" size="xs">{template.title}</StatusText>
              </div>
              <InputGroup>
                <InputGroupInput
                  id="gateway-mimicai-base-url"
                  className="font-mono text-ui-xs"
                  value={draft.mimicaiBaseUrl}
                  placeholder="例如：http://mimicai:8080"
                  onChange={(event) => {
                    const value = event.target.value
                    mutateDraft((current) => ({ ...current, mimicaiBaseUrl: value }), [
                      'mimicaiBaseUrl',
                      'apiKey',
                    ])
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <FieldVerifyButton
                    check={mimicaiCheck}
                    label="验证"
                    onClick={() => { void validateMimicaiBaseUrl() }}
                  />
                </InputGroupAddon>
              </InputGroup>
              <div className="mt-1.5">
                <FieldFeedback check={mimicaiCheck} />
              </div>
            </div>

            <section>
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h3 className="text-ui-sm font-semibold text-foreground">
                    按协议复制到目标网关上游
                  </h3>
                  <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                    请把对应协议的完整地址填入目标网关的自定义上游入口。
                  </p>
                </div>
                <span className="text-ui-xs text-muted-foreground">
                  {selectedProtocols.length} 个协议
                </span>
              </div>
              <div className="grid gap-2.5">
                {selectedProtocols.map((protocol) => {
                  const Icon = protocolIcon(protocol.id)
                  const endpoint = fullEndpointPreview(
                    draft.mimicaiBaseUrl,
                    protocol,
                    draft.defaultModel,
                  )
                  return (
                    <div
                      key={protocol.id}
                      className="grid gap-3 rounded-(--radius-ui-md) border border-border bg-background px-4 py-3 md:grid-cols-[minmax(160px,0.7fr)_minmax(0,1.3fr)_auto] md:items-center"
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-recessed) text-foreground">
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <strong className="block truncate text-ui-sm font-medium text-foreground">
                            {protocol.title}
                          </strong>
                          <code className="mt-0.5 block truncate font-mono text-ui-xs text-muted-foreground">
                            {protocol.endpointPathTemplate}
                          </code>
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-ui-xs text-muted-foreground">
                          目标网关访问 MimicAI 的完整上游地址
                        </p>
                        <code className="mt-1 block break-all font-mono text-ui-xs text-foreground">
                          {endpoint}
                        </code>
                      </div>
                      <CopyButton
                        value={endpoint}
                        label="复制"
                        size="sm"
                        variant="outline"
                        className="justify-self-start md:justify-self-end"
                      />
                    </div>
                  )
                })}
              </div>
            </section>

            <Alert variant="muted">
              <ListFilterIcon />
              <AlertTitle>确认请求头可以透传</AlertTitle>
              <AlertDescription>
                请确保目标网关原样转发{' '}
                <code className="rounded bg-background px-1 font-mono text-ui-xs">mimicai_task_id</code>
                {' '}和{' '}
                <code className="rounded bg-background px-1 font-mono text-ui-xs">mimicai_plan_id</code>
                ，MimicAI 才能把请求关联到具体任务和计划。
              </AlertDescription>
            </Alert>

            <label className="flex cursor-pointer items-start gap-3 rounded-(--radius-ui-md) border border-border bg-background px-4 py-3">
              <Checkbox
                checked={draft.acknowledged}
                onCheckedChange={(checked) => {
                  mutateDraft((current) => ({
                    ...current,
                    acknowledged: checked === true,
                  }))
                }}
                aria-label="确认已完成目标网关上游配置"
              />
              <span className="min-w-0">
                <strong className="block text-ui-sm font-medium text-foreground">
                  我已经在目标网关保存了这些上游配置
                </strong>
                <span className="mt-0.5 block text-ui-xs leading-5 text-muted-foreground">
                  勾选后继续登记 MimicAI 访问目标网关所需的地址和 API Key。
                </span>
              </span>
            </label>
          </div>
        </>
      )
    }

    const nameCheck = fieldChecks.gatewayName
    const apiKeyCheck = fieldChecks.apiKey
    const modelCheck = fieldChecks.defaultModel
    return (
      <>
        <PageSectionHeader
          icon={DatabaseZapIcon}
          eyebrow="第 2 段接线 · MimicAI → 目标网关"
          title="在 MimicAI 中，登记目标网关入口"
          description="告诉 MimicAI 从哪个地址访问目标网关，以及访问目标网关时需要携带的 API Key。"
        />
        <div className="space-y-5 px-5 py-5">
          <Alert variant="muted">
            <SettingsIcon />
            <AlertTitle>在这里完成</AlertTitle>
            <AlertDescription>
              这些信息只由 MimicAI 使用，不会修改目标网关配置。地址方向：MimicAI 主动访问目标网关。
            </AlertDescription>
          </Alert>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="gateway-name">网关名称</Label>
              <InputGroup>
                <InputGroupInput
                  id="gateway-name"
                  autoComplete="off"
                  maxLength={120}
                  value={draft.name}
                  placeholder="例如：OSW 本地代理"
                  onChange={(event) => {
                    const value = event.target.value
                    mutateDraft((current) => ({ ...current, name: value }), ['gatewayName'])
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <FieldVerifyButton
                    check={nameCheck}
                    label="检查"
                    onClick={validateGatewayName}
                  />
                </InputGroupAddon>
              </InputGroup>
              <FieldFeedback check={nameCheck} idleText="用于任务、监控和报告中的统一识别。" />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="gateway-api-key">MimicAI 访问目标网关时的 API Key</Label>
              <InputGroup>
                <InputGroupInput
                  id="gateway-api-key"
                  type="password"
                  autoComplete="new-password"
                  maxLength={500}
                  disabled={draft.clearApiKey}
                  value={draft.apiKey}
                  placeholder={editingGateway?.apiKeySet ? '留空保持原值' : '可选，保存后只写不读'}
                  onChange={(event) => {
                    const value = event.target.value
                    mutateDraft((current) => ({ ...current, apiKey: value }), ['apiKey'])
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <FieldVerifyButton
                    check={apiKeyCheck}
                    label="验证鉴权"
                    disabled={draft.clearApiKey}
                    onClick={() => { void validateApiKey() }}
                  />
                </InputGroupAddon>
              </InputGroup>
              <FieldFeedback
                check={apiKeyCheck}
                idleText={editingGateway?.apiKeySet
                  ? '当前已加密保存。留空保持不变，输入新值会覆盖。'
                  : '可选。保存后不会在任何查询接口中回显。'}
              />
            </div>

            {editingGateway?.apiKeySet === true ? (
              <div className="flex items-center justify-between gap-3 rounded-(--radius-ui-md) border border-border bg-background px-3.5 py-3 md:col-span-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <KeyRoundIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="text-ui-sm font-medium text-foreground">
                      清除已保存的 API Key
                    </div>
                    <div className="mt-0.5 text-ui-xs leading-5 text-muted-foreground">
                      清除后，后续请求不再携带鉴权。
                    </div>
                  </div>
                </div>
                <Switch
                  checked={draft.clearApiKey}
                  onCheckedChange={(checked) => {
                    mutateDraft((current) => ({
                      ...current,
                      clearApiKey: checked === true,
                      ...(checked === true ? { apiKey: '' } : {}),
                    }), ['apiKey'])
                  }}
                  aria-label="清除已保存的 API Key"
                />
              </div>
            ) : null}
          </div>

          <section>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="text-ui-sm font-semibold text-foreground">
                  MimicAI 如何访问目标网关？
                </h3>
                <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                  每个协议可以填写不同根地址；如果入口相同，保持默认值即可。
                </p>
              </div>
              <span className="text-ui-xs text-muted-foreground">
                {selectedProtocols.length} 个协议
              </span>
            </div>
            <div className="grid gap-2.5">
              {selectedProtocols.map((protocol) => {
                const Icon = protocolIcon(protocol.id)
                const key = gatewayUrlCheckKey(protocol.id)
                const check = fieldChecks[key]
                const value = draft.gatewayUrls[protocol.id] ?? ''
                const preview = fullEndpointPreview(
                  value || gatewayTemplateById(draft.templateId).gatewayBaseUrl,
                  protocol,
                  draft.defaultModel,
                )
                return (
                  <div
                    key={protocol.id}
                    className="grid gap-3 rounded-(--radius-ui-md) border border-border bg-background px-4 py-4 md:grid-cols-[minmax(155px,0.65fr)_minmax(0,1.35fr)]"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-(--radius-ui-sm) border border-(--cf-line-overlay) bg-(--cf-surface-recessed) text-foreground">
                        <Icon className="size-4" />
                      </span>
                      <span className="min-w-0">
                        <strong className="block truncate text-ui-sm font-medium text-foreground">
                          {protocol.title}
                        </strong>
                        <code className="mt-0.5 block truncate font-mono text-ui-xs text-muted-foreground">
                          {protocol.endpointPathTemplate}
                        </code>
                      </span>
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor={`gateway-url-${protocol.id}`}>
                        MimicAI 访问目标网关的根地址
                      </Label>
                      <InputGroup>
                        <InputGroupInput
                          id={`gateway-url-${protocol.id}`}
                          className="font-mono text-ui-xs"
                          value={value}
                          placeholder="例如：http://gateway:8080"
                          onChange={(event) => {
                            const nextValue = event.target.value
                            mutateDraft((current) => ({
                              ...current,
                              gatewayUrls: {
                                ...current.gatewayUrls,
                                [protocol.id]: nextValue,
                              },
                            }), [key, 'apiKey'])
                          }}
                        />
                        <InputGroupAddon align="inline-end">
                          <FieldVerifyButton
                            check={check}
                            label="验证"
                            onClick={() => { void validateGatewayUrl(protocol.id) }}
                          />
                        </InputGroupAddon>
                      </InputGroup>
                      <p className="text-ui-xs leading-5 text-muted-foreground">
                        完整请求入口：
                        <code className="ml-1 break-all font-mono text-ui-xs text-foreground">
                          {preview}
                        </code>
                      </p>
                      <FieldFeedback check={check} />
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 border-t border-border pt-4 text-left"
            onClick={() => setAdvancedOpen((open) => !open)}
            aria-expanded={advancedOpen}
          >
            <span className="flex items-start gap-2.5">
              <SlidersHorizontalIcon className="mt-0.5 size-4 text-muted-foreground" />
              <span>
                <strong className="block text-ui-sm font-medium text-foreground">高级设置</strong>
                <span className="mt-0.5 block text-ui-xs text-muted-foreground">
                  默认测试模型与网关说明
                </span>
              </span>
            </span>
            <span className="flex items-center gap-2 text-ui-xs text-muted-foreground">
              {advancedOpen ? '收起' : '可选'}
              {advancedOpen
                ? <ChevronUpIcon className="size-4" />
                : <ChevronDownIcon className="size-4" />}
            </span>
          </button>

          {advancedOpen ? (
            <div className="grid gap-4 pt-1 md:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="gateway-default-model">默认测试模型</Label>
                <InputGroup>
                  <InputGroupInput
                    id="gateway-default-model"
                    className="font-mono text-ui-xs"
                    value={draft.defaultModel}
                    onChange={(event) => {
                      const value = event.target.value
                      mutateDraft((current) => ({ ...current, defaultModel: value }), [
                        'defaultModel',
                        'apiKey',
                      ])
                    }}
                  />
                  <InputGroupAddon align="inline-end">
                    <FieldVerifyButton
                      check={modelCheck}
                      label="检查"
                      onClick={validateDefaultModel}
                    />
                  </InputGroupAddon>
                </InputGroup>
                <FieldFeedback
                  check={modelCheck}
                  idleText="用于生成 Gemini 等包含模型名的协议路径。"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="gateway-description">网关说明</Label>
                <InputGroup>
                  <InputGroupTextarea
                    id="gateway-description"
                    rows={3}
                    className="min-h-20 resize-none"
                    maxLength={500}
                    value={draft.description}
                    placeholder="可选，说明网关所在环境或用途"
                    onChange={(event) => {
                      const value = event.target.value
                      mutateDraft((current) => ({ ...current, description: value }))
                    }}
                  />
                </InputGroup>
                <p className="text-ui-xs leading-5 text-muted-foreground">
                  最多 500 字，仅用于控制台识别。
                </p>
              </div>
            </div>
          ) : null}
        </div>
      </>
    )
  }

  function renderTopologyPanel() {
    if (draft === null) return null
    const wireToMimicaiDone = draft.acknowledged || step >= 2 || isVerified
    const wireToMimicaiActive = step === 1 && !wireToMimicaiDone
    const wireToGatewayDone = isVerified
    const wireToGatewayActive = step === 2 && !isVerified
    const gatewayDone = draft.acknowledged || step >= 2 || isVerified
    const gatewayActive = step === 1 && !gatewayDone
    const mimicaiActive = step === 2 && !isVerified

    return (
      <SurfaceCard
        title="双向链路"
        description="两段配置都完成后，才能形成测试闭环。"
        actions={isVerified
          ? <StatusText tone="success" size="xs">已验证</StatusText>
          : <StatusText tone="neutral" size="xs">{template.title}</StatusText>}
        bodyClassName="px-4 py-4"
      >
        <div className="grid grid-cols-[86px_minmax(0,1fr)_86px] items-center gap-2">
          <div
            className={[
              'grid min-h-24 place-items-center rounded-(--radius-ui-md) border px-2 py-3 text-center',
              gatewayDone
                ? 'border-(--cf-success)/30 bg-(--cf-success)/8'
                : gatewayActive
                  ? 'border-primary/30 bg-primary/8'
                  : 'border-border bg-(--cf-surface-recessed)/35',
            ].join(' ')}
          >
            <ServerIcon className={gatewayDone
              ? 'size-5 text-(--cf-success)'
              : gatewayActive
                ? 'size-5 text-primary'
                : 'size-5 text-muted-foreground'}
            />
            <strong className="mt-1.5 text-ui-xs text-foreground">目标网关</strong>
            <span className="text-ui-xs text-muted-foreground">
              {gatewayDone ? '上游已配置' : gatewayActive ? '正在配置' : '等待配置'}
            </span>
          </div>

          <div className="grid gap-4 text-center text-ui-xs">
            <div className={wireToMimicaiDone
              ? 'text-(--cf-success)'
              : wireToMimicaiActive ? 'font-medium text-primary' : 'text-muted-foreground'}
            >
              <span className="block">① 转发模型请求</span>
              <span className="mt-1 flex items-center">
                <span className={[
                  'h-px flex-1',
                  wireToMimicaiDone
                    ? 'bg-(--cf-success)'
                    : wireToMimicaiActive
                      ? 'bg-primary'
                      : 'bg-(--cf-line-strong)',
                ].join(' ')} />
                <ArrowRightIcon className="size-3.5 shrink-0" />
              </span>
            </div>
            <div className={wireToGatewayDone
              ? 'text-(--cf-success)'
              : wireToGatewayActive ? 'font-medium text-primary' : 'text-muted-foreground'}
            >
              <span className="flex items-center">
                <ArrowLeftIcon className="size-3.5 shrink-0" />
                <span className={[
                  'h-px flex-1',
                  wireToGatewayDone
                    ? 'bg-(--cf-success)'
                    : wireToGatewayActive
                      ? 'bg-primary'
                      : 'bg-(--cf-line-strong)',
                ].join(' ')} />
              </span>
              <span className="mt-1 block">② 发起测试请求</span>
            </div>
          </div>

          <div
            className={[
              'grid min-h-24 place-items-center rounded-(--radius-ui-md) border px-2 py-3 text-center',
              isVerified
                ? 'border-(--cf-success)/30 bg-(--cf-success)/8'
                : mimicaiActive
                  ? 'border-primary/30 bg-primary/8'
                  : 'border-border bg-(--cf-surface-recessed)/35',
            ].join(' ')}
          >
            <ActivityIcon className={isVerified
              ? 'size-5 text-(--cf-success)'
              : mimicaiActive
                ? 'size-5 text-primary'
                : 'size-5 text-muted-foreground'}
            />
            <strong className="mt-1.5 text-ui-xs text-foreground">MimicAI</strong>
            <span className="text-ui-xs text-muted-foreground">
              {isVerified ? '闭环已通过' : step >= 2 ? '已登记入口' : '模拟上游'}
            </span>
          </div>
        </div>

        <div className="mt-3 grid gap-2 border-t border-border pt-3">
          <div className="rounded-(--radius-ui-sm) border border-border bg-(--cf-surface-recessed)/35 px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-ui-xs font-medium text-muted-foreground">
              <ArrowRightIcon className="size-3" />
              目标网关 → MimicAI
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <code className="min-w-0 truncate font-mono text-ui-xs text-foreground">
                {draft.mimicaiBaseUrl || '等待填写'}
              </code>
              <CopyButton
                value={draft.mimicaiBaseUrl}
                iconOnly
                size="icon-xs"
                variant="ghost"
                className="shrink-0"
              />
            </div>
          </div>
          <div className="rounded-(--radius-ui-sm) border border-border bg-(--cf-surface-recessed)/35 px-2.5 py-2">
            <div className="flex items-center gap-1.5 text-ui-xs font-medium text-muted-foreground">
              <ArrowLeftIcon className="size-3" />
              MimicAI → 目标网关
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <code className="min-w-0 truncate font-mono text-ui-xs text-foreground">
                {firstGatewayUrl || '等待填写'}
              </code>
              <CopyButton
                value={firstGatewayUrl}
                iconOnly
                size="icon-xs"
                variant="ghost"
                className="shrink-0"
              />
            </div>
          </div>
        </div>
      </SurfaceCard>
    )
  }

  function renderChecklistPanel() {
    if (draft === null) return null
    const checks = [
      {
        label: '已在目标网关填入 MimicAI 上游地址',
        done: draft.acknowledged || step >= 2 || isVerified,
      },
      {
        label: '已在 MimicAI 登记网关入口与 API Key',
        done: step >= 2,
      },
      {
        label: '完整闭环测试通过',
        done: isVerified,
      },
    ]

    let statusText = '尚未验证，可随时测试当前配置。'
    if (verification.status === 'testing') statusText = '正在检查当前两段接线。'
    if (verification.status === 'passed') statusText = '当前配置已通过完整闭环验证。'
    if (verification.status === 'failed') statusText = '最近一次验证未通过，可查看具体原因。'
    if (verification.status === 'stale') statusText = '配置已变化，上一次验证结果已失效。'

    return (
      <SurfaceCard title="接入完成条件" bodyClassName="px-4 py-4">
        <div className="grid gap-2.5">
          {checks.map((item) => (
            <div key={item.label} className="flex items-start gap-2 text-ui-xs leading-5">
              {item.done
                ? <CircleCheckIcon className="mt-0.5 size-3.5 shrink-0 text-(--cf-success)" />
                : <CircleIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
              <span className={item.done ? 'text-foreground' : 'text-muted-foreground'}>
                {item.label}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-2.5 border-t border-border pt-3.5">
          <div className="flex items-start gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-full border border-border bg-(--cf-surface-recessed)">
              <VerifyIcon className={`size-3.5 ${verification.status === 'testing' ? 'animate-spin' : ''}`} />
            </span>
            <span className="min-w-0">
              <strong className="block text-ui-xs font-medium text-foreground">
                {verificationInfo.label}
              </strong>
              <span className="mt-0.5 block text-ui-xs leading-5 text-muted-foreground">
                {statusText}
              </span>
            </span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setVerificationOpen(true)}
          >
            <ShieldCheckIcon />
            {isVerified ? '查看验证结果' : '验证当前配置'}
          </Button>
        </div>
      </SurfaceCard>
    )
  }

  const toolbar = (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => navigate({ to: '/gateways' })}
      >
        <ArrowLeftIcon />
        返回列表
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={verificationInfo.buttonClassName}
        disabled={saving}
        onClick={() => setVerificationOpen(true)}
      >
        <VerifyIcon className={verification.status === 'testing' ? 'animate-spin' : undefined} />
        {verificationInfo.label}
      </Button>
    </div>
  )

  if (loadError !== null) {
    return (
      <ManageContent
        title={isEditing ? '编辑网关接入' : '接入目标网关'}
        description="完成目标网关与 MimicAI 的双向接线，并随时验证完整闭环。"
        toolbar={toolbar}
        antiAutoFill
      >
        <ErrorDetails
          error={gateways.error}
          title="目标网关加载失败"
          action={(
            <Button
              variant="outline"
              size="sm"
              onClick={() => { void mimicaiService.loadGateways().catch(() => {}) }}
            >
              重试
            </Button>
          )}
        />
      </ManageContent>
    )
  }

  if (isEditing && editingGateway?.builtIn === true) {
    return (
      <ManageContent
        title="编辑网关接入"
        description="完成目标网关与 MimicAI 的双向接线，并随时验证完整闭环。"
        toolbar={toolbar}
      >
        <Alert variant="muted">
          <CircleAlertIcon />
          <AlertTitle>内置网关不可编辑</AlertTitle>
          <AlertDescription>
            MimicAI 内置自测网关由系统维护，不能修改地址、协议或 API Key。
          </AlertDescription>
        </Alert>
      </ManageContent>
    )
  }

  if (gateways.loaded && props.gatewayId !== undefined && editingGateway === null) {
    return (
      <ManageContent
        title="编辑网关接入"
        description="完成目标网关与 MimicAI 的双向接线，并随时验证完整闭环。"
        toolbar={toolbar}
      >
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>目标网关不存在</AlertTitle>
          <AlertDescription>该网关可能已经被删除，请返回列表重新选择。</AlertDescription>
        </Alert>
      </ManageContent>
    )
  }

  if (draft === null) {
    return (
      <ManageContent
        title={isEditing ? '编辑网关接入' : '接入目标网关'}
        description="完成目标网关与 MimicAI 的双向接线，并随时验证完整闭环。"
        toolbar={toolbar}
      >
        <LoadingState
          title="正在加载网关接入配置"
          description="读取协议入口、网关配置与已保存的连接信息。"
        />
      </ManageContent>
    )
  }

  const completedSteps = Array.from({ length: step }, (_, index) => index)
  if (isVerified && !completedSteps.includes(2)) completedSteps.push(2)

  return (
    <ManageContent
      title={isEditing ? '编辑网关接入' : '接入目标网关'}
      description="MimicAI 会作为目标网关的模拟 AI 上游。只需把两端的地址互相填对，再验证一次完整闭环。"
      toolbar={toolbar}
      antiAutoFill
    >
      <div className="space-y-3.5">
        <SurfaceCard bare padding="compact">
          <Step
            aria-label="网关接入步骤"
            className={STEP_CLASS_NAME}
            steps={STEPS}
            current={step}
            completed={completedSteps}
            onSelect={(index) => selectStep(index as 0 | 1 | 2)}
          />
        </SurfaceCard>

        <div className="grid items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_340px]">
          <SurfaceCard bare padding="none" className="overflow-hidden">
            {saveError === null ? null : (
              <div className="px-5 pt-4">
                <Alert variant="destructive">
                  <CircleAlertIcon />
                  <AlertTitle>暂时无法继续</AlertTitle>
                  <AlertDescription>{saveError}</AlertDescription>
                </Alert>
              </div>
            )}

            {renderStepContent()}

            <footer className="flex flex-col gap-3 border-t border-(--cf-line-overlay) bg-(--cf-surface-recessed)/35 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-center gap-1.5 text-ui-xs text-muted-foreground">
                {step === 0 ? (
                  <>
                    <InfoIcon className="size-3.5" />
                    两段地址会自动带入后续步骤，也可以再单独修改。
                  </>
                ) : step === 1 ? (
                  <>
                    <InfoIcon className="size-3.5" />
                    操作位置：目标网关管理后台
                  </>
                ) : (
                  <>
                    <KeyRoundIcon className="size-3.5" />
                    API Key 只写不读，后续请求由服务端加密调用。
                  </>
                )}
              </span>

              <div className="flex flex-wrap items-center justify-end gap-2">
                {step === 0 ? (
                  <Button type="button" onClick={() => selectStep(1)}>
                    下一步：配置目标网关
                    <ArrowRightIcon />
                  </Button>
                ) : step === 1 ? (
                  <>
                    <Button type="button" variant="ghost" onClick={() => setStep(0)}>
                      <ArrowLeftIcon />
                      上一步
                    </Button>
                    <Button type="button" onClick={() => selectStep(2)}>
                      下一步：登记目标网关
                      <ArrowRightIcon />
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" variant="ghost" onClick={() => setStep(1)}>
                      <ArrowLeftIcon />
                      上一步
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setVerificationOpen(true)}
                    >
                      <ShieldCheckIcon />
                      验证当前配置
                    </Button>
                    <Button
                      type="button"
                      disabled={saving}
                      onClick={() => { void saveGateway() }}
                    >
                      {saving ? (
                        <>
                          <LoaderCircleIcon className="animate-spin" />
                          正在保存…
                        </>
                      ) : (
                        <>
                          {isVerified ? (isEditing ? '保存修改' : '完成接入') : '验证并完成'}
                          {isVerified ? <CheckIcon /> : <ArrowRightIcon />}
                        </>
                      )}
                    </Button>
                  </>
                )}
              </div>
            </footer>
          </SurfaceCard>

          <aside className="grid gap-3.5 xl:sticky xl:top-4">
            {renderTopologyPanel()}
            {renderChecklistPanel()}
          </aside>
        </div>
      </div>

      <GatewayVerificationSheet
        open={verificationOpen}
        onOpenChange={setVerificationOpen}
        verification={verification}
        gatewayName={draft.name}
        templateTitle={template.title}
        protocolTitles={selectedProtocols.map((protocol) => protocol.title)}
        acknowledged={draft.acknowledged}
        canFinish={step === 2}
        onRun={() => { void runVerification() }}
        onFinish={() => { void saveGateway() }}
        onContinueRegister={() => {
          setDraft((current) => current === null ? current : { ...current, acknowledged: true })
          setVerificationOpen(false)
          setStep(2)
        }}
      />
    </ManageContent>
  )
}

export function GatewayOnboardingPage() {
  return <GatewayEditor />
}

export function GatewayEditPage(
  props: WebRouteComponentProps<'gateways/:gatewayId/edit', DefaultSearch>,
) {
  return <GatewayEditor gatewayId={props.params.gatewayId} />
}
