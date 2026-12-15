import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useForm } from 'react-hook-form'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'

import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { getErrorMessage } from '@taicode/common-base/error'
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
  Step,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import { GatewayEndpointSelector } from '@root/base/gateway-endpoint-selector'
import {
  defaultGatewayEndpoint,
  validateInteger,
} from '@root/base/execution-form'
import {
  formatBytes,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'

import { formatSpeed } from '@root/format'
import { measurementLabels } from '@root/measurement'

import type {
  CassetteSummary,
  CreateTestTaskInput,
  DatasetProtocol,
  GatewayView,
  TestTaskView,
  TimingProfile,
  UpdateTestTaskInput,
} from '@root/services/mimicai'

export type TaskMode = 'manual' | 'once' | 'cron'

export interface TaskFormValues {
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
  readonly concurrency: string
  readonly turbo: boolean
  readonly requestsPerStage: string
  readonly warmupRequests: string
  readonly timeoutMs: string
  readonly baselineRequests: string
  readonly mode: TaskMode
  readonly cron: string
  readonly runAt: string
  readonly streaming: boolean
  readonly enabled: boolean
}

export interface TaskSubmitPayload {
  readonly create: CreateTestTaskInput
  readonly update: UpdateTestTaskInput
}

const EMPTY_TASK: TaskFormValues = {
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
  concurrency: '4',
  turbo: false,
  requestsPerStage: '20',
  warmupRequests: '2',
  timeoutMs: '120000',
  baselineRequests: '1',
  mode: 'manual',
  cron: '*/30 * * * *',
  runAt: '',
  streaming: true,
  enabled: true,
}

const TASK_STEPS = [
  {
    key: 'basic',
    label: '基础',
    title: '任务基础信息',
    description: '为任务命名并补充说明，后续可以在任务列表和测试报告中快速辨认。',
  },
  {
    key: 'gateway',
    label: '网关',
    title: '目标网关',
    description: '选择目标网关和本次执行入口；接口协议由网关统一管理。',
  },
  {
    key: 'request',
    label: '请求',
    title: '请求内容与时延',
    description: '选择测试数据或通用 Prompt，并设定期望的延迟与速度。',
  },
  {
    key: 'load',
    label: '负载',
    title: '负载与基线',
    description: '控制请求规模，并设置每个请求批次前的基础延迟探测。',
  },
  {
    key: 'schedule',
    label: '调度',
    title: '调度与确认',
    description: '选择任务触发方式与状态，提交前核对关键配置。',
  },
] as const

const STEP_FIELDS: readonly (readonly (keyof TaskFormValues)[])[] = [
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
  ['concurrency', 'turbo', 'requestsPerStage', 'warmupRequests', 'timeoutMs', 'baselineRequests'],
  ['mode', 'cron', 'runAt', 'enabled'],
]

interface TaskFormDialogProps {
  readonly open: boolean
  readonly task: TestTaskView | null
  readonly template: TestTaskView | null
  readonly gateways: readonly GatewayView[]
  readonly cassettes: readonly CassetteSummary[]
  readonly profiles: readonly TimingProfile[]
  readonly protocols: readonly DatasetProtocol[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: TaskSubmitPayload) => Promise<void>
  readonly onManageGateways: () => void
}

function toDateTimeLocal(value: string | null): string {
  if (value === null) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function toFormValues(task: TestTaskView): TaskFormValues {
  return {
    name: task.name,
    description: task.description ?? '',
    gatewayId: task.gatewayId,
    gatewayEndpointId: task.gatewayEndpointId,
    model: task.model,
    prompt: task.prompt ?? '',
    cassetteId: task.cassetteId ?? '',
    timingProfileId: task.timingProfileId ?? '',
    expectedLatencyMs: String(task.expectedLatencyMs),
    expectedLatencyJitter: String(task.expectedLatencyJitter),
    expectedGenerationSpeed: String(task.expectedGenerationSpeed),
    expectedGenerationSpeedJitter: String(task.expectedGenerationSpeedJitter),
    concurrency: String(task.concurrency),
    turbo: task.turbo,
    requestsPerStage: String(task.requestsPerStage),
    warmupRequests: String(task.warmupRequests),
    timeoutMs: String(task.timeoutMs),
    baselineRequests: task.baselineRequests > 0 ? '1' : '0',
    mode: task.mode === 'once' || task.mode === 'cron' ? task.mode : 'manual',
    cron: task.cron ?? '*/30 * * * *',
    runAt: task.mode === 'once' ? toDateTimeLocal(task.nextRunTime) : '',
    streaming: task.streaming,
    enabled: task.enabled,
  }
}

function toCopiedFormValues(template: TestTaskView): TaskFormValues {
  const values = toFormValues(template)
  return {
    ...values,
    name: `${template.name} 副本`,
    enabled: values.mode === 'manual' ? values.enabled : false,
  }
}

function buildTaskBody(form: TaskFormValues): TaskSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('任务名称不能为空')

  const gatewayEndpointId = form.gatewayEndpointId.trim()
  if (gatewayEndpointId === '') throw new Error('请选择本次执行使用的协议入口')

  const model = form.model.trim()
  if (model === '') throw new Error('模型不能为空')

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const concurrency = parseInteger(form.concurrency, '并发', 1, 200)
  const requestsPerStage = parseInteger(form.requestsPerStage, '请求数', 1, 20_000)
  const warmupRequests = parseInteger(form.warmupRequests, '预热请求', 0, 2000)
  const timeoutMs = parseInteger(form.timeoutMs, '超时', 1000, 600_000)
  const expectedLatencyMs = parseInteger(form.expectedLatencyMs, '期望延迟', 0, 600_000)
  const baselineRequests = Number(form.baselineRequests) > 0 ? 1 : 0
  const expectedLatencyJitter = parseJitter(form.expectedLatencyJitter, '延迟抖动')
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

  if (form.mode === 'cron' && form.cron.trim() === '') {
    throw new Error('定时任务必须填写 cron 表达式')
  }

  let runAt: string | undefined
  if (form.mode === 'once') {
    if (form.runAt === '') throw new Error('单次任务必须填写执行时间')
    const date = new Date(form.runAt)
    if (Number.isNaN(date.getTime())) throw new Error('执行时间格式不正确')
    runAt = date.toISOString()
  }

  const cassetteId = form.cassetteId.trim() || null
  const timingProfileId = form.timingProfileId.trim() || null
  const prompt = form.prompt.trim() || undefined
  const description = form.description.trim() || undefined

  const common = {
    name,
    description,
    gatewayEndpointId,
    model,
    prompt,
    cassetteId,
    timingProfileId,
    streaming: form.streaming,
    concurrency,
    turbo: form.turbo,
    requestsPerStage,
    warmupRequests,
    timeoutMs,
    expectedLatencyMs,
    expectedLatencyJitter,
    expectedGenerationSpeed,
    expectedGenerationSpeedJitter,
    baselineRequests,
    mode: form.mode,
    cron: form.mode === 'cron' ? form.cron.trim() : '',
    runAt,
    enabled: form.enabled,
  }

  return {
    create: common,
    update: common,
  }
}

function parseJitter(value: string, label: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(`${label}必须是 0 到 1 之间的数字`)
  }
  return parsed
}

