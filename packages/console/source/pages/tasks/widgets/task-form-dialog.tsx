import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  GaugeIcon,
  TriangleAlertIcon,
  ZapIcon,
} from 'lucide-react'

import { getErrorMessage } from '@taicode/common-base/error'
import { formatMs } from '@taicode/common-base/format'
import { FormDialog } from '@taicode/common-web/components/form-dialog'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import {
  Alert,
  AlertDescription,
  Button,
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldTitle,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
  Step,
  Switch,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import {
  ExperimentRequestSection,
  type ExperimentResponseSource,
} from '@root/base/experiment-request-section'
import { ExperimentSummary } from '@root/base/experiment-summary'
import {
  EXPERIMENT_STEP_CLASS_NAME,
  useExperimentSteps,
  type ExperimentStep,
} from '@root/base/experiment-steps'
import {
  defaultGatewayEndpoint,
  defaultTimingPreset,
  gatewayDefaultModel,
  preferredGatewayEndpoint,
  validateInteger,
} from '@root/base/execution-form'
import { FormAdvancedSection } from '@root/base/form-advanced-section'
import { GatewayEndpointSelector } from '@root/base/gateway-endpoint-selector'
import {
  TaskScheduleFields,
  TaskScheduleModeSelector,
} from '@root/base/schedule-controls'
import {
  taskScheduleCronExpression,
  taskScheduleMode,
  taskScheduleRunTime,
  taskScheduleSummary,
  taskScheduleValidation,
  type TaskMode,
} from '@root/base/schedule-modes'
import { formatSpeed } from '@root/format'
import { measurementLabels } from '@root/measurement'

import type {
  CreateTestTaskInput,
  DatasetProtocol,
  DatasetRevisionSummary,
  GatewayView,
  ResponseSampleSummary,
  TestTaskView,
  TimingPreset,
  UpdateTestTaskInput,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

export interface TaskFormValues {
  readonly name: string
  readonly description: string
  readonly gatewayId: string
  readonly gatewayEndpointId: string
  readonly prompt: string
  readonly requestDatasetRevisionId: string
  readonly responseSource: ExperimentResponseSource
  readonly responseSampleId: string
  readonly timingPresetId: string
  readonly expectedLatencyMilliseconds: string
  readonly expectedLatencyJitter: string
  readonly expectedGenerationSpeed: string
  readonly expectedGenerationSpeedJitter: string
  readonly concurrency: string
  readonly turbo: boolean
  readonly requestsPerStage: string
  readonly timeoutMilliseconds: string
  readonly startupComparisonGroupCount: string
  readonly mode: TaskMode
  readonly cronExpression: string
  readonly runTime: string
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
  requestDatasetRevisionId: '',
  responseSource: 'generated',
  responseSampleId: '',
  timingPresetId: '',
  expectedLatencyMilliseconds: '10000',
  expectedLatencyJitter: '0',
  expectedGenerationSpeed: '150',
  expectedGenerationSpeedJitter: '0',
  concurrency: '4',
  turbo: false,
  requestsPerStage: '20',
  timeoutMilliseconds: '120000',
  startupComparisonGroupCount: '100',
  mode: 'manual',
  cronExpression: '*/30 * * * *',
  runTime: '',
  enabled: true,
}

const TASK_STEPS: readonly ExperimentStep<TaskFormValues>[] = [
  {
    key: 'basic',
    get label() { return translate("基础") },
    get title() { return translate("任务对象") },
    get description() { return translate("为任务命名，并选择被测网关与本次执行的协议入口。") },
    fields: ['name', 'description', 'gatewayId', 'gatewayEndpointId'],
  },
  {
    key: 'request',
    get label() { return translate("请求") },
    get title() { return translate("测试请求与模拟基准") },
    get description() { return translate("选择请求数据与模拟节奏。") },
    fields: [
      'requestDatasetRevisionId',
      'responseSource',
      'responseSampleId',
      'prompt',
      'timingPresetId',
      'expectedLatencyMilliseconds',
      'expectedLatencyJitter',
      'expectedGenerationSpeed',
      'expectedGenerationSpeedJitter',
    ],
  },
  {
    key: 'runtime',
    get label() { return translate("运行") },
    get title() { return translate("负载与调度") },
    get description() { return translate("设置请求规模、触发方式与运行状态。") },
    fields: [
      'concurrency',
      'turbo',
      'requestsPerStage',
      'timeoutMilliseconds',
      'startupComparisonGroupCount',
      'mode',
      'cronExpression',
      'runTime',
      'enabled',
    ],
  },
  {
    key: 'confirm',
    get label() { return translate("确认") },
    get title() { return translate("确认任务配置") },
    get description() { return translate("核对关键配置后提交任务。") },
    fields: [],
  },
]

interface TaskFormDialogProps {
  readonly open: boolean
  readonly task: TestTaskView | null
  readonly template: TestTaskView | null
  readonly gateways: readonly GatewayView[]
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly responseSamples: readonly ResponseSampleSummary[]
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
    requestDatasetRevisionId: specification.requestDatasetRevision?.id ?? '',
    responseSource: specification.responseSource,
    responseSampleId: specification.responseSample?.id ?? '',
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
    timeoutMilliseconds: String(
      specification.executionConfiguration.timeoutMilliseconds,
    ),
    startupComparisonGroupCount: String(
      specification.measurementConfiguration.startupComparisonGroupCount,
    ),
    mode: task.mode === 'once' || task.mode === 'cron' ? task.mode : 'manual',
    cronExpression: task.cronExpression ?? '*/30 * * * *',
    runTime: task.mode === 'once' ? toDateTimeLocal(task.runTime) : '',
    enabled: task.enabled,
  }
}

function toCopiedFormValues(template: TestTaskView): TaskFormValues {
  const values = toFormValues(template)
  return {
    ...values,
    name: translate("{value0} 副本", { value0: (template.name) }),
    enabled: values.mode === 'manual' ? values.enabled : false,
  }
}

function parseJitter(value: string, label: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(translate("{value0}必须是 0 到 1 之间的数字", { value0: (label) }))
  }
  return parsed
}

