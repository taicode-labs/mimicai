import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useForm } from 'react-hook-form'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  Alert,
  AlertDescription,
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
  ExperimentSummaryGroup,
  ExperimentSummaryRow,
} from '@root/base/experiment-summary'
import {
  EXPERIMENT_STEP_CLASS_NAME,
  useExperimentSteps,
  type ExperimentStep,
} from '@root/base/experiment-steps'
import {
  defaultGatewayEndpoint,
  gatewayDefaultModel,
  preferredGatewayEndpoint,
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
  CreateTestTaskInput,
  DatasetRevisionSummary,
  DatasetProtocol,
  GatewayView,
  TestTaskView,
  TimingPreset,
  UpdateTestTaskInput,
} from '@root/services/mimicai'

export type TaskMode = 'manual' | 'once' | 'cron'

export interface TaskFormValues {
  readonly name: string
  readonly description: string
  readonly gatewayId: string
  readonly gatewayEndpointId: string
  readonly prompt: string
  readonly datasetRevisionId: string
  readonly timingPresetId: string
  readonly expectedLatencyMilliseconds: string
  readonly expectedLatencyJitter: string
  readonly expectedGenerationSpeed: string
  readonly expectedGenerationSpeedJitter: string
  readonly concurrency: string
  readonly turbo: boolean
  readonly requestsPerStage: string
  readonly warmupRequests: string
  readonly timeoutMilliseconds: string
  readonly baselineRequests: string
  readonly probeRequestsPerBatch: string
  readonly mode: TaskMode
  readonly cronExpression: string
  readonly runTime: string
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
  prompt: '',
  datasetRevisionId: '',
  timingPresetId: '',
  expectedLatencyMilliseconds: '800',
  expectedLatencyJitter: '0',
  expectedGenerationSpeed: '40',
  expectedGenerationSpeedJitter: '0',
  concurrency: '4',
  turbo: false,
  requestsPerStage: '20',
  warmupRequests: '2',
  timeoutMilliseconds: '120000',
  baselineRequests: '100',
  probeRequestsPerBatch: '1',
  mode: 'manual',
  cronExpression: '*/30 * * * *',
  runTime: '',
  streaming: true,
  enabled: true,
}

const TASK_STEPS: readonly ExperimentStep<TaskFormValues>[] = [
  {
    key: 'basic',
    label: '基础',
    title: '任务基础信息',
    description: '为任务命名并补充说明，后续可以在任务列表和测试报告中快速辨认。',
    fields: ['name', 'description'],
  },
  {
    key: 'gateway',
    label: '网关',
    title: '目标网关',
    description: '选择目标网关和本次执行入口；接口协议由网关统一管理。',
    fields: ['gatewayId', 'gatewayEndpointId'],
  },
  {
    key: 'request',
    label: '请求',
    title: '请求内容与模拟基准',
    description: '选择测试数据或通用 Prompt，并设定模拟基准延迟与生成速度。',
    fields: [
      'streaming',
      'datasetRevisionId',
      'prompt',
      'timingPresetId',
      'expectedLatencyMilliseconds',
      'expectedLatencyJitter',
      'expectedGenerationSpeed',
      'expectedGenerationSpeedJitter',
    ],
  },
  {
    key: 'load',
    label: '负载',
    title: '负载与基线',
    description: '控制请求规模，并设置启动基线与后续批次穿插的延迟探测。',
    fields: [
      'concurrency',
      'turbo',
      'requestsPerStage',
      'warmupRequests',
      'timeoutMilliseconds',
      'baselineRequests',
      'probeRequestsPerBatch',
    ],
  },
  {
    key: 'schedule',
    label: '调度',
    title: '调度与确认',
    description: '选择任务触发方式与状态，提交前核对关键配置。',
    fields: ['mode', 'cronExpression', 'runTime', 'enabled'],
  },
]

