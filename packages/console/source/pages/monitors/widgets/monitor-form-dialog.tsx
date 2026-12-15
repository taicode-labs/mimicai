import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useForm } from 'react-hook-form'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'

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
  NativeSelectOption,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import { GatewayEndpointSelector } from '@root/base/gateway-endpoint-selector'
import {
  defaultGatewayEndpoint,
  validateInteger,
} from '@root/base/execution-form'
import { FormStepNavigation } from '@root/base/form-step-navigation'
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatMs,
  formatPercent,
  formatSpeed,
} from '@root/format'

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
  readonly gatewayEndpointId: string
  readonly model: string
  readonly prompt: string
  readonly cassetteId: string
  readonly timingProfileId: string
  readonly expectedLatencyMs: string
  readonly expectedLatencyJitter: string
  readonly expectedGenerationSpeed: string
  readonly expectedGenerationSpeedJitter: string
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
  gatewayEndpointId: '',
  model: 'mimicai-demo',
  prompt: '',
  cassetteId: '',
  timingProfileId: '',
  expectedLatencyMs: '800',
  expectedLatencyJitter: '0',
  expectedGenerationSpeed: '40',
  expectedGenerationSpeedJitter: '0',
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
    description: '选择目标网关和本次执行入口；接口协议由网关统一管理。',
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
  ['gatewayId', 'gatewayEndpointId', 'model', 'streaming'],
  [
    'cassetteId',
    'prompt',
    'timingProfileId',
    'expectedLatencyMs',
    'expectedLatencyJitter',
    'expectedGenerationSpeed',
    'expectedGenerationSpeedJitter',
  ],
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
    gatewayEndpointId: monitor.gatewayEndpointId,
    model: monitor.model,
    prompt: monitor.prompt ?? '',
    cassetteId: monitor.cassetteId ?? '',
    timingProfileId: monitor.timingProfileId ?? '',
    expectedLatencyMs: String(monitor.expectedLatencyMs),
    expectedLatencyJitter: String(monitor.expectedLatencyJitter),
    expectedGenerationSpeed: String(monitor.expectedGenerationSpeed),
    expectedGenerationSpeedJitter: String(monitor.expectedGenerationSpeedJitter),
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

  const gatewayEndpointId = form.gatewayEndpointId.trim()
  if (gatewayEndpointId === '') throw new Error('请选择本次执行使用的协议入口')

  const model = form.model.trim()
  if (model === '') throw new Error('模型不能为空')

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const expectedLatencyMs = parseInteger(form.expectedLatencyMs, '期望延迟', 0, 600_000)
  const expectedLatencyJitter = parseJitter(form.expectedLatencyJitter, '延迟抖动')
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
  const expectedGenerationSpeedJitter = parseJitter(
    form.expectedGenerationSpeedJitter,
    '速度抖动',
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
  const cassetteId = form.cassetteId.trim() || null
  const timingProfileId = form.timingProfileId.trim() || null

  const common = {
    name,
    gatewayEndpointId,
    model,
    streaming: form.streaming,
    expectedLatencyMs,
    expectedLatencyJitter,
    expectedGenerationSpeed,
    expectedGenerationSpeedJitter,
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
      cassetteId,
      timingProfileId,
    },
    update: {
      ...common,
      description,
      prompt,
      cassetteId,
      timingProfileId,
    },
  }
}

