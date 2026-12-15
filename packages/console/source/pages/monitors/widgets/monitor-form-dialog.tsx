import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useForm } from 'react-hook-form'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'

import { LoadingButton } from '@taicode/common-web/components/loading-button'
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  Input,
  Label,
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
  Progress,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'
import { mergeClassNames } from '@taicode/common-web/utils/merge-class-names'

import {
  cassetteRequestPath,
  composeRequestUrl,
  gatewayDefaultProtocol,
  parseProtocolConfig,
  protocolDefaultPath,
  validateInteger,
  validateProtocolConfig,
} from '@root/base/execution-form'
import { formatBytes, formatDate, formatDuration, formatMs, formatSpeed } from '@root/format'

import type {
  CassetteSummary,
  CreateMonitorInput,
  DatasetProtocol,
  GatewayView,
  MonitorView,
  TimingProfile,
  UpdateMonitorInput,
} from '@root/services/mimicai'

export interface MonitorFormValues {
  readonly name: string
  readonly description: string
  readonly gatewayId: string
  readonly protocol: string
  readonly protocolConfig: string
  readonly model: string
  readonly path: string
  readonly prompt: string
  readonly cassetteName: string
  readonly profileName: string
  readonly expectedLatencyMs: string
  readonly expectedGenerationSpeed: string
  readonly intervalMs: string
  readonly windowDays: string
  readonly timeoutMs: string
  readonly baselineRequests: string
  readonly baselineRefreshSamples: string
  readonly streaming: boolean
  readonly enabled: boolean
}

export interface MonitorSubmitPayload {
  readonly create: CreateMonitorInput
  readonly update: UpdateMonitorInput
}

const EMPTY_MONITOR: MonitorFormValues = {
  name: '',
  description: '',
  gatewayId: '',
  protocol: 'openai-chat',
  protocolConfig: '{}',
  model: 'mimicai-demo',
  path: '/v1/chat/completions',
  prompt: '',
  cassetteName: '',
  profileName: '',
  expectedLatencyMs: '800',
  expectedGenerationSpeed: '40',
  intervalMs: '60000',
  windowDays: '7',
  timeoutMs: '120000',
  baselineRequests: '3',
  baselineRefreshSamples: '100',
  streaming: true,
  enabled: true,
}

const MONITOR_STEPS = [
  {
    key: 'basic',
    label: '基础',
    title: '监控基础信息',
    description: '为持续监控命名并说明适用环境，便于在列表和趋势页中快速识别。',
  },
  {
    key: 'gateway',
    label: '网关',
    title: '目标网关与请求',
    description: '选择已有网关及其已配置的协议入口，设置模型、路径与响应方式。',
  },
  {
    key: 'request',
    label: '请求',
    title: '请求内容与期望指标',
    description: '选择测试数据或通用 Prompt，并设定 MimicAI 要模拟的延迟与生成速度。',
  },
  {
    key: 'cadence',
    label: '节奏',
    title: '采样节奏与基线',
    description: '设置均匀采样间隔、滚动统计窗口和基础延迟刷新策略。',
  },
] as const

const STEP_FIELDS: readonly (readonly (keyof MonitorFormValues)[])[] = [
  ['name', 'description'],
  ['gatewayId', 'protocol', 'protocolConfig', 'model', 'path', 'streaming'],
  ['cassetteName', 'prompt', 'profileName', 'expectedLatencyMs', 'expectedGenerationSpeed'],
  [
    'intervalMs',
    'windowDays',
    'timeoutMs',
    'baselineRequests',
    'baselineRefreshSamples',
    'enabled',
  ],
]

interface MonitorFormDialogProps {
  readonly open: boolean
  readonly monitor: MonitorView | null
  readonly gateways: readonly GatewayView[]
  readonly cassettes: readonly CassetteSummary[]
  readonly profiles: readonly TimingProfile[]
  readonly protocols: readonly DatasetProtocol[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: MonitorSubmitPayload) => Promise<void>
  readonly onManageGateways: () => void
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function toFormValues(monitor: MonitorView): MonitorFormValues {
  return {
    name: monitor.name,
    description: monitor.description ?? '',
    gatewayId: monitor.gatewayId,
    protocol: monitor.protocol,
    protocolConfig: JSON.stringify(monitor.protocolConfig ?? {}, null, 2),
    model: monitor.model,
    path: monitor.path,
    prompt: monitor.prompt ?? '',
    cassetteName: monitor.cassetteName ?? '',
    profileName: monitor.profileName ?? '',
    expectedLatencyMs: String(monitor.expectedLatencyMs),
    expectedGenerationSpeed: String(monitor.expectedGenerationSpeed),
    intervalMs: String(monitor.intervalMs),
    windowDays: String(monitor.windowDays),
    timeoutMs: String(monitor.timeoutMs),
    baselineRequests: String(monitor.baselineRequests),
    baselineRefreshSamples: String(monitor.baselineRefreshSamples),
    streaming: monitor.streaming,
    enabled: monitor.enabled,
  }
}

function buildMonitorBody(form: MonitorFormValues): MonitorSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('监控名称不能为空')

