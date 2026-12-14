import { useEffect, useState } from 'react'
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

import { formatBytes, formatMs, formatSpeed } from '@root/format'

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
  readonly protocol: string
  readonly protocolConfig: string
  readonly model: string
  readonly path: string
  readonly prompt: string
  readonly cassetteName: string
  readonly profileName: string
  readonly expectedLatencyMs: string
  readonly expectedGenerationSpeed: string
  readonly concurrency: string
  readonly totalRequests: string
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
  protocol: 'openai-chat',
  protocolConfig: '{}',
  model: 'mimicai-demo',
  path: '/v1/chat/completions',
  prompt: '',
  cassetteName: '',
  profileName: '',
  expectedLatencyMs: '800',
  expectedGenerationSpeed: '40',
  concurrency: '4',
  totalRequests: '20',
  warmupRequests: '2',
  timeoutMs: '120000',
  baselineRequests: '5',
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
    description: '配置请求要经过的网关、模型与接口路径。',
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
    description: '控制请求规模，并设置同协议链路的基础延迟探测次数。',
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
  ['gatewayId', 'protocol', 'protocolConfig', 'model', 'path', 'streaming'],
  ['cassetteName', 'prompt', 'profileName', 'expectedLatencyMs', 'expectedGenerationSpeed'],
  ['concurrency', 'totalRequests', 'warmupRequests', 'timeoutMs', 'baselineRequests'],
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

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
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
    protocol: task.protocol,
    protocolConfig: JSON.stringify(task.protocolConfig ?? {}, null, 2),
    model: task.model,
    path: task.path,
    prompt: task.prompt ?? '',
    cassetteName: task.cassetteName ?? '',
    profileName: task.profileName ?? '',
    expectedLatencyMs: String(task.expectedLatencyMs),
    expectedGenerationSpeed: String(task.expectedGenerationSpeed),
    concurrency: String(task.concurrency),
    totalRequests: String(task.totalRequests),
    warmupRequests: String(task.warmupRequests),
    timeoutMs: String(task.timeoutMs),
    baselineRequests: String(task.baselineRequests),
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

function validateInteger(
  value: string,
  label: string,
  min: number,
  max: number,
): true | string {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return `${label}必须是 ${min} 到 ${max} 之间的整数`
  }
  return true
}