function parseJitter(value: string, label: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(`${label}必须是 0 到 1 之间的数字`)
  }
  return parsed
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
  const [completedSteps, setCompletedSteps] = useState<readonly number[]>([])
  const form = useForm<MonitorFormValues>({ defaultValues: EMPTY_MONITOR })
  // 详情轮询会替换 monitor 对象；只在弹窗打开或切换编辑目标时初始化一次。
  const initializationKey = useRef<string | null>(null)
  const modelField = form.register('model', {
    validate: (value) => value.trim() !== '' || '模型不能为空',
  })
  form.register('gatewayId', {
    validate: (value) => value.trim() !== '' || '请选择目标网关',
  })
  form.register('gatewayEndpointId', {
    validate: (value) => value.trim() !== '' || '请选择本次执行使用的协议入口',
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
    setCompletedSteps([])
    if (monitor !== null) {
      form.reset(toFormValues(monitor))
      return
    }
    const initial = defaultGatewayEndpoint(gateways)
    const initialGateway = initial?.gateway
    const initialEndpoint = initial?.endpoint
    const initialModel = initialGateway?.defaultModel ?? EMPTY_MONITOR.model
    form.reset({
      ...EMPTY_MONITOR,
      gatewayId: initialGateway?.id ?? '',
      gatewayEndpointId: initialEndpoint?.id ?? '',
      model: initialModel,
    })
  }, [form, gateways, monitor, open, protocols])

  useEffect(() => {
    const subscription = form.watch((_nextValues, info) => {
      if (info.name === undefined) return
      const changedStep = STEP_FIELDS.findIndex((fields) => (
        fields.includes(info.name as keyof MonitorFormValues)
      ))
      if (changedStep < 0) return
      setCompletedSteps((current) => {
        if (!current.some((index) => index >= changedStep)) return current
        return current.filter((index) => index < changedStep)
      })
    })
    return () => subscription.unsubscribe()
  }, [form])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = monitor !== null
  const lastStep = MONITOR_STEPS.length - 1
  const currentStep = MONITOR_STEPS[step] ?? MONITOR_STEPS[0]
  const gatewayEndpointId = values.gatewayEndpointId
  const cassetteId = values.cassetteId
  const timingProfileId = values.timingProfileId
  const streaming = values.streaming
  const enabled = values.enabled
  const protocolById = new Map(protocols.map((item) => [item.id, item]))
  const configuredGateways = gateways.filter((gateway) => gateway.endpoints.length > 0)
  const selectedGateway = gateways.find((gateway) => gateway.id === values.gatewayId)
    ?? gateways.find((gateway) => (
      gateway.endpoints.some((endpoint) => endpoint.id === gatewayEndpointId)
    ))
  const selectedEndpoint = selectedGateway?.endpoints.find((endpoint) => (
    endpoint.id === gatewayEndpointId
  ))
  const selectedProtocol = selectedEndpoint === undefined
    ? undefined
    : protocolById.get(selectedEndpoint.protocol)
  const compatibleCassettes = selectedEndpoint === undefined
    ? []
    : cassettes.filter((item) => item.protocol === selectedEndpoint.protocol)
  const missingCassette = cassetteId !== ''
    && !compatibleCassettes.some((item) => item.id === cassetteId)
  const missingProfile = timingProfileId !== ''
    && !profiles.some((item) => item.id === timingProfileId)
  const selectedCassette = compatibleCassettes.find((item) => item.id === cassetteId)
  const selectedProfile = profiles.find((item) => item.id === timingProfileId)

  const changeProfile = (value: string) => {
    const selected = profiles.find((item) => item.id === value)
    form.setValue('timingProfileId', value, { shouldDirty: true, shouldValidate: true })
    if (selected !== undefined) {
      form.setValue('expectedLatencyMs', String(selected.latencyMs), { shouldDirty: true, shouldValidate: true })
      form.setValue('expectedLatencyJitter', String(selected.latencyJitter), { shouldDirty: true, shouldValidate: true })
      form.setValue('expectedGenerationSpeed', String(selected.generationSpeed), { shouldDirty: true, shouldValidate: true })
      form.setValue('expectedGenerationSpeedJitter', String(selected.generationSpeedJitter), { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeEndpoint = (value: string) => {
    form.setValue('gatewayEndpointId', value, { shouldDirty: true, shouldValidate: true })
    const nextGateway = gateways.find((item) => (
      item.endpoints.some((endpoint) => endpoint.id === value)
    ))
    const nextEndpoint = nextGateway?.endpoints.find((endpoint) => endpoint.id === value)
    if (nextGateway === undefined || nextEndpoint === undefined) return
    form.setValue('gatewayId', nextGateway.id, { shouldDirty: true, shouldValidate: true })
    const currentModel = form.getValues('model')
    const nextModel = nextGateway.defaultModel
      && (currentModel.trim() === '' || currentModel === selectedGateway?.defaultModel)
      ? nextGateway.defaultModel
      : currentModel
    if (
      nextModel !== currentModel
    ) {
      form.setValue('model', nextModel, { shouldDirty: true, shouldValidate: true })
    }
    if (
      selectedCassette !== undefined
      && selectedCassette.protocol !== nextEndpoint.protocol
    ) {
      form.setValue('cassetteId', '', { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeGateway = (value: string) => {
    form.setValue('gatewayId', value, { shouldDirty: true, shouldValidate: true })
    const nextGateway = configuredGateways.find((gateway) => gateway.id === value)
    if (nextGateway === undefined) {
      form.setValue('gatewayEndpointId', '', { shouldDirty: true, shouldValidate: true })
      return
    }
    const selectedCassetteProtocol = selectedCassette?.protocol
    const nextEndpoint = nextGateway.endpoints.find(
      (endpoint) => endpoint.protocol === selectedCassetteProtocol,
    ) ?? nextGateway.endpoints.find(
      (endpoint) => endpoint.protocol === selectedEndpoint?.protocol,
    ) ?? nextGateway.endpoints.find(
      (endpoint) => endpoint.protocol === 'openai-chat',
    ) ?? nextGateway.endpoints[0]
    if (nextEndpoint !== undefined) changeEndpoint(nextEndpoint.id)
  }

  const changeModel = (value: string) => {
    form.setValue('model', value, { shouldDirty: true, shouldValidate: true })
  }

  const changeStreaming = (checked: boolean) => {
    form.setValue('streaming', checked, { shouldDirty: true, shouldValidate: true })
  }

  const changeCassette = (value: string) => {
    form.setValue('cassetteId', value, { shouldDirty: true, shouldValidate: true })
    if (value === '') return
    const selected = cassettes.find((item) => item.id === value)
    if (selected === undefined) return
    const model = selected.models[0]
    if (model !== undefined) {
      form.setValue('model', model, { shouldDirty: true, shouldValidate: true })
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
    setCompletedSteps((current) => current.includes(step)
      ? current
      : [...current, step].sort((left, right) => left - right))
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

        <FormStepNavigation
          ariaLabel="实时监控配置步骤"
          steps={MONITOR_STEPS}
          current={step}
          completed={completedSteps}
          onSelect={openStep}
        />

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
                  <p className="text-ui-xs text-muted-foreground">最多 500 字，不影响采样执行。</p>
                  <FieldError errors={[errors.description]} />
                </Field>
              </div>

              <div className={step === 1 ? 'space-y-4' : 'hidden'}>
                <GatewayEndpointSelector
                  idPrefix="monitor"
                  gatewayId={values.gatewayId}
                  endpointId={gatewayEndpointId}
                  gateways={configuredGateways}
                  protocols={protocols}
                  gatewayError={errors.gatewayId === undefined
                    ? undefined
                    : <FieldError errors={[errors.gatewayId]} />}
                  endpointError={errors.gatewayEndpointId === undefined
                    ? undefined
                    : <FieldError errors={[errors.gatewayEndpointId]} />}
                  onGatewayChange={changeGateway}
                  onEndpointChange={changeEndpoint}
                  onManageGateways={onManageGateways}
                />

                <Field>
                  <Label>网关鉴权</Label>
                  <div className="flex h-(--control-md) items-center rounded-(--radius-ui-md) border border-border bg-muted/35 px-3 text-ui-sm text-muted-foreground">
                    {apiKeySummary}
                  </div>
                  <p className="text-ui-xs text-muted-foreground">
                    API Key 仅加密保存在网关管理中，不会在监控配置或任何查询接口中回显。
                  </p>
                </Field>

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
                  <p className="text-ui-xs text-muted-foreground">关闭后不会启用 SSE 首段响应解析。</p>
                </Field>

                <Alert variant="muted">
                  <AlertDescription>
                    <div className="mb-1.5 text-ui-xs font-medium text-muted-foreground">请求预览</div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Badge variant="outline">POST</Badge>
                      <code className="min-w-0 flex-1 break-all font-mono text-ui-xs text-foreground">
                        {selectedEndpoint?.baseUrl ?? '选择网关入口后显示地址'}
                      </code>
                      <Badge variant={streaming ? 'info' : 'secondary'}>{streaming ? 'SSE' : 'JSON'}</Badge>
                    </div>
                    <p className="mt-2 text-ui-xs text-muted-foreground">
                      具体路径、请求体与鉴权头由 {selectedProtocol?.title ?? '当前协议'} 的代码适配器生成。
                    </p>
                  </AlertDescription>
                </Alert>
              </div>

              <div className={step === 2 ? 'space-y-4' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <Label htmlFor="monitor-cassette">测试数据</Label>
                    <NativeSelect
                      id="monitor-cassette"
                      value={cassetteId}
                      aria-label="测试数据"
                      onChange={(event) => changeCassette(event.target.value)}
                    >
                      <NativeSelectOption value="">通用 Prompt（协议合成）</NativeSelectOption>
                      {missingCassette ? (
                        <NativeSelectOption value={cassetteId}>{cassetteId}（不可用）</NativeSelectOption>
                      ) : null}
                      {compatibleCassettes.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name} · 请求 {formatBytes(item.requestBytes)} / 响应 {formatBytes(item.responseBytes)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">
                      选择后自动带入模型并循环发送录制请求；未选择时按协议构造请求并合成合法响应。
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="monitor-profile">时延预设</Label>
                    <NativeSelect
                      id="monitor-profile"
                      value={timingProfileId}
                      aria-label="时延预设"
                      onChange={(event) => changeProfile(event.target.value)}
                    >
                      <NativeSelectOption value="">自定义</NativeSelectOption>
                      {missingProfile ? (
                        <NativeSelectOption value={timingProfileId}>{timingProfileId}（不可用）</NativeSelectOption>
                      ) : null}
                      {profiles.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name} · {formatMs(item.latencyMs)} / {formatSpeed(item.generationSpeed)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">选择后自动填充期望延迟与生成速度。</p>
                  </Field>
                </div>

                {cassetteId === '' ? (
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
                    <p className="text-ui-xs text-muted-foreground">
                      留空时按所选协议生成一条默认请求，并由 MimicAI 返回合法的合成响应。
                    </p>
                    <FieldError errors={[errors.prompt]} />
                  </Field>
                ) : (
                  <Alert variant="muted">
                    <AlertDescription>
                      {selectedCassette === undefined ? (
                        `当前测试数据「${cassetteId}」不可用，请重新选择。`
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

                  <Field data-invalid={errors.expectedLatencyJitter !== undefined}>
                    <Label htmlFor="monitor-expected-latency-jitter">延迟抖动</Label>
                    <Input
                      id="monitor-expected-latency-jitter"
                      type="number"
                      min={0}
                      max={1}
                      step="0.01"
                      aria-invalid={errors.expectedLatencyJitter !== undefined}
                      {...form.register('expectedLatencyJitter', {
                        validate: (value) => {
                          const parsed = Number(value)
                          return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
                            ? true
                            : '延迟抖动必须是 0 到 1 之间的数字'
                        },
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">0 到 1，按采样序号稳定波动。</p>
                    <FieldError errors={[errors.expectedLatencyJitter]} />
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

                  <Field data-invalid={errors.expectedGenerationSpeedJitter !== undefined}>
                    <Label htmlFor="monitor-expected-generation-speed-jitter">速度抖动</Label>
                    <Input
                      id="monitor-expected-generation-speed-jitter"
                      type="number"
                      min={0}
                      max={1}
                      step="0.01"
                      aria-invalid={errors.expectedGenerationSpeedJitter !== undefined}
                      {...form.register('expectedGenerationSpeedJitter', {
                        validate: (value) => {
                          const parsed = Number(value)
                          return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
                            ? true
                            : '速度抖动必须是 0 到 1 之间的数字'
                        },
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">0 到 1，按采样序号稳定波动。</p>
                    <FieldError errors={[errors.expectedGenerationSpeedJitter]} />
                  </Field>
                </div>

                {selectedProfile === undefined ? null : (
                  <Alert variant="muted">
                    <AlertDescription>
                      预设「{selectedProfile.name}」：延迟 {formatMs(selectedProfile.latencyMs)}，生成速度{' '}
                      {formatSpeed(selectedProfile.generationSpeed)}，延迟抖动{' '}
                      {formatPercent(selectedProfile.latencyJitter)}，速度抖动{' '}
                      {formatPercent(selectedProfile.generationSpeedJitter)}。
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
                    <p className="text-ui-xs text-muted-foreground">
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
                    <p className="text-ui-xs text-muted-foreground">详情页仍可在 1、3、7、14、30 天之间切换。</p>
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
                    <p className="text-ui-xs text-muted-foreground">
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
                    <p className="text-ui-xs text-muted-foreground">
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
                    <p className="text-ui-xs text-muted-foreground">停用后调度器不再发起请求，历史样本会保留到留存期结束。</p>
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
                        <dt className="text-ui-2xs text-muted-foreground">网关入口与模型</dt>
                        <dd className="mt-0.5 break-all font-mono text-ui-xs text-foreground">
                          {selectedGateway?.name ?? '未选择网关'}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {selectedEndpoint?.baseUrl ?? '未选择入口'}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {selectedProtocol?.title ?? '未选择协议'}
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
                          {cassetteId === ''
                            ? '通用 Prompt'
                            : `测试数据 · ${selectedCassette?.name ?? cassetteId}`}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">模拟指标</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {selectedProfile === undefined ? '自定义' : `时延预设 · ${selectedProfile.name}`}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          {values.expectedLatencyMs.trim() === '' ? '-' : formatMs(Number(values.expectedLatencyMs))}
                          {' ± '}
                          {values.expectedLatencyJitter.trim() === ''
                            ? '-'
                            : formatPercent(Number(values.expectedLatencyJitter))}
                          {' / '}
                          {values.expectedGenerationSpeed.trim() === ''
                            ? '-'
                            : formatSpeed(Number(values.expectedGenerationSpeed))}
                          {' ± '}
                          {values.expectedGenerationSpeedJitter.trim() === ''
                            ? '-'
                            : formatPercent(Number(values.expectedGenerationSpeedJitter))}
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