  const gatewayId = form.gatewayId.trim()
  if (gatewayId === '') throw new Error('请选择已有目标网关')

  const model = form.model.trim()
  if (model === '') throw new Error('模型不能为空')

  const protocol = form.protocol.trim()
  if (protocol === '') throw new Error('协议不能为空')
  const protocolConfig = parseProtocolConfig(form.protocolConfig)

  const path = form.path.trim()
  if (path === '') throw new Error('请求路径不能为空')

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const expectedLatencyMs = parseInteger(form.expectedLatencyMs, '期望延迟', 0, 600_000)
  const intervalMs = parseInteger(form.intervalMs, '采样间隔', 1000, 86_400_000)
  const windowDays = parseInteger(form.windowDays, '统计窗口', 1, 365)
  const timeoutMs = parseInteger(form.timeoutMs, '超时', 1000, 600_000)
  const baselineRequests = parseInteger(form.baselineRequests, '基线探测次数', 0, 100)
  const baselineRefreshSamples = parseInteger(
    form.baselineRefreshSamples,
    '基线刷新样本数',
    1,
    10_000,
  )

  const expectedGenerationSpeed = Number(form.expectedGenerationSpeed)
  if (
    !Number.isFinite(expectedGenerationSpeed)
    || expectedGenerationSpeed <= 0
    || expectedGenerationSpeed > 100_000
  ) {
    throw new Error('期望生成速度必须是大于 0 且不超过 100000 的数字')
  }

  const description = form.description.trim()
  const prompt = form.prompt.trim()
  const cassetteName = form.cassetteName.trim()
  const profileName = form.profileName.trim()

  const common = {
    name,
    gatewayId,
    protocol,
    protocolConfig,
    model,
    path,
    streaming: form.streaming,
    expectedLatencyMs,
    expectedGenerationSpeed,
    intervalMs,
    windowDays,
    timeoutMs,
    baselineRequests,
    baselineRefreshSamples,
    enabled: form.enabled,
  }

  return {
    create: {
      ...common,
      ...(description === '' ? {} : { description }),
      ...(prompt === '' ? {} : { prompt }),
      ...(cassetteName === '' ? {} : { cassetteName }),
      ...(profileName === '' ? {} : { profileName }),
    },
    update: {
      ...common,
      description,
      prompt,
      cassetteName,
      profileName,
    },
  }
}

function formatInterval(value: string): string {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return '未设置'
  return formatDuration(parsed)
}