interface TaskFormDialogProps {
  readonly open: boolean
  readonly task: TestTaskView | null
  readonly template: TestTaskView | null
  readonly gateways: readonly GatewayView[]
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly timingPresets: readonly TimingPreset[]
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
  const specification = task.experimentSpecification
  return {
    name: task.name,
    description: task.description ?? '',
    gatewayId: specification.gatewayEndpoint.gatewayId,
    gatewayEndpointId: specification.gatewayEndpoint.id,
    prompt: specification.requestConfiguration.prompt ?? '',
    datasetRevisionId: specification.datasetRevision?.id ?? '',
    timingPresetId: specification.measurementConfiguration.timingPresetId ?? '',
    expectedLatencyMilliseconds: String(
      specification.measurementConfiguration.expectedLatencyMilliseconds,
    ),
    expectedLatencyJitter: String(
      specification.measurementConfiguration.expectedLatencyJitter,
    ),
    expectedGenerationSpeed: String(
      specification.measurementConfiguration.expectedGenerationSpeed,
    ),
    expectedGenerationSpeedJitter: String(
      specification.measurementConfiguration.expectedGenerationSpeedJitter,
    ),
    concurrency: String(specification.executionConfiguration.concurrency),
    turbo: specification.executionConfiguration.turbo,
    requestsPerStage: String(specification.executionConfiguration.requestsPerStage),
    warmupRequests: String(specification.executionConfiguration.warmupRequests),
    timeoutMilliseconds: String(
      specification.executionConfiguration.timeoutMilliseconds,
    ),
    baselineRequests: String(specification.measurementConfiguration.baselineRequests),
    probeRequestsPerBatch: String(
      specification.measurementConfiguration.probeRequestsPerBatch,
    ),
    mode: task.mode === 'once' || task.mode === 'cron' ? task.mode : 'manual',
    cronExpression: task.cronExpression ?? '*/30 * * * *',
    runTime: task.mode === 'once' ? toDateTimeLocal(task.nextRunTime) : '',
    streaming: specification.requestConfiguration.streaming,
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

function buildTaskBody(form: TaskFormValues, model: string): TaskSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('任务名称不能为空')

  const gatewayEndpointId = form.gatewayEndpointId.trim()
  if (gatewayEndpointId === '') throw new Error('请选择本次执行使用的协议入口')

  const normalizedModel = model.trim()
  if (normalizedModel === '') {
    throw new Error('请先在网关管理中为目标网关配置默认模型')
  }

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const concurrency = parseInteger(form.concurrency, '并发', 1, 200)
  const requestsPerStage = parseInteger(form.requestsPerStage, '请求数', 1, 20_000)
  const warmupRequests = parseInteger(form.warmupRequests, '预热请求', 0, 2000)
  const timeoutMilliseconds = parseInteger(
    form.timeoutMilliseconds,
    '超时',
    1000,
    600_000,
  )
  const expectedLatencyMilliseconds = parseInteger(
    form.expectedLatencyMilliseconds,
    '模拟基准延迟',
    0,
    600_000,
  )
  const baselineRequests = parseInteger(form.baselineRequests, '启动基线探测', 0, 200)
  const probeRequestsPerBatch = parseInteger(form.probeRequestsPerBatch, '每批穿插探测', 0, 20)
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
    throw new Error('模拟基准生成速度必须是大于 0 且不超过 100000 的数字')
  }

  if (form.mode === 'cron' && form.cronExpression.trim() === '') {
    throw new Error('定时任务必须填写 cron 表达式')
  }

  let runTime: string | undefined
  if (form.mode === 'once') {
    if (form.runTime === '') throw new Error('单次任务必须填写执行时间')
    const date = new Date(form.runTime)
    if (Number.isNaN(date.getTime())) throw new Error('执行时间格式不正确')
    runTime = date.toISOString()
  }

  const datasetRevisionId = form.datasetRevisionId.trim() || null
  const timingPresetId = form.timingPresetId.trim() || null
  const prompt = form.prompt.trim() || undefined
  const description = form.description.trim() || undefined