function modeLabel(mode: TaskMode): string {
  switch (mode) {
    case 'manual':
      return '手动'
    case 'once':
      return '单次'
    case 'cron':
      return 'Cron 定时'
  }
}

function scheduleLabel(values: TaskFormValues): string {
  if (values.mode === 'once') {
    return values.runAt === '' ? '单次 · 未设置时间' : `单次 · ${values.runAt.replace('T', ' ')}`
  }
  if (values.mode === 'cron') {
    return `Cron · ${values.cron.trim() || '未填写表达式'}`
  }
  return '手动触发'
}

export function TaskFormDialog(props: TaskFormDialogProps) {
  const {
    open,
    task,
    template,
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
  const form = useForm<TaskFormValues>({
    defaultValues: EMPTY_TASK,
  })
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
    if (!open) return
    setSubmitError(null)
    setStep(0)
    setCompletedSteps([])
    if (task !== null) {
      form.reset(toFormValues(task))
      return
    }
    if (template !== null) {
      form.reset(toCopiedFormValues(template))
      return
    }
    const initial = defaultGatewayEndpoint(gateways)
    const initialGateway = initial?.gateway
    const initialEndpoint = initial?.endpoint
    const initialModel = initialGateway?.defaultModel ?? EMPTY_TASK.model
    form.reset({
      ...EMPTY_TASK,
      gatewayId: initialGateway?.id ?? '',
      gatewayEndpointId: initialEndpoint?.id ?? '',
      model: initialModel,
    })
  }, [form, gateways, open, protocols, task, template])

  useEffect(() => {
    const subscription = form.watch((_nextValues, info) => {
      if (info.name === undefined) return
      const changedStep = STEP_FIELDS.findIndex((fields) => (
        fields.includes(info.name as keyof TaskFormValues)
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
  const editing = task !== null
  const copying = template !== null
  const lastStep = TASK_STEPS.length - 1
  const currentStep = TASK_STEPS[step] ?? TASK_STEPS[0]
  const gatewayEndpointId = values.gatewayEndpointId
  const cassetteId = values.cassetteId
  const timingProfileId = values.timingProfileId
  const mode = values.mode
  const streaming = values.streaming
  const turbo = values.turbo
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
  const labels = measurementLabels(selectedProtocol, streaming)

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

  const changeMode = (value: TaskMode) => {
    form.setValue('mode', value, { shouldDirty: true, shouldValidate: true })
    window.setTimeout(() => {
      void form.trigger(['cron', 'runAt'])
    }, 0)
  }

  function openStep(index: number) {
    if (index === step || index < 0 || index > lastStep) return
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
      await onSubmit(buildTaskBody(form.getValues()))
    } catch (cause) {
      setSubmitError(getErrorMessage(cause))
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

  const formId = 'mimicai-task-form'
  const apiKeySummary = selectedGateway === undefined
    ? '请选择目标网关'
    : selectedGateway.apiKeySet
      ? '网关已加密配置 API Key'
      : '网关未配置 API Key'

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="h-[min(88dvh,54rem)] sm:max-w-(--dialog-width-2xl)">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>
            {editing ? '编辑测试任务' : copying ? '复制测试任务' : '新建测试任务'}
          </DialogTitle>
          <DialogDescription>
            {copying
              ? '已带入原任务配置并创建独立副本；定时副本默认停用，确认后再启用。'
              : '按步骤完成目标网关、请求与调度配置；开始运行时会先测量同协议基础延迟。'}
          </DialogDescription>
        </DialogHeader>

        <Step
          aria-label="任务配置步骤"
          steps={TASK_STEPS}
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
                    <span>还没有可用的目标网关。请先在网关管理中创建网关及协议入口，再创建测试任务。</span>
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
                  <Label htmlFor="task-name">任务名称</Label>
                  <Input
                    id="task-name"
                    autoComplete="off"
                    maxLength={120}
                    placeholder="例如：HK 网关基线压测"
                    aria-invalid={errors.name !== undefined}
                    {...form.register('name', {
                      validate: (value) => value.trim() !== '' || '任务名称不能为空',
                    })}
                  />
                  <FieldError errors={[errors.name]} />
                </Field>

                <Field data-invalid={errors.description !== undefined}>
                  <Label htmlFor="task-description">描述</Label>
                  <Textarea
                    id="task-description"
                    rows={4}
                    maxLength={500}
                    className="min-h-24 resize-none"
                    placeholder="可选，说明任务用途或测试场景"
                    {...form.register('description')}
                  />
                  <p className="text-ui-xs text-muted-foreground">最多 500 字，不影响测试执行。</p>
                  <FieldError errors={[errors.description]} />
                </Field>
              </div>

              <div className={step === 1 ? 'space-y-4' : 'hidden'}>
                <GatewayEndpointSelector
                  idPrefix="task"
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
                    API Key 只在网关管理中加密保存，不会在任务配置或任何查询接口中回显。
                  </p>
                </Field>

                <Field data-invalid={errors.model !== undefined}>
                  <Label htmlFor="task-model">模型</Label>
                  <Input
                    id="task-model"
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
                      {streaming ? 'SSE 流式，响应延迟记录至首个内容单元' : 'JSON 非流式，响应延迟记录至完整响应'}
                    </span>
                  </div>
                  <p className="text-ui-xs text-muted-foreground">关闭后不会启用 SSE 首个内容单元解析。</p>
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
                    <Label htmlFor="task-cassette">测试数据</Label>
                    <NativeSelect
                      id="task-cassette"
                      value={cassetteId}
                      onChange={(event) => changeCassette(event.target.value)}
                      aria-label="测试数据"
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
                      {editing
                        ? '留空保持当前选择；通用 Prompt 会按协议构造请求并合成合法响应。'
                        : '选择后自动带入模型并循环发送录制请求；未选择时按协议构造请求并合成合法响应。'}
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="task-profile">时延预设</Label>
                    <NativeSelect
                      id="task-profile"
                      value={timingProfileId}
                      onChange={(event) => changeProfile(event.target.value)}
                      aria-label="时延预设"
                    >
                      <NativeSelectOption value="">自定义</NativeSelectOption>
                      {missingProfile ? (
                        <NativeSelectOption value={timingProfileId}>{timingProfileId}（不可用）</NativeSelectOption>
                      ) : null}
                      {profiles.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name} · {formatMs(item.latencyMs)} / {formatSpeed(item.generationSpeed, labels.speedUnit)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">选择后自动填充期望延迟与速度。</p>
                  </Field>
                </div>

                {cassetteId === '' ? (
                  <Field data-invalid={errors.prompt !== undefined}>
                    <Label htmlFor="task-prompt">Prompt</Label>
                    <Textarea
                      id="task-prompt"
                      rows={4}
                      maxLength={20_000}
                      className="min-h-24 resize-none"
                      placeholder="mimicai benchmark"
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
                    <Label htmlFor="task-expected-latency">期望延迟 (ms)</Label>
                    <Input
                      id="task-expected-latency"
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
                    <Label htmlFor="task-expected-latency-jitter">延迟抖动</Label>
                    <Input
                      id="task-expected-latency-jitter"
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
                    <p className="text-ui-xs text-muted-foreground">0 到 1，按请求 seed 稳定波动。</p>
                    <FieldError errors={[errors.expectedLatencyJitter]} />
                  </Field>

                  <Field data-invalid={errors.expectedGenerationSpeed !== undefined}>
                    <Label htmlFor="task-expected-generation-speed">期望生成速度 ({labels.speedUnit})</Label>
                    <Input
                      id="task-expected-generation-speed"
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
                    <Label htmlFor="task-expected-generation-speed-jitter">速度抖动</Label>
                    <Input
                      id="task-expected-generation-speed-jitter"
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
                    <p className="text-ui-xs text-muted-foreground">0 到 1，按请求 seed 稳定波动。</p>
                    <FieldError errors={[errors.expectedGenerationSpeedJitter]} />
                  </Field>
                </div>

                {selectedProfile === undefined ? null : (
                  <Alert variant="muted">
                    <AlertDescription>
                      预设「{selectedProfile.name}」：延迟 {formatMs(selectedProfile.latencyMs)}，生成速度{' '}
                      {formatSpeed(selectedProfile.generationSpeed, labels.speedUnit)}，延迟抖动{' '}
                      {formatPercent(selectedProfile.latencyJitter)}，速度抖动{' '}
                      {formatPercent(selectedProfile.generationSpeedJitter)}。
                    </AlertDescription>
                  </Alert>
                )}
              </div>

              <div className={step === 3 ? 'space-y-5' : 'hidden'}>
                <Field>
                  <Label>负载模式</Label>
                  <div className="flex h-(--control-md) items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                    <Switch
                      checked={turbo}
                      onCheckedChange={(checked) => form.setValue('turbo', checked === true, { shouldDirty: true })}
                      aria-label="Turbo 阶梯压测"
                    />
                    <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                      {turbo ? 'Turbo 阶梯压测' : '固定并发'}
                    </span>
                  </div>
                  <p className="text-ui-xs text-muted-foreground">
                    {turbo
                      ? '从起始并发开始，每级并发翻倍（不超过每级请求数且最高 200）；某级吞吐速度低于上一级或出现失败时停止，用于找出网关最大负载能力。'
                      : '按固定并发执行全部正式请求。'}
                  </p>
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.concurrency !== undefined}>
                    <Label htmlFor="task-concurrency">{turbo ? '起始并发' : '并发'}</Label>
                    <Input
                      id="task-concurrency"
                      type="number"
                      min={1}
                      max={200}
                      step="1"
                      aria-invalid={errors.concurrency !== undefined}
                      {...form.register('concurrency', {
                        validate: (value) => validateInteger(value, '并发', 1, 200),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">
                      {turbo ? 'Turbo 第一级使用的并发数，范围 1 到 200。' : '同时执行的请求数，范围 1 到 200。'}
                    </p>
                    <FieldError errors={[errors.concurrency]} />
                  </Field>

                  <Field data-invalid={errors.requestsPerStage !== undefined}>
                    <Label htmlFor="task-total">{turbo ? '每级请求数' : '总请求数'}</Label>
                    <Input
                      id="task-total"
                      type="number"
                      min={1}
                      max={20000}
                      step="1"
                      aria-invalid={errors.requestsPerStage !== undefined}
                      {...form.register('requestsPerStage', {
                        validate: (value) => validateInteger(
                          value,
                          turbo ? '每级请求数' : '总请求数',
                          1,
                          20_000,
                        ),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">
                      {turbo
                        ? 'Turbo 每个并发级别执行的请求数；总正式请求数会随级别累计。'
                        : '参与测试报告统计的正式请求数。'}
                    </p>
                    <FieldError errors={[errors.requestsPerStage]} />
                  </Field>

                  <Field data-invalid={errors.warmupRequests !== undefined}>
                    <Label htmlFor="task-warmup">预热请求</Label>
                    <Input
                      id="task-warmup"
                      type="number"
                      min={0}
                      max={2000}
                      step="1"
                      aria-invalid={errors.warmupRequests !== undefined}
                      {...form.register('warmupRequests', {
                        validate: (value) => validateInteger(value, '预热请求', 0, 2000),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">不计入报告的预热请求数。</p>
                    <FieldError errors={[errors.warmupRequests]} />
                  </Field>

                  <Field data-invalid={errors.timeoutMs !== undefined}>
                    <Label htmlFor="task-timeout">超时 (ms)</Label>
                    <Input
                      id="task-timeout"
                      type="number"
                      min={1000}
                      max={600000}
                      step="1000"
                      aria-invalid={errors.timeoutMs !== undefined}
                      {...form.register('timeoutMs', {
                        validate: (value) => validateInteger(value, '超时', 1000, 600_000),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">单个请求的连接与响应超时时间。</p>
                    <FieldError errors={[errors.timeoutMs]} />
                  </Field>
                </div>

                <div className="border-t border-border pt-4">
                  <div className="mb-3">
                    <h4 className="text-ui-sm font-semibold text-foreground">基础延迟探测</h4>
                    <p className="mt-0.5 text-ui-xs text-muted-foreground">
                      使用当前协议路径、模型与流式设置，通过 <code className="font-mono">x-mimicai-baseline: 1</code> 发送最小合法请求并立即获得合法响应。
                    </p>
                  </div>
                  <Field>
                    <Label>批次开始前探测</Label>
                    <div className="flex h-(--control-md) items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                      <Switch
                        checked={Number(values.baselineRequests) > 0}
                        onCheckedChange={(checked) => form.setValue(
                          'baselineRequests',
                          checked === true ? '1' : '0',
                          { shouldDirty: true },
                        )}
                        aria-label="批次开始前执行基础探测"
                      />
                      <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                        {Number(values.baselineRequests) > 0
                          ? '批次开始前探测一次'
                          : '不执行基础探测'}
                      </span>
                    </div>
                    <p className="text-ui-xs text-muted-foreground">
                      每个预热或正式批次开始前发送一次最小探测，并用本次 RTT 校正该批请求。
                    </p>
                  </Field>
                </div>
              </div>

              <div className={step === 4 ? 'space-y-5' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <Label htmlFor="task-mode">调度方式</Label>
                    <NativeSelect
                      id="task-mode"
                      aria-label="调度方式"
                      value={mode}
                      onChange={(event) => changeMode(event.target.value as TaskMode)}
                    >
                      <NativeSelectOption value="manual">手动</NativeSelectOption>
                      <NativeSelectOption value="once">单次</NativeSelectOption>
                      <NativeSelectOption value="cron">Cron 定时</NativeSelectOption>
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">
                      {mode === 'manual' ? '创建后仅手动运行，不自动触发。' : '启用后会按设定时间自动触发。'}
                    </p>
                  </Field>

                  {mode === 'once' ? (
                    <Field data-invalid={errors.runAt !== undefined}>
                      <Label htmlFor="task-run-at">执行时间</Label>
                      <Input
                        id="task-run-at"
                        type="datetime-local"
                        aria-invalid={errors.runAt !== undefined}
                        {...form.register('runAt', {
                          validate: (value) => (
                            form.getValues('mode') !== 'once'
                              || value !== ''
                              || '单次任务必须填写执行时间'
                          ),
                        })}
                      />
                      <FieldError errors={[errors.runAt]} />
                    </Field>
                  ) : mode === 'cron' ? (
                    <Field data-invalid={errors.cron !== undefined}>
                      <Label htmlFor="task-cron">Cron 表达式</Label>
                      <Input
                        id="task-cron"
                        autoComplete="off"
                        maxLength={120}
                        className="font-mono"
                        placeholder="*/30 * * * *"
                        aria-invalid={errors.cron !== undefined}
                        {...form.register('cron', {
                          validate: (value) => (
                            form.getValues('mode') !== 'cron'
                              || value.trim() !== ''
                              || '定时任务必须填写 cron 表达式'
                          ),
                        })}
                      />
                      <p className="text-ui-xs text-muted-foreground">使用 5 段 cron 表达式，例如 */30 * * * *。</p>
                      <FieldError errors={[errors.cron]} />
                    </Field>
                  ) : (
                    <Alert variant="muted">
                      <AlertDescription>手动任务创建后不会占用调度器，可随时在任务列表运行。</AlertDescription>
                    </Alert>
                  )}

                  <Field className="sm:col-span-2">
                    <Label>任务状态</Label>
                    <div className="flex h-(--control-md) items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                      <Switch
                        checked={enabled}
                        onCheckedChange={(checked) => form.setValue('enabled', checked === true, { shouldDirty: true })}
                        aria-label="启用任务"
                      />
                      <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                        {enabled ? '已启用' : '已停用'}
                      </span>
                    </div>
                    <p className="text-ui-xs text-muted-foreground">停用后定时任务不再触发，仍可手动运行。</p>
                  </Field>
                </div>

                <div className="border-t border-border pt-4">
                  <h4 className="mb-3 text-ui-sm font-semibold text-foreground">配置核对</h4>
                  <div className="rounded-(--radius-ui-md) bg-muted/45 px-4 py-3.5">
                    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">任务</dt>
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
                            : `测试数据 · ${selectedCassette?.name ?? cassetteId}${selectedCassette === undefined ? '' : ` · ${selectedCassette.protocol} v${selectedCassette.version}`}`}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">时延预期</dt>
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
                            : formatSpeed(Number(values.expectedGenerationSpeed), labels.speedUnit)}
                          {' ± '}
                          {values.expectedGenerationSpeedJitter.trim() === ''
                            ? '-'
                            : formatPercent(Number(values.expectedGenerationSpeedJitter))}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">负载与超时</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {turbo
                            ? `Turbo · ${values.concurrency || '-'} 起并发翻倍 · 每级 ${values.requestsPerStage || '-'} 次`
                            : `${values.concurrency || '-'} 并发 · ${values.requestsPerStage || '-'} 次`}
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          预热 {values.warmupRequests || '0'} · {values.timeoutMs || '-'} ms
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">基础延迟探测</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {Number(values.baselineRequests) > 0
                            ? '批次开始前探测一次'
                            : '不执行基线探测'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">调度</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {modeLabel(mode)} · {scheduleLabel(values)} · {enabled ? '已启用' : '已停用'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>
            </div>
          </form>
        </DialogBody>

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
              {editing ? '保存修改' : copying ? '创建副本' : '创建任务'}
            </LoadingButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