function buildTaskBody(form: TaskFormValues, model: string): TaskSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error(translate("任务名称不能为空"))

  const gatewayEndpointId = form.gatewayEndpointId.trim()
  if (gatewayEndpointId === '') throw new Error(translate("请选择本次执行使用的协议入口"))

  const normalizedModel = model.trim()
  if (normalizedModel === '') {
    throw new Error(translate("请先在网关管理中为目标网关配置默认模型"))
  }

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const concurrency = parseInteger(form.concurrency, translate("并发"), 1, 200)
  const requestsPerStage = parseInteger(form.requestsPerStage, translate("请求数"), 1, 20_000)
  const timeoutMilliseconds = parseInteger(
    form.timeoutMilliseconds,
    translate("超时"),
    1000,
    600_000,
  )
  const expectedLatencyMilliseconds = parseInteger(
    form.expectedLatencyMilliseconds,
    translate("模拟基准延迟"),
    0,
    600_000,
  )
  const startupComparisonGroupCount = parseInteger(
    form.startupComparisonGroupCount,
    translate("启动预检组"),
    0,
    200,
  )
  const expectedLatencyJitter = parseJitter(form.expectedLatencyJitter, translate("延迟抖动"))
  const expectedGenerationSpeedJitter = parseJitter(
    form.expectedGenerationSpeedJitter,
    translate("速度抖动"),
  )

  const expectedGenerationSpeed = Number(form.expectedGenerationSpeed)
  if (
    !Number.isFinite(expectedGenerationSpeed)
    || expectedGenerationSpeed <= 0
    || expectedGenerationSpeed > 100_000
  ) {
    throw new Error(translate("模拟基准生成速度必须是大于 0 且不超过 100000 的数字"))
  }

  const scheduleError = taskScheduleValidation(form)
  if (scheduleError !== null) throw new Error(scheduleError)

  const requestDatasetRevisionId = form.requestDatasetRevisionId.trim() || null
  const responseSource = form.responseSource
  const responseSampleId = form.responseSampleId.trim() || null
  if (responseSource === 'sample' && responseSampleId === null) {
    throw new Error(translate("指定响应样本时必须选择响应样本"))
  }
  if (responseSource === 'generated' && responseSampleId !== null) {
    throw new Error(translate("自动生成响应时不能指定响应样本"))
  }
  const timingPresetId = form.timingPresetId.trim() || null
  const prompt = form.prompt.trim() || undefined
  const description = form.description.trim() || undefined

  const common = {
    name,
    description,
    experimentSpecification: {
      gatewayEndpointId,
      requestDatasetRevisionId,
      responseSource,
      responseSampleId: responseSource === 'sample' ? responseSampleId : null,
      requestConfiguration: {
        model: normalizedModel,
        prompt,
      },
      executionConfiguration: {
        concurrency,
        turbo: form.turbo,
        requestsPerStage,
        timeoutMilliseconds,
      },
      measurementConfiguration: {
        timingPresetId,
        expectedLatencyMilliseconds,
        expectedLatencyJitter,
        expectedGenerationSpeed,
        expectedGenerationSpeedJitter,
        startupComparisonGroupCount,
      },
    },
    mode: form.mode,
    cronExpression: taskScheduleCronExpression(form),
    runTime: taskScheduleRunTime(form),
    enabled: form.enabled,
  }

  return {
    create: common,
    update: common,
  }
}