  const common = {
    name,
    description,
    experimentSpecification: {
      gatewayEndpointId,
      datasetRevisionId,
      requestConfiguration: {
        model: normalizedModel,
        prompt,
        streaming: form.streaming,
      },
      executionConfiguration: {
        concurrency,
        turbo: form.turbo,
        requestsPerStage,
        warmupRequests,
        timeoutMilliseconds,
      },
      measurementConfiguration: {
        timingPresetId,
        expectedLatencyMilliseconds,
        expectedLatencyJitter,
        expectedGenerationSpeed,
        expectedGenerationSpeedJitter,
        baselineRequests,
        probeRequestsPerBatch,
      },
    },
    mode: form.mode,
    cronExpression: form.mode === 'cron' ? form.cronExpression.trim() : undefined,
    runTime,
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

function scheduleLabel(values: TaskFormValues): string {
  if (values.mode === 'once') {
    return values.runTime === '' ? '单次 · 未设置时间' : `单次 · ${values.runTime.replace('T', ' ')}`
  }
  if (values.mode === 'cron') {
    return `Cron · ${values.cronExpression.trim() || '未填写表达式'}`
  }
  return '手动触发'
}

export function TaskFormDialog(props: TaskFormDialogProps) {
  const {
    open,
    task,
    template,
    gateways,
    datasetRevisions,
    timingPresets,
    protocols,
    saving,
    onOpenChange,
    onSubmit,
    onManageGateways,
  } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<TaskFormValues>({
    defaultValues: EMPTY_TASK,
  })
  const steps = useExperimentSteps(form, TASK_STEPS)
  const resetSteps = steps.reset
  // 后台刷新列表时不能重置用户正在填写的步骤和字段。
  const initializationKey = useRef<string | null>(null)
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
    const nextKey = task !== null
      ? `edit:${task.id}`
      : template !== null
        ? `copy:${template.id}`
        : 'create'
    if (initializationKey.current === nextKey) return
    initializationKey.current = nextKey
    setSubmitError(null)
    resetSteps()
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
    form.reset({
      ...EMPTY_TASK,
      gatewayId: initialGateway?.id ?? '',
      gatewayEndpointId: initialEndpoint?.id ?? '',
    })
  }, [form, gateways, open, protocols, resetSteps, task, template])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = task !== null
  const copying = template !== null
  const step = steps.current
  const lastStep = steps.last
  const currentStep = steps.currentStep
  const formScrollRef = useRef<HTMLDivElement>(null)
  const currentStepErrors = currentStep.fields
    .map((field) => form.getFieldState(field, form.formState).error?.message)
    .filter((message): message is string => message !== undefined)
  const gatewayEndpointId = values.gatewayEndpointId
  const datasetRevisionId = values.datasetRevisionId
  const timingPresetId = values.timingPresetId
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

  const compatibleDatasetRevisions = selectedEndpoint === undefined
    ? []
    : datasetRevisions.filter((item) => item.protocol === selectedEndpoint.protocol)
  const missingDatasetRevision = datasetRevisionId !== ''
    && !compatibleDatasetRevisions.some((item) => item.id === datasetRevisionId)
  const missingTimingPreset = timingPresetId !== ''
    && !timingPresets.some((item) => item.id === timingPresetId)
  const selectedDatasetRevision = compatibleDatasetRevisions.find(
    (item) => item.id === datasetRevisionId,
  )
  const selectedTimingPreset = timingPresets.find((item) => item.id === timingPresetId)

  useEffect(() => {
    if (!open || formScrollRef.current === null) return
    formScrollRef.current.scrollTop = 0
  }, [open, step])