export function MonitorFormDialog(props: MonitorFormDialogProps) {
  const {
    open,
    monitor,
    gateways,
    cassettes,
    profiles,
    protocols,
    saving,
    onOpenChange,
    onSubmit,
    onManageGateways,
  } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [step, setStep] = useState(0)
  const form = useForm<MonitorFormValues>({ defaultValues: EMPTY_MONITOR })
  // 详情轮询会替换 monitor 对象；只在弹窗打开或切换编辑目标时初始化一次。
  const initializationKey = useRef<string | null>(null)
  const modelField = form.register('model', {
    validate: (value) => value.trim() !== '' || '模型不能为空',
  })

  useEffect(() => {
    if (!open) {
      initializationKey.current = null
      return
    }
    const nextKey = monitor === null
      ? `create:${gateways.length}:${protocols.length}`
      : `edit:${monitor.id}`
    if (initializationKey.current === nextKey) return
    initializationKey.current = nextKey
    setSubmitError(null)
    setStep(0)
    if (monitor !== null) {
      form.reset(toFormValues(monitor))
      return
    }
    const initialGateway = gateways[0]
    const initialProtocol = gatewayDefaultProtocol(
      initialGateway,
      protocols[0]?.id ?? EMPTY_MONITOR.protocol,
    )
    const descriptor = protocols.find((item) => item.id === initialProtocol)
    form.reset({
      ...EMPTY_MONITOR,
      gatewayId: initialGateway?.id ?? '',
      protocol: initialProtocol,
      path: protocolDefaultPath(descriptor, EMPTY_MONITOR.model, EMPTY_MONITOR.streaming),
    })
  }, [form, gateways, monitor, open, protocols])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = monitor !== null
  const lastStep = MONITOR_STEPS.length - 1
  const currentStep = MONITOR_STEPS[step] ?? MONITOR_STEPS[0]
  const gatewayId = values.gatewayId
  const protocol = values.protocol
  const cassetteName = values.cassetteName
  const profileName = values.profileName
  const streaming = values.streaming
  const enabled = values.enabled
  const selectedGateway = gateways.find((item) => item.id === gatewayId)
  const selectedProtocol = protocols.find((item) => item.id === protocol)
  const endpointProtocols = selectedGateway?.endpoints.map((endpoint) => endpoint.protocol) ?? []
  const availableProtocols = selectedGateway === undefined
    ? []
    : protocols.filter((item) => endpointProtocols.includes(item.id))
  const compatibleCassettes = selectedGateway === undefined
    ? cassettes
    : cassettes.filter((item) => endpointProtocols.includes(item.protocol))
  const selectedEndpoint = selectedGateway?.endpoints.find((endpoint) => endpoint.protocol === protocol)
  const missingGateway = gatewayId !== '' && selectedGateway === undefined
  const missingCassette = cassetteName !== ''
    && !compatibleCassettes.some((item) => item.name === cassetteName)
  const missingProfile = profileName !== ''
    && !profiles.some((item) => item.name === profileName)
  const selectedCassette = compatibleCassettes.find((item) => item.name === cassetteName)
  const selectedProfile = profiles.find((item) => item.name === profileName)
  const cassetteGroups = [...compatibleCassettes.reduce((groups, item) => {
    const existing = groups.get(item.protocol) ?? []
    existing.push(item)
    groups.set(item.protocol, existing)
    return groups
  }, new Map<string, CassetteSummary[]>())].sort(([left], [right]) => left.localeCompare(right))

  const changeProfile = (value: string) => {
    const selected = profiles.find((item) => item.name === value)
    form.setValue('profileName', value, { shouldDirty: true, shouldValidate: true })
    if (selected !== undefined) {
      form.setValue('expectedLatencyMs', String(selected.latencyMs), { shouldDirty: true, shouldValidate: true })
      form.setValue('expectedGenerationSpeed', String(selected.generationSpeed), { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeProtocol = (value: string) => {
    const nextProtocol = protocols.find((item) => item.id === value)
    form.setValue('protocol', value, { shouldDirty: true, shouldValidate: true })
    form.setValue('path', protocolDefaultPath(nextProtocol, form.getValues('model'), streaming), {
      shouldDirty: true,
      shouldValidate: true,
    })
    if (selectedCassette !== undefined && selectedCassette.protocol !== value) {
      form.setValue('cassetteName', '', { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeGateway = (value: string) => {
    form.setValue('gatewayId', value, { shouldDirty: true, shouldValidate: true })
    const nextGateway = gateways.find((item) => item.id === value)
    if (nextGateway === undefined) return
    const currentProtocol = form.getValues('protocol')
    const compatible = nextGateway.endpoints.some((endpoint) => endpoint.protocol === currentProtocol)
    if (!compatible) {
      changeProtocol(gatewayDefaultProtocol(nextGateway, currentProtocol))
    } else if (
      selectedCassette !== undefined
      && !nextGateway.endpoints.some((endpoint) => endpoint.protocol === selectedCassette.protocol)
    ) {
      form.setValue('cassetteName', '', { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeModel = (value: string) => {
    form.setValue('model', value, { shouldDirty: true, shouldValidate: true })
    if (protocol === 'google-gemini') {
      form.setValue('path', protocolDefaultPath(selectedProtocol, value, streaming), {
        shouldDirty: true,
        shouldValidate: true,
      })
    }
  }

  const changeStreaming = (checked: boolean) => {
    form.setValue('streaming', checked, { shouldDirty: true, shouldValidate: true })
    if (protocol === 'google-gemini') {
      form.setValue('path', protocolDefaultPath(selectedProtocol, form.getValues('model'), checked), {
        shouldDirty: true,
        shouldValidate: true,
      })
    }
  }

  const changeCassette = (value: string) => {
    form.setValue('cassetteName', value, { shouldDirty: true, shouldValidate: true })
    if (value === '') return
    const selected = cassettes.find((item) => item.name === value)
    if (selected === undefined) return
    form.setValue('protocol', selected.protocol, { shouldDirty: true, shouldValidate: true })
    const model = selected.models[0]
    if (model !== undefined) {
      form.setValue('model', model, { shouldDirty: true, shouldValidate: true })
    }
    if (selected.requestPath !== null) {
      form.setValue(
        'path',
        cassetteRequestPath(selected.requestPath, selected.protocol, streaming),
        { shouldDirty: true, shouldValidate: true },
      )
    }
  }

  function openStep(index: number) {
    if (index < 0 || index > lastStep) return
    setSubmitError(null)
    setStep(index)
  }

  async function goNext() {
    const valid = await form.trigger([...STEP_FIELDS[step]], { shouldFocus: true })
    if (!valid) return
    openStep(step + 1)
  }

  function goBack() {
    if (step === 0) return
    setSubmitError(null)
    setStep(step - 1)
  }

  async function submitForm() {
    setSubmitError(null)
    const valid = await form.trigger()
    if (!valid) {
      const firstInvalidStep = STEP_FIELDS.findIndex((fields) => (
        fields.some((field) => form.getFieldState(field).invalid)
      ))
      if (firstInvalidStep >= 0) {
        setStep(firstInvalidStep)
        window.setTimeout(() => {
          void form.trigger([...STEP_FIELDS[firstInvalidStep]], { shouldFocus: true })
        }, 0)
      }
      return
    }

    try {
      await onSubmit(buildMonitorBody(form.getValues()))
    } catch (cause) {
      setSubmitError(errorMessage(cause))
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step < lastStep) {
      void goNext()
      return
    }
    void submitForm()
  }

  const formId = 'mimicai-monitor-form'
  const requestUrl = composeRequestUrl(selectedEndpoint?.baseUrl ?? '', values.path)
  const apiKeySummary = selectedGateway === undefined
    ? '请选择目标网关'
    : selectedGateway.apiKeySet
      ? '网关已加密配置 API Key'
      : '网关未配置 API Key'
  const baselineDisabled = Number(values.baselineRequests) === 0

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="h-[min(88dvh,54rem)] sm:max-w-(--dialog-width-2xl)">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{editing ? '编辑实时监控' : '新建实时监控'}</DialogTitle>
          <DialogDescription>
            按固定间隔持续向目标网关发送均匀请求，并按最近 n 天滚动统计延迟、生成速度与吞吐速度。
          </DialogDescription>
        </DialogHeader>

        <nav
          aria-label="实时监控配置步骤"
          className="shrink-0 border-b border-border bg-(--cf-surface-recessed)/35 px-4 pt-3.5 pb-3 sm:px-5"
        >
          <ol className="grid grid-cols-4 gap-1 sm:gap-2">
            {MONITOR_STEPS.map((item, index) => {
              const active = index === step
              const complete = index < step
              return (
                <li key={item.key} className="min-w-0">
                  <button
                    type="button"
                    aria-current={active ? 'step' : undefined}
                    aria-label={`第 ${index + 1} 步：${item.title}`}
                    className={mergeClassNames(
                      'flex h-8 w-full min-w-0 items-center gap-1.5 rounded-(--radius-ui-md) px-1 text-left transition-colors sm:gap-2 sm:px-2',
                      'cursor-pointer hover:bg-background/70',
                      active ? 'bg-background shadow-[0_0_0_1px_var(--cf-line-overlay)]' : undefined,
                    )}
                    onClick={() => openStep(index)}
                  >
                    <span
                      className={mergeClassNames(
                        'flex size-5 shrink-0 items-center justify-center rounded-full border text-[0.6875rem] font-semibold transition-colors sm:size-6 sm:text-ui-2xs',
                        active
                          ? 'border-transparent bg-(--cf-primary-fill) text-primary-foreground'
                          : complete
                            ? 'border-transparent bg-muted text-foreground'
                            : 'border-border bg-transparent text-muted-foreground',
                      )}
                    >
                      {complete ? <CheckIcon className="size-3.5" /> : index + 1}
                    </span>
                    <span
                      className={mergeClassNames(
                        'min-w-0 truncate text-ui-xs font-medium',
                        active ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {item.label}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          <Progress
            value={((step + 1) / MONITOR_STEPS.length) * 100}
            className="mt-3 h-1"
            aria-label={`已完成第 ${step + 1} 步，共 ${MONITOR_STEPS.length} 步`}
          />
        </nav>

        <DialogBody className="flex min-h-0 flex-col overflow-hidden p-0">
          <form id={formId} className="flex h-full min-h-0 flex-col" onSubmit={handleFormSubmit}>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {submitError === null ? null : (
                <Alert variant="destructive" className="mb-4">
                  <AlertDescription>{submitError}</AlertDescription>
                </Alert>
              )}
              {!editing && gateways.length === 0 ? (
                <Alert variant="muted" className="mb-4">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    <span>还没有可用的目标网关。请先创建网关及协议入口，再配置实时监控。</span>
                    <Button type="button" variant="outline" size="sm" onClick={onManageGateways}>
                      前往网关管理
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="mb-5">
                <h3 className="text-base font-semibold text-foreground">{currentStep.title}</h3>
                <p className="mt-1 text-ui-sm text-muted-foreground">{currentStep.description}</p>
              </div>

              <div className={step === 0 ? 'space-y-4' : 'hidden'}>
                <Field data-invalid={errors.name !== undefined}>
                  <Label htmlFor="monitor-name">监控名称</Label>
                  <Input
                    id="monitor-name"
                    autoComplete="off"
                    maxLength={120}
                    placeholder="例如：HK 网关持续观测"
                    aria-invalid={errors.name !== undefined}
                    {...form.register('name', {
                      validate: (value) => value.trim() !== '' || '监控名称不能为空',
                    })}
                  />
                  <FieldError errors={[errors.name]} />
                </Field>

                <Field data-invalid={errors.description !== undefined}>
                  <Label htmlFor="monitor-description">描述</Label>
                  <Textarea
                    id="monitor-description"
                    rows={4}
                    maxLength={500}
                    className="min-h-24 resize-none"
                    placeholder="可选，说明监控的目标环境或观测目的"
                    {...form.register('description')}
                  />
                  <p className="text-ui-2xs text-muted-foreground">最多 500 字，不影响采样执行。</p>
                  <FieldError errors={[errors.description]} />
                </Field>
              </div>

              <div className={step === 1 ? 'space-y-4' : 'hidden'}>
                <Field data-invalid={errors.gatewayId !== undefined}>
                  <Label htmlFor="monitor-target">目标网关</Label>
                  <NativeSelect
                    id="monitor-target"
                    value={gatewayId}
                    disabled={gateways.length === 0}
                    aria-invalid={errors.gatewayId !== undefined}
                    onChange={(event) => changeGateway(event.target.value)}
                  >
                    <NativeSelectOption value="">
                      {gateways.length === 0 ? '暂无可用网关' : '请选择目标网关'}
                    </NativeSelectOption>
                    {missingGateway ? (
                      <NativeSelectOption value={gatewayId}>{gatewayId}（不可用）</NativeSelectOption>
                    ) : null}
                    {gateways.map((item) => (
                      <NativeSelectOption key={item.id} value={item.id}>
                        {item.name}{item.builtIn ? ' · 内置' : ''}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <p className="text-ui-2xs text-muted-foreground">
                    监控只能选择网关管理中已存在并配置了对应协议入口的网关。
                  </p>
                  <FieldError errors={[errors.gatewayId]} />
                </Field>

                <Field>
                  <Label>网关鉴权</Label>
                  <div className="flex h-(--control-md) items-center rounded-(--radius-ui-md) border border-border bg-muted/35 px-3 text-ui-sm text-muted-foreground">
                    {apiKeySummary}
                  </div>
                  <p className="text-ui-2xs text-muted-foreground">
                    API Key 仅加密保存在网关管理中，不会在监控配置或任何查询接口中回显。
                  </p>
                </Field>

                <Field data-invalid={errors.protocol !== undefined}>
                  <Label htmlFor="monitor-protocol">协议</Label>
                  <NativeSelect
                    id="monitor-protocol"
                    value={protocol}
                    aria-label="协议"
                    onChange={(event) => changeProtocol(event.target.value)}
                  >
                    {availableProtocols.length === 0 ? (
                      <NativeSelectOption value="">
                        {selectedGateway === undefined ? '请先选择网关' : '该网关未配置可用协议'}
                      </NativeSelectOption>
                    ) : null}
                    {availableProtocols.map((item) => (
                      <NativeSelectOption key={item.id} value={item.id}>
                        {item.title}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <p className="text-ui-2xs text-muted-foreground">
                    {selectedProtocol?.description ?? '选择监控使用的 AI 请求协议。'}
                  </p>
                  {selectedProtocol === undefined ? null : (
                    <p className="font-mono text-ui-2xs text-muted-foreground">
                      入口：{selectedProtocol.requestPaths.join('、') || '由请求路径决定'}
                    </p>
                  )}
                  <FieldError errors={[errors.protocol]} />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.model !== undefined}>
                    <Label htmlFor="monitor-model">模型</Label>
                    <Input
                      id="monitor-model"
                      autoComplete="off"
                      maxLength={200}
                      placeholder="mimicai-demo"
                      aria-invalid={errors.model !== undefined}
                      {...modelField}
                      onChange={(event) => {
                        void modelField.onChange(event)
                        changeModel(event.target.value)
                      }}
                    />
                    <FieldError errors={[errors.model]} />
                  </Field>

                  <Field data-invalid={errors.path !== undefined}>
                    <Label htmlFor="monitor-path">请求路径</Label>
                    <Input
                      id="monitor-path"
                      autoComplete="off"
                      maxLength={300}
                      className="font-mono"
                      placeholder="/v1/chat/completions"
                      aria-invalid={errors.path !== undefined}
                      {...form.register('path', {
                        validate: (value) => value.trim() !== '' || '请求路径不能为空',
                      })}
                    />
                    <FieldError errors={[errors.path]} />
                  </Field>
                </div>

                <Field data-invalid={errors.protocolConfig !== undefined}>
                  <Label htmlFor="monitor-protocol-config">协议参数 (JSON)</Label>
                  <Textarea
                    id="monitor-protocol-config"
                    rows={5}
                    maxLength={20_000}
                    className="min-h-28 resize-y font-mono text-ui-xs"
                    placeholder="{}"
                    aria-invalid={errors.protocolConfig !== undefined}
                    {...form.register('protocolConfig', { validate: validateProtocolConfig })}
                  />
                  <p className="text-ui-2xs text-muted-foreground">
                    必须是 JSON 对象，会合并到每次监控请求体中；模型、stream 和录制请求体字段保持优先。
                  </p>
                  <FieldError errors={[errors.protocolConfig]} />
                </Field>

                <Field>
                  <Label>响应方式</Label>
                  <div className="flex h-(--control-md) items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                    <Switch
                      checked={streaming}
                      onCheckedChange={(checked) => changeStreaming(checked === true)}
                      aria-label="流式响应"
                    />
                    <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                      {streaming ? 'SSE 流式，首个响应片段计入延迟' : 'JSON 非流式'}
                    </span>
                  </div>
                  <p className="text-ui-2xs text-muted-foreground">关闭后不会启用 SSE 首段响应解析。</p>
                </Field>

                <Alert variant="muted">
                  <AlertDescription>
                    <div className="mb-1.5 text-ui-2xs font-medium text-muted-foreground">请求预览</div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="outline">POST</Badge>
                      <code className="min-w-0 flex-1 break-all font-mono text-ui-xs text-foreground">{requestUrl}</code>
                      <Badge variant={streaming ? 'info' : 'secondary'}>{streaming ? 'SSE' : 'JSON'}</Badge>
                    </div>
                  </AlertDescription>
                </Alert>
              </div>

              <div className={step === 2 ? 'space-y-4' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <Label htmlFor="monitor-cassette">测试数据</Label>
                    <NativeSelect
                      id="monitor-cassette"
                      value={cassetteName}
                      aria-label="测试数据"
                      onChange={(event) => changeCassette(event.target.value)}
                    >
                      <NativeSelectOption value="">通用 Prompt（协议合成）</NativeSelectOption>
                      {missingCassette ? (
                        <NativeSelectOption value={cassetteName}>{cassetteName}（不可用）</NativeSelectOption>
                      ) : null}
                      {cassetteGroups.map(([groupProtocol, items]) => (
                        <NativeSelectOptGroup key={groupProtocol} label={groupProtocol}>
                          {items.map((item) => (
                            <NativeSelectOption key={item.id} value={item.name}>
                              {item.name} · 请求 {formatBytes(item.requestBytes)} / 响应 {formatBytes(item.responseBytes)}
                            </NativeSelectOption>
                          ))}
                        </NativeSelectOptGroup>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-2xs text-muted-foreground">
                      选择后自动带入模型与协议路径并循环发送录制请求；未选择时按协议构造请求并合成合法响应。
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="monitor-profile">时延预设</Label>
                    <NativeSelect
                      id="monitor-profile"
                      value={profileName}
                      aria-label="时延预设"
                      onChange={(event) => changeProfile(event.target.value)}
                    >
                      <NativeSelectOption value="">自定义</NativeSelectOption>
                      {missingProfile ? (
                        <NativeSelectOption value={profileName}>{profileName}（不可用）</NativeSelectOption>
                      ) : null}
                      {profiles.map((item) => (
                        <NativeSelectOption key={item.id} value={item.name}>
                          {item.name} · {formatMs(item.latencyMs)} / {formatSpeed(item.generationSpeed)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-2xs text-muted-foreground">选择后自动填充期望延迟与生成速度。</p>
                  </Field>
                </div>

                {cassetteName === '' ? (
                  <Field data-invalid={errors.prompt !== undefined}>
                    <Label htmlFor="monitor-prompt">Prompt</Label>
                    <Textarea
                      id="monitor-prompt"
                      rows={4}
                      maxLength={20_000}
                      className="min-h-24 resize-none"
                      placeholder="mimicai monitor"
                      {...form.register('prompt')}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      留空时按所选协议生成一条默认请求，并由 MimicAI 返回合法的合成响应。
                    </p>
                    <FieldError errors={[errors.prompt]} />
                  </Field>
                ) : (
                  <Alert variant="muted">
                    <AlertDescription>
                      {selectedCassette === undefined ? (
                        `当前选择的测试数据「${cassetteName}」不可用，请重新选择。`
                      ) : (
                        <div className="space-y-1.5">
                          <div className="font-medium text-foreground">
                            {selectedCassette.name}
                            <span className="ml-2 font-mono text-ui-2xs text-muted-foreground">
                              v{selectedCassette.version}
                            </span>
                          </div>
                          {selectedCassette.description === null ? null : (
                            <div>{selectedCassette.description}</div>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-ui-2xs">
                            <span>协议 {selectedCassette.protocol}</span>
                            <span>请求 {formatBytes(selectedCassette.requestBytes)}</span>
                            <span>响应 {formatBytes(selectedCassette.responseBytes)}</span>
                            <span>{selectedCassette.entryCount} 条请求</span>
                          </div>
                        </div>
                      )}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.expectedLatencyMs !== undefined}>
                    <Label htmlFor="monitor-expected-latency">期望延迟 (ms)</Label>
                    <Input
                      id="monitor-expected-latency"
                      type="number"
                      min={0}
                      max={600000}
                      step="1"
                      aria-invalid={errors.expectedLatencyMs !== undefined}
                      {...form.register('expectedLatencyMs', {
                        validate: (value) => validateInteger(value, '期望延迟', 0, 600_000),
                      })}
                    />
                    <FieldError errors={[errors.expectedLatencyMs]} />
                  </Field>

                  <Field data-invalid={errors.expectedGenerationSpeed !== undefined}>
                    <Label htmlFor="monitor-expected-generation-speed">期望生成速度 (tok/s)</Label>
                    <Input
                      id="monitor-expected-generation-speed"
                      type="number"
                      min={0.1}
                      max={100000}
                      step="0.1"
                      aria-invalid={errors.expectedGenerationSpeed !== undefined}
                      {...form.register('expectedGenerationSpeed', {
                        validate: (value) => {
                          const parsed = Number(value)
                          return Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
                            ? true
                            : '期望生成速度必须是大于 0 且不超过 100000 的数字'
                        },
                      })}
                    />
                    <FieldError errors={[errors.expectedGenerationSpeed]} />
                  </Field>
                </div>

                {selectedProfile === undefined ? null : (
                  <Alert variant="muted">
                    <AlertDescription>
                      预设「{selectedProfile.name}」：延迟 {formatMs(selectedProfile.latencyMs)}，生成速度{' '}
                      {formatSpeed(selectedProfile.generationSpeed)}，延迟抖动{' '}
                      {selectedProfile.latencyJitter} ms。
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              <div className={step === 3 ? 'space-y-5' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.intervalMs !== undefined}>
                    <Label htmlFor="monitor-interval">采样间隔 (ms)</Label>
                    <Input
                      id="monitor-interval"
                      type="number"
                      min={1000}
                      max={86400000}
                      step={1000}
                      aria-invalid={errors.intervalMs !== undefined}
                      {...form.register('intervalMs', {
                        validate: (value) => validateInteger(value, '采样间隔', 1000, 86_400_000),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      当前 {formatInterval(values.intervalMs)}；监控按均匀时间网格持续发送单请求。
                    </p>
                    <FieldError errors={[errors.intervalMs]} />
                  </Field>

                  <Field data-invalid={errors.windowDays !== undefined}>
                    <Label htmlFor="monitor-window">默认统计窗口 (天)</Label>
                    <Input
                      id="monitor-window"
                      type="number"
                      min={1}
                      max={365}
                      step="1"
                      aria-invalid={errors.windowDays !== undefined}
                      {...form.register('windowDays', {
                        validate: (value) => validateInteger(value, '默认统计窗口', 1, 365),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">详情页仍可在 1、3、7、14、30 天之间切换。</p>
                    <FieldError errors={[errors.windowDays]} />
                  </Field>

                  <Field data-invalid={errors.timeoutMs !== undefined}>
                    <Label htmlFor="monitor-timeout">单次请求超时 (ms)</Label>
                    <Input
                      id="monitor-timeout"
                      type="number"
                      min={1000}
                      max={600000}
                      step={1000}
                      aria-invalid={errors.timeoutMs !== undefined}
                      {...form.register('timeoutMs', {
                        validate: (value) => validateInteger(value, '超时', 1000, 600_000),
                      })}
                    />
                    <FieldError errors={[errors.timeoutMs]} />
                  </Field>

                  <Field data-invalid={errors.baselineRequests !== undefined}>
                    <Label htmlFor="monitor-baseline">基础延迟探测次数</Label>
                    <Input
                      id="monitor-baseline"
                      type="number"
                      min={0}
                      max={100}
                      step="1"
                      aria-invalid={errors.baselineRequests !== undefined}
                      {...form.register('baselineRequests', {
                        validate: (value) => validateInteger(value, '基础延迟探测次数', 0, 100),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      启用监控时先执行一批同协议探测，以本批成功样本 P50 作为基础延迟。
                    </p>
                    <FieldError errors={[errors.baselineRequests]} />
                  </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.baselineRefreshSamples !== undefined}>
                    <Label htmlFor="monitor-baseline-refresh">基线刷新样本数</Label>
                    <Input
                      id="monitor-baseline-refresh"
                      type="number"
                      min={1}
                      max={10000}
                      step="1"
                      disabled={baselineDisabled}
                      aria-invalid={errors.baselineRefreshSamples !== undefined}
                      {...form.register('baselineRefreshSamples', {
                        validate: (value) => validateInteger(value, '基线刷新样本数', 1, 10_000),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      {baselineDisabled
                        ? '未配置基础探测时不会刷新基线。'
                        : `每累计 ${values.baselineRefreshSamples || '-'} 个正式样本刷新一次基础探测批次。`}
                    </p>
                    <FieldError errors={[errors.baselineRefreshSamples]} />
                  </Field>

                  <Field>
                    <Label>监控状态</Label>
                    <div className="flex h-(--control-md) items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                      <Switch
                        checked={enabled}
                        onCheckedChange={(checked) => form.setValue('enabled', checked === true, { shouldDirty: true })}
                        aria-label="启用实时监控"
                      />
                      <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                        {enabled ? '保存后立即按间隔采样' : '保存为停用，可稍后手动启用'}
                      </span>
                    </div>
                    <p className="text-ui-2xs text-muted-foreground">停用后调度器不再发起请求，历史样本会保留到留存期结束。</p>
                  </Field>
                </div>

                <div className="border-t border-border pt-4">
                  <h4 className="mb-3 text-ui-sm font-semibold text-foreground">配置核对</h4>
                  <div className="rounded-(--radius-ui-md) bg-muted/45 px-4 py-3.5">
                    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">监控</dt>
                        <dd className="mt-0.5 break-words text-ui-xs font-medium text-foreground">
                          {values.name.trim() || '未填写'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">目标、协议与模型</dt>
                        <dd className="mt-0.5 break-all font-mono text-ui-xs text-foreground">
                          {requestUrl}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {selectedProtocol?.title ?? values.protocol}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {values.model.trim() || '未填写'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">鉴权与响应</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {apiKeySummary} · {streaming ? 'SSE 流式' : 'JSON 非流式'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">请求内容</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {cassetteName === '' ? '通用 Prompt' : `测试数据 · ${cassetteName}`}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">模拟指标</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {profileName === '' ? '自定义' : `时延预设 · ${profileName}`}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {values.expectedLatencyMs.trim() === '' ? '-' : formatMs(Number(values.expectedLatencyMs))}
                          {' / '}
                          {values.expectedGenerationSpeed.trim() === ''
                            ? '-'
                            : formatSpeed(Number(values.expectedGenerationSpeed))}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">节奏与窗口</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          每 {formatInterval(values.intervalMs)} · 最近 {values.windowDays || '-'} 天 · 超时{' '}
                          {values.timeoutMs || '-'} ms
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">基础延迟探测</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {baselineDisabled
                            ? '不执行基础探测'
                            : `${values.baselineRequests} 次 · 每 ${values.baselineRefreshSamples} 个正式样本刷新`}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">当前状态</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {enabled ? '保存后立即启用' : '保存后保持停用'}
                          {editing && monitor.lastSampleTime !== null
                            ? ` · 最近采样 ${formatDate(monitor.lastSampleTime)}`
                            : ''}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter className="border-t border-border px-5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="sm:mr-auto"
                onClick={() => onOpenChange(false)}
              >
                取消
              </Button>
              {step > 0 ? (
                <Button type="button" variant="outline" size="sm" onClick={goBack}>
                  <ChevronLeftIcon />
                  上一步
                </Button>
              ) : null}
              {step < lastStep ? (
                <Button type="button" size="sm" onClick={() => { void goNext() }}>
                  下一步
                  <ChevronRightIcon />
                </Button>
              ) : (
                <LoadingButton
                  as={Button}
                  type="submit"
                  form={formId}
                  size="sm"
                  loading={saving}
                  loadingText="正在保存…"
                >
                  {editing ? '保存修改' : '创建监控'}
                </LoadingButton>
              )}
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  )
}