export function TaskFormDialog(props: TaskFormDialogProps) {
  const {
    open,
    task,
    template,
    gateways,
    datasetRevisions,
    responseSamples,
    timingPresets,
    protocols,
    saving,
    onOpenChange,
    onSubmit,
    onManageGateways,
  } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const form = useForm<TaskFormValues>({ defaultValues: EMPTY_TASK })
  const steps = useExperimentSteps(form, TASK_STEPS)
  const resetSteps = steps.reset
  const initializationKey = useRef<string | null>(null)
  const gatewayDefaultsApplied = useRef(false)
  const timingDefaultsApplied = useRef(false)
  const formScrollRef = useRef<HTMLDivElement>(null)

  form.register('gatewayId', {
    validate: (value) => value.trim() !== '' || translate("请选择目标网关"),
  })
  form.register('gatewayEndpointId', {
    validate: (value) => value.trim() !== '' || translate("请选择本次执行使用的协议入口"),
  })
  form.register('responseSource', {
    validate: (value) => value === 'generated' || value === 'sample'
      ? true
      : translate("请选择响应来源"),
  })
  form.register('responseSampleId', {
    validate: (value) => (
      form.getValues().responseSource !== 'sample'
      || value.trim() !== ''
      || translate("请选择响应样本")
    ),
  })

  useEffect(() => {
    if (!open) {
      initializationKey.current = null
      gatewayDefaultsApplied.current = false
      timingDefaultsApplied.current = false
      return
    }
    const nextKey = task !== null
      ? `edit:${task.id}`
      : template !== null
        ? `copy:${template.id}`
        : 'create'
    if (initializationKey.current === nextKey) return
    initializationKey.current = nextKey
    gatewayDefaultsApplied.current = false
    timingDefaultsApplied.current = false
    setSubmitError(null)
    setAdvancedOpen(false)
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
    const initialPreset = defaultTimingPreset(timingPresets)
    form.reset({
      ...EMPTY_TASK,
      gatewayId: initial?.gateway.id ?? '',
      gatewayEndpointId: initial?.endpoint.id ?? '',
      timingPresetId: initialPreset?.id ?? '',
      expectedLatencyMilliseconds: String(
        initialPreset?.latencyMilliseconds ?? EMPTY_TASK.expectedLatencyMilliseconds,
      ),
      expectedLatencyJitter: String(
        initialPreset?.latencyJitter ?? EMPTY_TASK.expectedLatencyJitter,
      ),
      expectedGenerationSpeed: String(
        initialPreset?.generationSpeed ?? EMPTY_TASK.expectedGenerationSpeed,
      ),
      expectedGenerationSpeedJitter: String(
        initialPreset?.generationSpeedJitter ?? EMPTY_TASK.expectedGenerationSpeedJitter,
      ),
    })
  }, [form, gateways, open, resetSteps, task, template, timingPresets])

  useEffect(() => {
    if (!open || task !== null || template !== null) return
    const current = form.getValues()
    if (!gatewayDefaultsApplied.current && gateways.length > 0) {
      const initial = defaultGatewayEndpoint(gateways)
      if (current.gatewayId === '' && initial !== null) {
        form.setValue('gatewayId', initial.gateway.id)
        if (current.gatewayEndpointId === '') {
          form.setValue('gatewayEndpointId', initial.endpoint.id)
        }
      }
      gatewayDefaultsApplied.current = true
    }
    if (!timingDefaultsApplied.current && timingPresets.length > 0) {
      const initialPreset = defaultTimingPreset(timingPresets)
      if (current.timingPresetId === '' && initialPreset !== undefined) {
        form.setValue('timingPresetId', initialPreset.id)
        form.setValue('expectedLatencyMilliseconds', String(initialPreset.latencyMilliseconds))
        form.setValue('expectedLatencyJitter', String(initialPreset.latencyJitter))
        form.setValue('expectedGenerationSpeed', String(initialPreset.generationSpeed))
        form.setValue('expectedGenerationSpeedJitter', String(initialPreset.generationSpeedJitter))
      }
      timingDefaultsApplied.current = true
    }
  }, [form, gateways, open, task, template, timingPresets])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = task !== null
  const copying = template !== null
  const step = steps.current
  const lastStep = steps.last
  const currentStep = steps.currentStep
  const currentStepErrors = currentStep.fields
    .map((field) => form.getFieldState(field, form.formState).error?.message)
    .filter((message): message is string => message !== undefined)
  const protocolById = new Map(protocols.map((item) => [item.id, item]))
  const configuredGateways = gateways.filter((gateway) => gateway.endpoints.length > 0)
  const selectedGateway = gateways.find((gateway) => gateway.id === values.gatewayId)
    ?? gateways.find((gateway) => (
      gateway.endpoints.some((endpoint) => endpoint.id === values.gatewayEndpointId)
    ))
  const selectedEndpoint = selectedGateway?.endpoints.find(
    (endpoint) => endpoint.id === values.gatewayEndpointId,
  )
  const selectedProtocol = selectedEndpoint === undefined
    ? undefined
    : protocolById.get(selectedEndpoint.protocol)
  const selectedGatewayModel = gatewayDefaultModel(selectedGateway)
  const labels = measurementLabels(selectedProtocol, true)
  const selectedDatasetRevision = datasetRevisions.find(
    (item) => item.id === values.requestDatasetRevisionId,
  )
  const selectedResponseSample = responseSamples.find(
    (item) => item.id === values.responseSampleId,
  )
  const selectedTimingPreset = timingPresets.find(
    (item) => item.id === values.timingPresetId,
  )
  const scheduleMode = taskScheduleMode(values.mode)

  useEffect(() => {
    if (!open || formScrollRef.current === null) return
    formScrollRef.current.scrollTop = 0
  }, [open, step])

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
      form.setValue('requestDatasetRevisionId', '', { shouldDirty: true, shouldValidate: true })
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

  function changeMode(value: TaskMode): void {
    form.setValue('mode', value, { shouldDirty: true, shouldValidate: true })
    form.clearErrors(['cronExpression', 'runTime'])
  }

  function openStep(index: number): void {
    setSubmitError(null)
    void steps.select(index)
  }

  async function goNext(): Promise<void> {
    setSubmitError(null)
    await steps.next()
  }

  function goBack(): void {
    if (step === 0) return
    setSubmitError(null)
    steps.previous()
  }

  async function submitForm(): Promise<void> {
    setSubmitError(null)
    if (!await steps.validateAll()) return

    const model = gatewayDefaultModel(selectedGateway)
    if (model === null) {
      setSubmitError(translate("请先在网关管理中为目标网关配置默认模型"))
      void steps.select(0)
      return
    }

    try {
      await onSubmit(buildTaskBody(form.getValues(), model))
    } catch (cause) {
      setSubmitError(getErrorMessage(cause))
    }
  }

  const requestSummary = [
    values.requestDatasetRevisionId === ''
      ? translate("协议自动构造请求")
      : translate("请求数据集 · {value0}", { value0: (selectedDatasetRevision?.datasetName ?? values.requestDatasetRevisionId) }),
  ].join(' · ')
  const responseSummary = values.responseSource === 'generated'
    ? translate("按实际上游协议自动生成")
    : translate("指定响应样本 · {value0}", {
        value0: (
          selectedResponseSample === undefined
            ? values.responseSampleId
            : `${selectedResponseSample.datasetName} #${selectedResponseSample.sequence}`
        ),
      })
  const customTimingSummary = translate("延迟 {value0} · 速度 {value1}", { value0: (formatMs(Number(values.expectedLatencyMilliseconds))), value1: (formatSpeed(Number(values.expectedGenerationSpeed), labels.speedUnit)) })
  const timingSummary = selectedTimingPreset !== undefined
    ? `${selectedTimingPreset.name} · ${formatMs(selectedTimingPreset.latencyMilliseconds)} · ${formatSpeed(selectedTimingPreset.generationSpeed, labels.speedUnit)}`
    : values.timingPresetId === ''
      ? translate("自定义 · {value0}", { value0: (customTimingSummary) })
      : translate("当前时延预设不可用")
  const loadSummary = values.turbo
    ? translate("Turbo · {value0} 起并发翻倍 · 每级 {value1} 次", { value0: (values.concurrency || '-'), value1: (values.requestsPerStage || '-') })
    : translate("固定并发 · {value0} 并发 · {value1} 次", { value0: (values.concurrency || '-'), value1: (values.requestsPerStage || '-') })
  const scheduleSummary = `${taskScheduleSummary(values)} · ${values.enabled ? translate("已启用") : translate("已停用")}`

  const summaryItems = [
    { key: 'task', label: translate("任务"), value: values.name.trim() || translate("未填写") },
    {
      key: 'target',
      label: translate("网关与入口"),
      value: `${selectedGateway?.name ?? translate("未选择网关")} · ${selectedProtocol?.title ?? translate("未选择协议")}`,
    },
    { key: 'request', label: translate("请求内容"), value: requestSummary },
    { key: 'response', label: translate("响应来源"), value: responseSummary },
    { key: 'simulation', label: translate("模拟节奏"), value: timingSummary },
    { key: 'load', label: translate("执行计划"), value: loadSummary },
    { key: 'schedule', label: translate("调度与状态"), value: scheduleSummary },
  ]

  const footer = (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onOpenChange(false)}
      >
        {' '}{translate("取消")}{' '}</Button>
      {step > 0 ? (
        <Button type="button" variant="outline" size="sm" onClick={goBack}>
          <ChevronLeftIcon />
          {' '}{translate("上一步")}{' '}</Button>
      ) : null}
      {step < lastStep ? (
        <Button type="button" size="sm" onClick={() => { void goNext() }}>
          {' '}{translate("下一步：")}{TASK_STEPS[step + 1]?.label}
          <ChevronRightIcon />
        </Button>
      ) : (
        <LoadingButton
          as={Button}
          type="button"
          size="sm"
          loading={saving}
          loadingText={translate("正在保存…")}
          onClick={() => { void submitForm() }}
        >
          {editing ? translate("保存修改") : copying ? translate("创建副本") : translate("创建任务")}
        </LoadingButton>
      )}
    </>
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? translate("编辑测试任务") : copying ? translate("复制测试任务") : translate("新建测试任务")}
      description={copying
        ? translate("已带入原任务配置并创建独立副本；定时副本默认停用。")
        : editing
          ? translate("修改测试对象、请求内容与运行计划。")
          : translate("配置目标网关、测试请求与运行计划；每批正式请求前自动执行双探测。")}
      size="2xl"
      className="max-h-[min(92dvh,56rem)]"
      bodyClassName="flex min-h-0 flex-1 flex-col overflow-hidden p-0"
      footer={footer}
      onSubmit={() => {
        if (step < lastStep) {
          void goNext()
          return
        }
        void submitForm()
      }}
    >
      <Step
        aria-label={translate("任务配置步骤")}
        className={`${EXPERIMENT_STEP_CLASS_NAME} shrink-0`}
        steps={TASK_STEPS}
        current={step}
        completed={steps.completed}
        onSelect={openStep}
      />

      <div ref={formScrollRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {submitError === null ? null : (
          <Alert variant="destructive" className="mb-4">
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        )}
        {currentStepErrors.length === 0 ? null : (
          <Alert variant="destructive" className="mb-4">
            <TriangleAlertIcon />
            <AlertDescription>
              {' '}{translate("当前步骤有")}{' '}{currentStepErrors.length} {' '}{translate("项需要修正：")}{currentStepErrors[0]}
            </AlertDescription>
          </Alert>
        )}
        {!editing && gateways.length === 0 ? (
          <Alert variant="muted" className="mb-4">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
              <span>{translate("还没有可用的目标网关。请先创建网关及协议入口。")}</span>
              <Button type="button" variant="outline" size="sm" onClick={onManageGateways}>
                {' '}{translate("前往网关管理")}{' '}</Button>
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="mb-4">
          <h3 className="text-ui-lg font-semibold text-foreground">{currentStep.title}</h3>
          <p className="mt-1 text-ui-sm text-muted-foreground">{currentStep.description}</p>
        </div>

        <div className={step === 0 ? 'space-y-4' : 'hidden'}>
          <Field data-invalid={errors.name !== undefined}>
            <Label htmlFor="task-name">{translate("任务名称")}</Label>
            <Input
              id="task-name"
              autoComplete="off"
              maxLength={120}
              placeholder={translate("例如：OSW 本地代理延迟基线")}
              aria-invalid={errors.name !== undefined}
              {...form.register('name', {
                validate: (value) => value.trim() !== '' || translate("任务名称不能为空"),
              })}
            />
            <FieldError errors={[errors.name]} />
          </Field>

          <Field data-invalid={errors.description !== undefined}>
            <Label htmlFor="task-description">{translate("任务说明")}</Label>
            <Textarea
              id="task-description"
              rows={2}
              maxLength={500}
              className="min-h-16 resize-none"
              placeholder={translate("可选，这次测试要回答什么问题？")}
              {...form.register('description')}
            />
            <FieldError errors={[errors.description]} />
          </Field>

          <div className="border-t border-border pt-4">
            <GatewayEndpointSelector
              idPrefix="task"
              gatewayId={values.gatewayId}
              endpointId={values.gatewayEndpointId}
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
          </div>

          {selectedGateway !== undefined && selectedGatewayModel === null ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{translate("当前网关尚未配置默认模型，请先在网关管理中补充。")}</span>
                <Button type="button" variant="outline" size="sm" onClick={onManageGateways}>
                  {' '}{translate("前往网关管理")}{' '}</Button>
              </AlertDescription>
            </Alert>
          ) : null}
        </div>

        <div className={step === 1 ? 'block' : 'hidden'}>
          <ExperimentRequestSection
            form={form}
            idPrefix="task"
            protocol={selectedProtocol}
            gatewayModel={selectedGatewayModel}
            datasetRevisions={datasetRevisions}
            responseSamples={responseSamples}
            timingPresets={timingPresets}
            protocols={protocols}
            promptPlaceholder="mimicai benchmark"
          />
        </div>

        <div className={step === 2 ? 'space-y-5' : 'hidden'}>
          <Field>
            <Label>{translate("负载模式")}</Label>
            <ToggleGroup
              type="single"
              value={values.turbo ? 'turbo' : 'fixed'}
              variant="outline"
              className="w-full"
              onValueChange={(next) => {
                if (next === '') return
                form.setValue('turbo', next === 'turbo', {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }}
            >
              <ToggleGroupItem value="fixed" className="flex-1">
                <GaugeIcon />
                {' '}{translate("固定并发")}{' '}</ToggleGroupItem>
              <ToggleGroupItem value="turbo" className="flex-1">
                <ZapIcon />
                {' '}{translate("Turbo 阶梯")}{' '}</ToggleGroupItem>
            </ToggleGroup>
            <p className="text-ui-xs text-muted-foreground">
              {values.turbo
                ? translate("从起始并发开始逐级翻倍，连续两级吞吐下降或出现失败时停止。")
                : translate("按固定并发执行全部正式请求。")}
            </p>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.concurrency !== undefined}>
              <Label htmlFor="task-concurrency">
                {values.turbo ? translate("起始并发") : translate("并发")}
              </Label>
              <Input
                id="task-concurrency"
                type="number"
                min={1}
                max={200}
                step="1"
                className="tabular-nums"
                aria-invalid={errors.concurrency !== undefined}
                {...form.register('concurrency', {
                  validate: (value) => validateInteger(value, translate("并发"), 1, 200),
                })}
              />
              <p className="text-ui-xs text-muted-foreground">
                {values.turbo ? translate("Turbo 第一级的并发数。") : translate("同时执行的正式请求数。")}
              </p>
              <FieldError errors={[errors.concurrency]} />
            </Field>

            <Field data-invalid={errors.requestsPerStage !== undefined}>
              <Label htmlFor="task-total">
                {values.turbo ? translate("每级请求数") : translate("总请求数")}
              </Label>
              <Input
                id="task-total"
                type="number"
                min={1}
                max={20000}
                step="1"
                className="tabular-nums"
                aria-invalid={errors.requestsPerStage !== undefined}
                {...form.register('requestsPerStage', {
                  validate: (value) => validateInteger(
                    value,
                    values.turbo ? translate("每级请求数") : translate("总请求数"),
                    1,
                    20_000,
                  ),
                })}
              />
              <p className="text-ui-xs text-muted-foreground">
                {values.turbo
                  ? translate("每个并发级别执行的请求数。")
                  : translate("参与测试报告统计的正式请求数。")}
              </p>
              <FieldError errors={[errors.requestsPerStage]} />
            </Field>
          </div>

          <section className="border-t border-border pt-4">
            <div className="mb-3">
              <h4 className="text-ui-sm font-semibold text-foreground">{translate("调度方式")}</h4>
              <p className="mt-0.5 text-ui-xs text-muted-foreground">
                {' '}{translate("选择任务的触发方式。")}{' '}</p>
            </div>
            <TaskScheduleModeSelector mode={values.mode} onChange={changeMode} />
            <div className="mt-4">
              <TaskScheduleFields
                mode={values.mode}
                runTime={(
                  <Field data-invalid={errors.runTime !== undefined}>
                    <Label htmlFor="task-run-at">{translate("执行时间")}</Label>
                    <Input
                      id="task-run-at"
                      type="datetime-local"
                      aria-invalid={errors.runTime !== undefined}
                      {...form.register('runTime', {
                        validate: (value) => (
                          form.getValues('mode') !== 'once'
                            || value !== ''
                            || translate("单次任务必须填写执行时间")
                        ),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">
                      {' '}{translate("到达执行时间后自动运行一次，完成后自动停用。")}{' '}</p>
                    <FieldError errors={[errors.runTime]} />
                  </Field>
                )}
                cronExpression={(
                  <Field data-invalid={errors.cronExpression !== undefined}>
                    <Label htmlFor="task-cron">{translate("Cron 表达式")}</Label>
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
                            || value.trim().split(/\s+/).length === 5
                            || translate("Cron 表达式需要包含 5 个字段")
                        ),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">
                      {' '}{translate("例如")}{' '}<code className="font-mono">*/30 * * * *</code> {' '}{translate("表示每 30 分钟运行一次。")}{' '}</p>
                    <FieldError errors={[errors.cronExpression]} />
                  </Field>
                )}
              />
            </div>
          </section>

          <Field
            orientation="horizontal"
            className="rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35 px-3.5 py-3"
          >
            <FieldContent>
              <FieldTitle className="text-ui-sm font-medium">{translate("启用任务")}</FieldTitle>
              <FieldDescription className="text-ui-xs leading-5">
                {scheduleMode.enabledDescription(values.enabled)}
              </FieldDescription>
            </FieldContent>
            <Switch
              checked={values.enabled}
              onCheckedChange={(checked) => {
                form.setValue('enabled', checked === true, {
                  shouldDirty: true,
                  shouldValidate: true,
                })
              }}
              aria-label={translate("启用任务")}
            />
          </Field>

          <FormAdvancedSection open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={errors.timeoutMilliseconds !== undefined}>
                <Label htmlFor="task-timeout">{translate("单次请求超时")}</Label>
                <InputGroup>
                  <InputGroupInput
                    id="task-timeout"
                    type="number"
                    min={1000}
                    max={600000}
                    step={1000}
                    className="tabular-nums"
                    aria-invalid={errors.timeoutMilliseconds !== undefined}
                    {...form.register('timeoutMilliseconds', {
                      validate: (value) => validateInteger(value, translate("超时"), 1000, 600_000),
                    })}
                  />
                  <InputGroupAddon align="inline-end">ms</InputGroupAddon>
                </InputGroup>
                <FieldError errors={[errors.timeoutMilliseconds]} />
              </Field>

              <Field data-invalid={errors.startupComparisonGroupCount !== undefined}>
                <Label htmlFor="task-startup-comparison-groups">{translate("启动预检组")}</Label>
                <Input
                  id="task-startup-comparison-groups"
                  type="number"
                  min={0}
                  max={200}
                  step="1"
                  className="tabular-nums"
                  aria-invalid={errors.startupComparisonGroupCount !== undefined}
                  {...form.register('startupComparisonGroupCount', {
                    validate: (value) => validateInteger(value, translate("启动预检组"), 0, 200),
                  })}
                />
                <p className="text-ui-xs text-muted-foreground">
                  {' '}{translate("启动时先发送的预检组；0 表示跳过。")}{' '}</p>
                <FieldError errors={[errors.startupComparisonGroupCount]} />
              </Field>
            </div>
            <p className="text-ui-xs leading-5 text-muted-foreground">
              {' '}{translate("每批正式请求前先并发执行经网关空任务与 MimicAI 自测双探测，本批共享这组基线。")}{' '}</p>
          </FormAdvancedSection>
        </div>

        <div className={step === 3 ? 'space-y-4' : 'hidden'}>
          <div className="flex items-start gap-2.5 text-ui-xs leading-5 text-muted-foreground">
            <CheckCircle2Icon
              className="mt-0.5 size-3.5 shrink-0 text-(--cf-success)"
              aria-hidden="true"
            />
            <span>
              {editing ? translate("保存后按当前配置更新任务。") : copying ? translate("创建后得到一份独立任务副本。") : translate("确认后会创建并保存任务。")}
              {' '}
              {' '}{translate("请核对关键配置。")}{' '}</span>
          </div>
          <ExperimentSummary items={summaryItems} />
        </div>
      </div>
    </FormDialog>
  )
}