  const changeTimingPreset = (value: string) => {
    const selected = timingPresets.find((item) => item.id === value)
    form.setValue('timingPresetId', value, { shouldDirty: true, shouldValidate: true })
    if (selected !== undefined) {
      form.setValue(
        'expectedLatencyMilliseconds',
        String(selected.latencyMilliseconds),
        { shouldDirty: true, shouldValidate: true },
      )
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
    if (
      selectedDatasetRevision !== undefined
      && selectedDatasetRevision.protocol !== nextEndpoint.protocol
    ) {
      form.setValue('datasetRevisionId', '', { shouldDirty: true, shouldValidate: true })
    }
  }

  const changeGateway = (value: string) => {
    form.setValue('gatewayId', value, { shouldDirty: true, shouldValidate: true })
    const nextGateway = configuredGateways.find((gateway) => gateway.id === value)
    if (nextGateway === undefined) {
      form.setValue('gatewayEndpointId', '', { shouldDirty: true, shouldValidate: true })
      return
    }
    const nextEndpoint = preferredGatewayEndpoint(nextGateway, [
      selectedDatasetRevision?.protocol,
      selectedEndpoint?.protocol,
    ])
    if (nextEndpoint !== null) changeEndpoint(nextEndpoint.id)
  }

  const changeStreaming = (checked: boolean) => {
    form.setValue('streaming', checked, { shouldDirty: true, shouldValidate: true })
  }

  const changeDatasetRevision = (value: string) => {
    form.setValue('datasetRevisionId', value, { shouldDirty: true, shouldValidate: true })
  }

  const changeMode = (value: TaskMode) => {
    form.setValue('mode', value, { shouldDirty: true, shouldValidate: true })
    window.setTimeout(() => {
      void form.trigger(['cronExpression', 'runTime'])
    }, 0)
  }

  function openStep(index: number) {
    setSubmitError(null)
    void steps.select(index)
  }

  async function goNext() {
    setSubmitError(null)
    await steps.next()
  }

  function goBack() {
    if (step === 0) return
    setSubmitError(null)
    steps.previous()
  }

  async function submitForm() {
    setSubmitError(null)
    if (!await steps.validateAll()) return

    const model = gatewayDefaultModel(selectedGateway)
    if (model === null) {
      setSubmitError('请先在网关管理中为目标网关配置默认模型')
      void steps.select(1)
      return
    }

    try {
      await onSubmit(buildTaskBody(form.getValues(), model))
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
  const selectedGatewayModel = gatewayDefaultModel(selectedGateway)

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
          className={EXPERIMENT_STEP_CLASS_NAME}
          steps={TASK_STEPS}
          current={step}
          completed={steps.completed}
          onSelect={openStep}
        />

        <DialogBody className="flex min-h-0 flex-col overflow-hidden p-0">
          <form id={formId} className="flex h-full min-h-0 flex-col" onSubmit={handleFormSubmit}>
            <div ref={formScrollRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
              {submitError === null ? null : (
                <Alert variant="destructive" className="mb-4">
                  <AlertDescription>{submitError}</AlertDescription>
                </Alert>
              )}
              {currentStepErrors.length === 0 ? null : (
                <Alert variant="destructive" className="mb-4">
                  <TriangleAlertIcon />
                  <AlertDescription>
                    当前步骤有 {currentStepErrors.length} 项需要修正：{currentStepErrors[0]}
                  </AlertDescription>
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

                {selectedGateway !== undefined && selectedGatewayModel === null ? (
                  <Alert variant="destructive">
                    <TriangleAlertIcon />
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                      <span>当前网关尚未配置默认模型，请先在网关管理中补充。</span>
                      <Button type="button" variant="outline" size="sm" onClick={onManageGateways}>
                        前往网关管理
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : null}
              </div>

              <div className={step === 2 ? 'space-y-4' : 'hidden'}>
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

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <Label htmlFor="task-dataset-revision">测试数据</Label>
                    <NativeSelect
                      id="task-dataset-revision"
                      value={datasetRevisionId}
                      onChange={(event) => changeDatasetRevision(event.target.value)}
                      aria-label="测试数据"
                    >
                      <NativeSelectOption value="">通用 Prompt（协议合成）</NativeSelectOption>
                      {missingDatasetRevision ? (
                        <NativeSelectOption value={datasetRevisionId}>
                          {datasetRevisionId}（不可用）
                        </NativeSelectOption>
                      ) : null}
                      {compatibleDatasetRevisions.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.datasetName} · v{item.version} · 请求 {formatBytes(item.requestBytes)} / 响应 {formatBytes(item.responseBytes)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">
                      {editing
                        ? '留空保持当前选择；通用 Prompt 会按协议构造请求并合成合法响应。'
                        : '选择后循环发送录制请求；未选择时按协议构造请求并合成合法响应。'}
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="task-timing-preset">时延预设</Label>
                    <NativeSelect
                      id="task-timing-preset"
                      value={timingPresetId}
                      onChange={(event) => changeTimingPreset(event.target.value)}
                      aria-label="时延预设"
                    >
                      <NativeSelectOption value="">自定义</NativeSelectOption>
                      {missingTimingPreset ? (
                        <NativeSelectOption value={timingPresetId}>
                          {timingPresetId}（不可用）
                        </NativeSelectOption>
                      ) : null}
                      {timingPresets.map((item) => (
                        <NativeSelectOption key={item.id} value={item.id}>
                          {item.name} · {formatMs(item.latencyMilliseconds)} / {formatSpeed(item.generationSpeed, labels.speedUnit)}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-xs text-muted-foreground">选择后自动填充模拟基准延迟与生成速度。</p>
                  </Field>
                </div>

                {datasetRevisionId === '' ? (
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
                      {selectedDatasetRevision === undefined ? (
                        `当前测试数据「${datasetRevisionId}」不可用，请重新选择。`
                      ) : (
                        <div className="space-y-1.5">
                          <div className="font-medium text-foreground">
                            {selectedDatasetRevision.datasetName}
                            <span className="ml-2 font-mono text-ui-2xs text-muted-foreground">
                              v{selectedDatasetRevision.version}
                            </span>
                          </div>
                          {selectedDatasetRevision.description === null ? null : (
                            <div>{selectedDatasetRevision.description}</div>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-ui-2xs">
                            <span>
                              协议 {protocolById.get(selectedDatasetRevision.protocol)?.title ?? selectedDatasetRevision.protocol}
                            </span>
                            <span>请求 {formatBytes(selectedDatasetRevision.requestBytes)}</span>
                            <span>响应 {formatBytes(selectedDatasetRevision.responseBytes)}</span>
                            <span>{selectedDatasetRevision.entryCount} 条请求</span>
                          </div>
                        </div>
                      )}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <Field data-invalid={errors.expectedLatencyMilliseconds !== undefined}>
                    <Label htmlFor="task-expected-latency">模拟基准延迟 (ms)</Label>
                    <Input
                      id="task-expected-latency"
                      type="number"
                      min={0}
                      max={600000}
                      step="1"
                      aria-invalid={errors.expectedLatencyMilliseconds !== undefined}
                      {...form.register('expectedLatencyMilliseconds', {
                        validate: (value) => validateInteger(value, '模拟基准延迟', 0, 600_000),
                      })}
                    />
                    <FieldError errors={[errors.expectedLatencyMilliseconds]} />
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
                    <Label htmlFor="task-expected-generation-speed">模拟基准生成速度 ({labels.speedUnit})</Label>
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
                            : '模拟基准生成速度必须是大于 0 且不超过 100000 的数字'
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

                {selectedTimingPreset === undefined ? null : (
                  <Alert variant="muted">
                    <AlertDescription>
                      预设「{selectedTimingPreset.name}」：模拟基准延迟 {formatMs(selectedTimingPreset.latencyMilliseconds)}，模拟基准生成速度{' '}
                      {formatSpeed(selectedTimingPreset.generationSpeed, labels.speedUnit)}，模拟基准延迟抖动{' '}
                      {formatPercent(selectedTimingPreset.latencyJitter)}，生成速度抖动{' '}
                      {formatPercent(selectedTimingPreset.generationSpeedJitter)}。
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

                  <Field data-invalid={errors.timeoutMilliseconds !== undefined}>
                    <Label htmlFor="task-timeout">超时 (ms)</Label>
                    <Input
                      id="task-timeout"
                      type="number"
                      min={1000}
                      max={600000}
                      step="1000"
                      aria-invalid={errors.timeoutMilliseconds !== undefined}
                      {...form.register('timeoutMilliseconds', {
                        validate: (value) => validateInteger(value, '超时', 1000, 600_000),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">单个请求的连接与响应超时时间。</p>
                    <FieldError errors={[errors.timeoutMilliseconds]} />
                  </Field>
                </div>

                <div className="border-t border-border pt-4">
                  <div className="mb-3">
                    <h4 className="text-ui-sm font-semibold text-foreground">基础延迟探测</h4>
                    <p className="mt-0.5 text-ui-xs text-muted-foreground">
                      使用当前协议路径与流式设置，通过 <code className="font-mono">x-mimicai-baseline: 1</code> 发送最小合法请求并立即获得合法响应。
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field data-invalid={errors.baselineRequests !== undefined}>
                      <Label htmlFor="task-baseline-requests">启动基线探测</Label>
                      <Input
                        id="task-baseline-requests"
                        type="number"
                        min={0}
                        max={200}
                        step="1"
                        aria-invalid={errors.baselineRequests !== undefined}
                        {...form.register('baselineRequests', {
                          validate: (value) => validateInteger(value, '启动基线探测', 0, 200),
                        })}
                      />
                      <p className="text-ui-xs text-muted-foreground">
                        每次任务启动或每个负载阶段开始时先执行；推荐 100 次，低于 100 次会降低归因可信度。
                      </p>
                      <FieldError errors={[errors.baselineRequests]} />
                    </Field>

                    <Field data-invalid={errors.probeRequestsPerBatch !== undefined}>
                      <Label htmlFor="task-batch-probes">每批穿插探测</Label>
                      <Input
                        id="task-batch-probes"
                        type="number"
                        min={0}
                        max={20}
                        step="1"
                        aria-invalid={errors.probeRequestsPerBatch !== undefined}
                        {...form.register('probeRequestsPerBatch', {
                          validate: (value) => validateInteger(value, '每批穿插探测', 0, 20),
                        })}
                      />
                      <p className="text-ui-xs text-muted-foreground">
                        启动基线达标后，每个后续并发批次开始前追加；默认 1 次，0 表示不穿插。
                      </p>
                      <FieldError errors={[errors.probeRequestsPerBatch]} />
                    </Field>
                  </div>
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
                    <Field data-invalid={errors.runTime !== undefined}>
                      <Label htmlFor="task-run-at">执行时间</Label>
                      <Input
                        id="task-run-at"
                        type="datetime-local"
                        aria-invalid={errors.runTime !== undefined}
                        {...form.register('runTime', {
                          validate: (value) => (
                            form.getValues('mode') !== 'once'
                              || value !== ''
                              || '单次任务必须填写执行时间'
                          ),
                        })}
                      />
                      <FieldError errors={[errors.runTime]} />
                    </Field>
                  ) : mode === 'cron' ? (
                    <Field data-invalid={errors.cronExpression !== undefined}>
                      <Label htmlFor="task-cron">Cron 表达式</Label>
                      <Input
                        id="task-cron"
                        autoComplete="off"
                        maxLength={120}
                        className="font-mono"
                        placeholder="*/30 * * * *"
                        aria-invalid={errors.cronExpression !== undefined}
                        {...form.register('cronExpression', {
                          validate: (value) => (
                            form.getValues('mode') !== 'cron'
                              || value.trim() !== ''
                              || '定时任务必须填写 cron 表达式'
                          ),
                        })}
                      />
                      <p className="text-ui-xs text-muted-foreground">使用 5 段 cron 表达式，例如 */30 * * * *。</p>
                      <FieldError errors={[errors.cronExpression]} />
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
                  <div className="mb-4">
                    <h4 className="text-ui-sm font-semibold text-foreground">配置核对</h4>
                    <p className="mt-0.5 text-ui-xs text-muted-foreground">
                      确认测量对象、模拟内容与执行计划后提交任务。
                    </p>
                  </div>
                  <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                    <ExperimentSummaryGroup title="测量对象">
                      <ExperimentSummaryRow label="任务">{values.name.trim() || '未填写'}</ExperimentSummaryRow>
                      <ExperimentSummaryRow label="网关">{selectedGateway?.name ?? '未选择网关'}</ExperimentSummaryRow>
                      <ExperimentSummaryRow label="协议入口" mono>
                        {selectedEndpoint?.baseUrl ?? '未选择入口'}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="协议">
                        {selectedProtocol?.title ?? '未选择协议'}
                      </ExperimentSummaryRow>
                    </ExperimentSummaryGroup>

                    <ExperimentSummaryGroup title="模拟内容">
                      <ExperimentSummaryRow label="请求内容">
                        {datasetRevisionId === ''
                          ? '通用 Prompt'
                          : `测试数据 · ${selectedDatasetRevision?.datasetName ?? datasetRevisionId}${selectedDatasetRevision === undefined ? '' : ` · ${protocolById.get(selectedDatasetRevision.protocol)?.title ?? selectedDatasetRevision.protocol} v${selectedDatasetRevision.version}`}`}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="响应方式">
                        {streaming ? 'SSE 流式' : 'JSON 非流式'}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="时延预设">
                        {selectedTimingPreset?.name ?? '自定义'}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="基准延迟">
                        {values.expectedLatencyMilliseconds.trim() === ''
                          ? '-'
                          : formatMs(Number(values.expectedLatencyMilliseconds))}
                        {' ± '}
                        {values.expectedLatencyJitter.trim() === ''
                          ? '-'
                          : formatPercent(Number(values.expectedLatencyJitter))}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="生成速度">
                        {values.expectedGenerationSpeed.trim() === ''
                          ? '-'
                          : formatSpeed(Number(values.expectedGenerationSpeed), labels.speedUnit)}
                        {' ± '}
                        {values.expectedGenerationSpeedJitter.trim() === ''
                          ? '-'
                          : formatPercent(Number(values.expectedGenerationSpeedJitter))}
                      </ExperimentSummaryRow>
                    </ExperimentSummaryGroup>

                    <ExperimentSummaryGroup title="执行计划">
                      <ExperimentSummaryRow label="负载模式">
                        {turbo ? 'Turbo 阶梯压测' : '固定并发'}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="并发与规模">
                        {turbo
                          ? `${values.concurrency || '-'} 起并发翻倍 · 每级 ${values.requestsPerStage || '-'} 次`
                          : `${values.concurrency || '-'} 并发 · ${values.requestsPerStage || '-'} 次`}
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="预热与超时">
                        预热 {values.warmupRequests.trim() === '' ? '-' : values.warmupRequests}
                        {' · '}
                        {values.timeoutMilliseconds || '-'} ms
                      </ExperimentSummaryRow>
                      <ExperimentSummaryRow label="基础探测">
                        启动基线 {values.baselineRequests || '-'} 次 · 每批穿插{' '}
                        {values.probeRequestsPerBatch || '-'} 次
                      </ExperimentSummaryRow>
                    </ExperimentSummaryGroup>

                    <ExperimentSummaryGroup title="调度">
                      <ExperimentSummaryRow label="触发方式">{scheduleLabel(values)}</ExperimentSummaryRow>
                      <ExperimentSummaryRow label="生效状态">
                        {enabled ? '已启用' : '已停用'}
                      </ExperimentSummaryRow>
                    </ExperimentSummaryGroup>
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
              下一步：{TASK_STEPS[step + 1]?.label}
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