function parseProtocolConfig(value: string): Record<string, unknown> {
  const text = value.trim()
  if (text === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new Error('协议参数必须是合法的 JSON 对象')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('协议参数必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}

function validateProtocolConfig(value: string): true | string {
  try {
    parseProtocolConfig(value)
    return true
  } catch (cause) {
    return errorMessage(cause)
  }
}

function protocolDefaultPath(
  protocol: DatasetProtocol | undefined,
  model: string,
  streaming: boolean,
): string {
  const base = protocol?.requestPaths[0] ?? '/v1/chat/completions'
  if (protocol?.id !== 'google-gemini') return base
  const normalizedModel = model.trim() || 'mimicai-demo'
  const action = streaming ? ':streamGenerateContent' : ':generateContent'
  return base.endsWith('/models')
    ? `${base}/${encodeURIComponent(normalizedModel)}${action}`
    : `${base}/${encodeURIComponent(normalizedModel)}${action}`
}

function buildTaskBody(form: TaskFormValues): TaskSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('任务名称不能为空')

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

  const concurrency = parseInteger(form.concurrency, '并发', 1, 200)
  const totalRequests = parseInteger(form.totalRequests, '总请求数', 1, 20_000)
  const warmupRequests = parseInteger(form.warmupRequests, '预热请求', 0, 2000)
  const timeoutMs = parseInteger(form.timeoutMs, '超时', 1000, 600_000)
  const expectedLatencyMs = parseInteger(form.expectedLatencyMs, '期望延迟', 0, 600_000)
  const baselineRequests = parseInteger(form.baselineRequests, '基线探测次数', 0, 200)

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

  const cassetteName = form.cassetteName.trim() || undefined
  const profileName = form.profileName.trim() || undefined
  const prompt = form.prompt.trim() || undefined
  const description = form.description.trim() || undefined

  const common = {
    name,
    description,
    gatewayId,
    protocol,
    protocolConfig,
    model,
    path,
    prompt,
    cassetteName,
    profileName,
    streaming: form.streaming,
    concurrency,
    totalRequests,
    warmupRequests,
    timeoutMs,
    expectedLatencyMs,
    expectedGenerationSpeed,
    baselineRequests,
    mode: form.mode,
    cron: form.mode === 'cron' ? form.cron.trim() : undefined,
    runAt,
    enabled: form.enabled,
  }

  return {
    create: common,
    update: {
      ...common,
      ...(form.mode === 'cron' ? {} : { cron: '' }),
    },
  }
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

function composeRequestUrl(baseUrl: string, path: string): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, '')
  const normalizedPath = path.trim()
  if (normalizedBase === '' && normalizedPath === '') return '未配置请求地址'
  if (normalizedPath === '') return normalizedBase
  return `${normalizedBase}${normalizedPath}`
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
  const form = useForm<TaskFormValues>({
    defaultValues: EMPTY_TASK,
  })
  const modelField = form.register('model', {
    validate: (value) => value.trim() !== '' || '模型不能为空',
  })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    setStep(0)
    if (task !== null) {
      form.reset(toFormValues(task))
      return
    }
    if (template !== null) {
      form.reset(toCopiedFormValues(template))
      return
    }
    const initialGateway = gateways[0]
    const initialProtocol = initialGateway?.endpoints[0]?.protocol
      ?? protocols[0]?.id
      ?? EMPTY_TASK.protocol
    const descriptor = protocols.find((item) => item.id === initialProtocol)
    form.reset({
      ...EMPTY_TASK,
      gatewayId: initialGateway?.id ?? '',
      protocol: initialProtocol,
      path: protocolDefaultPath(descriptor, EMPTY_TASK.model, EMPTY_TASK.streaming),
    })
  }, [form, gateways, open, protocols, task, template])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = task !== null
  const copying = template !== null
  const lastStep = TASK_STEPS.length - 1
  const currentStep = TASK_STEPS[step] ?? TASK_STEPS[0]
  const gatewayId = values.gatewayId
  const cassetteName = values.cassetteName
  const profileName = values.profileName
  const protocol = values.protocol
  const mode = values.mode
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
      const nextProtocol = nextGateway.endpoints[0]?.protocol ?? ''
      changeProtocol(nextProtocol)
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
      const path = selected.protocol === 'google-gemini'
        ? selected.requestPath.replace(
            /:(?:streamGenerateContent|generateContent)(?:\?.*)?$/,
            streaming ? ':streamGenerateContent' : ':generateContent',
          )
        : selected.requestPath
      form.setValue('path', path, { shouldDirty: true, shouldValidate: true })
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

  const formId = 'mimicai-task-form'
  const requestUrl = composeRequestUrl(selectedEndpoint?.baseUrl ?? '', values.path)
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

        <nav
          aria-label="任务配置步骤"
          className="shrink-0 border-b border-border bg-(--cf-surface-recessed)/35 px-4 pt-3.5 pb-3 sm:px-5"
        >
          <ol className="grid grid-cols-5 gap-1 sm:gap-2">
            {TASK_STEPS.map((item, index) => {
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
            value={((step + 1) / TASK_STEPS.length) * 100}
            className="mt-3 h-1"
            aria-label={`已完成第 ${step + 1} 步，共 ${TASK_STEPS.length} 步`}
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
                  <p className="text-ui-2xs text-muted-foreground">最多 500 字，不影响测试执行。</p>
                  <FieldError errors={[errors.description]} />
                </Field>
              </div>

              <div className={step === 1 ? 'space-y-4' : 'hidden'}>
                <Field data-invalid={errors.gatewayId !== undefined}>
                  <Label htmlFor="task-target">目标网关</Label>
                  <NativeSelect
                    id="task-target"
                    {...form.register('gatewayId', {
                      validate: (value) => value.trim() !== '' || '请选择已有目标网关',
                    })}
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
                    目标网关集中维护在网关管理中；这里只选择已存在的网关。
                  </p>
                  <FieldError errors={[errors.gatewayId]} />
                </Field>

                <Field>
                  <Label>网关鉴权</Label>
                  <div className="flex h-(--control-md) items-center rounded-(--radius-ui-md) border border-border bg-muted/35 px-3 text-ui-sm text-muted-foreground">
                    {apiKeySummary}
                  </div>
                  <p className="text-ui-2xs text-muted-foreground">
                    API Key 只在网关管理中加密保存，不会在任务配置或任何查询接口中回显。
                  </p>
                </Field>

                <Field data-invalid={errors.protocol !== undefined}>
                  <Label htmlFor="task-protocol">协议</Label>
                  <NativeSelect
                    id="task-protocol"
                    value={protocol}
                    onChange={(event) => changeProtocol(event.target.value)}
                    aria-label="协议"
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
                    {selectedProtocol?.description ?? '选择任务使用的 AI 请求协议。'}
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

                  <Field data-invalid={errors.path !== undefined}>
                    <Label htmlFor="task-path">请求路径</Label>
                    <Input
                      id="task-path"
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
                  <Label htmlFor="task-protocol-config">协议参数 (JSON)</Label>
                  <Textarea
                    id="task-protocol-config"
                    rows={5}
                    maxLength={20_000}
                    className="min-h-28 resize-y font-mono text-ui-xs"
                    placeholder="{}"
                    aria-invalid={errors.protocolConfig !== undefined}
                    {...form.register('protocolConfig', { validate: validateProtocolConfig })}
                  />
                  <p className="text-ui-2xs text-muted-foreground">
                    必须是 JSON 对象，会合并到每次任务请求体中；模型、stream 和录制请求体字段保持优先。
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
                    <Label htmlFor="task-cassette">测试数据</Label>
                    <NativeSelect
                      id="task-cassette"
                      value={cassetteName}
                      onChange={(event) => changeCassette(event.target.value)}
                      aria-label="测试数据"
                    >
                      <NativeSelectOption value="">不使用（通用 Prompt）</NativeSelectOption>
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
                      {editing ? '留空保持当前选择。' : '选择后自动带入模型与协议路径，并循环发送原始请求。'}
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="task-profile">时延预设</Label>
                    <NativeSelect
                      id="task-profile"
                      value={profileName}
                      onChange={(event) => changeProfile(event.target.value)}
                      aria-label="时延预设"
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
                    <p className="text-ui-2xs text-muted-foreground">选择后自动填充期望延迟与速度。</p>
                  </Field>
                </div>

                {cassetteName === '' ? (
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
                    <p className="text-ui-2xs text-muted-foreground">
                      留空时按所选协议生成一条默认请求。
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

                  <Field data-invalid={errors.expectedGenerationSpeed !== undefined}>
                    <Label htmlFor="task-expected-generation-speed">期望生成速度 (tok/s)</Label>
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
                </div>
              </div>

              <div className={step === 3 ? 'space-y-5' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.concurrency !== undefined}>
                    <Label htmlFor="task-concurrency">并发</Label>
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
                    <p className="text-ui-2xs text-muted-foreground">同时执行的请求数，范围 1 到 200。</p>
                    <FieldError errors={[errors.concurrency]} />
                  </Field>

                  <Field data-invalid={errors.totalRequests !== undefined}>
                    <Label htmlFor="task-total">总请求数</Label>
                    <Input
                      id="task-total"
                      type="number"
                      min={1}
                      max={20000}
                      step="1"
                      aria-invalid={errors.totalRequests !== undefined}
                      {...form.register('totalRequests', {
                        validate: (value) => validateInteger(value, '总请求数', 1, 20_000),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">参与测试报告统计的正式请求数。</p>
                    <FieldError errors={[errors.totalRequests]} />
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
                    <p className="text-ui-2xs text-muted-foreground">不计入报告的预热请求数。</p>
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
                    <p className="text-ui-2xs text-muted-foreground">单个请求的连接与响应超时时间。</p>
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
                  <Field data-invalid={errors.baselineRequests !== undefined}>
                    <Label htmlFor="task-baseline">基础延迟探测次数</Label>
                    <Input
                      id="task-baseline"
                      type="number"
                      min={0}
                      max={200}
                      step="1"
                      aria-invalid={errors.baselineRequests !== undefined}
                      {...form.register('baselineRequests', {
                        validate: (value) => validateInteger(value, '基础延迟探测次数', 0, 200),
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">设为 0 时不执行基础延迟探测，也不会从正式请求中扣除基础延迟。</p>
                    <FieldError errors={[errors.baselineRequests]} />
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
                    <p className="text-ui-2xs text-muted-foreground">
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
                      <p className="text-ui-2xs text-muted-foreground">使用 5 段 cron 表达式，例如 */30 * * * *。</p>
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
                    <p className="text-ui-2xs text-muted-foreground">停用后定时任务不再触发，仍可手动运行。</p>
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
                          {cassetteName === ''
                            ? '通用 Prompt'
                            : `测试数据 · ${cassetteName}${selectedCassette === undefined ? '' : ` · ${selectedCassette.protocol} v${selectedCassette.version}`}`}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">时延预期</dt>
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
                        <dt className="text-ui-2xs text-muted-foreground">负载与超时</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {values.concurrency || '-'} 并发 · {values.totalRequests || '-'} 次
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          预热 {values.warmupRequests || '0'} · {values.timeoutMs || '-'} ms
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-ui-2xs text-muted-foreground">基础延迟探测</dt>
                        <dd className="mt-0.5 text-ui-xs text-foreground">
                          {Number(values.baselineRequests) > 0
                            ? `${values.baselineRequests} 次 · 同协议请求头标记`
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
