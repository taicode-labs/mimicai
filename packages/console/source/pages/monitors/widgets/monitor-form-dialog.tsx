import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import { getErrorMessage } from '@taicode/common-base/error'
import { formatMs } from '@taicode/common-base/format'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { FormDialog } from '@taicode/common-web/components/form-dialog'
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
import { formatSpeed } from '@root/format'
import { measurementLabels } from '@root/measurement'

import type {
  CreateMonitorInput,
  DatasetProtocol,
  DatasetRevisionSummary,
  GatewayView,
  MonitorView,
  ResponseSampleSummary,
  TimingPreset,
  UpdateMonitorInput,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

export interface MonitorFormValues {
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
  readonly intervalMilliseconds: string
  readonly windowDays: string
  readonly timeoutMilliseconds: string
  readonly startupComparisonGroupCount: string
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
  prompt: '',
  requestDatasetRevisionId: '',
  responseSource: 'generated',
  responseSampleId: '',
  timingPresetId: '',
  expectedLatencyMilliseconds: '10000',
  expectedLatencyJitter: '0',
  expectedGenerationSpeed: '150',
  expectedGenerationSpeedJitter: '0',
  intervalMilliseconds: '60000',
  windowDays: '7',
  timeoutMilliseconds: '120000',
  startupComparisonGroupCount: '100',
  enabled: true,
}

const MONITOR_STEPS: readonly ExperimentStep<MonitorFormValues>[] = [
  {
    key: 'basic',
    get label() { return translate("基础") },
    get title() { return translate("监控对象") },
    get description() { return translate("为监控命名，并选择被持续观测的网关与协议入口。") },
    fields: ['name', 'description', 'gatewayId', 'gatewayEndpointId'],
  },
  {
    key: 'request',
    get label() { return translate("请求") },
    get title() { return translate("测试请求与模拟基准") },
    get description() { return translate("固定请求数据与模拟节奏，保证长期趋势具有可比性。") },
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
    key: 'cadence',
    get label() { return translate("节奏") },
    get title() { return translate("采样节奏") },
    get description() { return translate("设置采样间隔、统计窗口与运行状态。") },
    fields: [
      'intervalMilliseconds',
      'windowDays',
      'timeoutMilliseconds',
      'startupComparisonGroupCount',
      'enabled',
    ],
  },
  {
    key: 'confirm',
    get label() { return translate("确认") },
    get title() { return translate("确认监控配置") },
    get description() { return translate("核对关键配置后完成创建。") },
    fields: [],
  },
]

interface MonitorFormDialogProps {
  readonly open: boolean
  readonly monitor: MonitorView | null
  readonly gateways: readonly GatewayView[]
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly responseSamples: readonly ResponseSampleSummary[]
  readonly timingPresets: readonly TimingPreset[]
  readonly protocols: readonly DatasetProtocol[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: MonitorSubmitPayload) => Promise<void>
  readonly onManageGateways: () => void
}

function toFormValues(monitor: MonitorView): MonitorFormValues {
  const specification = monitor.experimentSpecification
  return {
    name: monitor.name,
    description: monitor.description ?? '',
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
    intervalMilliseconds: String(monitor.intervalMilliseconds),
    windowDays: String(monitor.windowDays),
    timeoutMilliseconds: String(
      specification.executionConfiguration.timeoutMilliseconds,
    ),
    startupComparisonGroupCount: String(
      specification.measurementConfiguration.startupComparisonGroupCount,
    ),
    enabled: monitor.enabled,
  }
}

function parseJitter(value: string, label: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) {
    throw new Error(translate("{value0}必须是 0 到 1 之间的数字", { value0: (label) }))
  }
  return parsed
}

function buildMonitorBody(form: MonitorFormValues, model: string): MonitorSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error(translate("监控名称不能为空"))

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

  const expectedLatencyMilliseconds = parseInteger(
    form.expectedLatencyMilliseconds,
    translate("模拟基准延迟"),
    0,
    600_000,
  )
  const expectedLatencyJitter = parseJitter(form.expectedLatencyJitter, translate("延迟抖动"))
  const intervalMilliseconds = parseInteger(
    form.intervalMilliseconds,
    translate("采样间隔"),
    1000,
    86_400_000,
  )
  const windowDays = parseInteger(form.windowDays, translate("统计窗口"), 1, 365)
  const timeoutMilliseconds = parseInteger(
    form.timeoutMilliseconds,
    translate("超时"),
    1000,
    600_000,
  )
  const startupComparisonGroupCount = parseInteger(
    form.startupComparisonGroupCount,
    translate("启动预检组"),
    0,
    200,
  )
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

  const description = form.description.trim()
  const prompt = form.prompt.trim()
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

  const common = {
    name,
    experimentSpecification: {
      gatewayEndpointId,
      requestDatasetRevisionId,
      responseSource,
      responseSampleId: responseSource === 'sample' ? responseSampleId : null,
      requestConfiguration: {
        model: normalizedModel,
        prompt: prompt || null,
      },
      executionConfiguration: {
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
    intervalMilliseconds,
    windowDays,
    enabled: form.enabled,
  }

  return {
    create: {
      ...common,
      ...(description === '' ? {} : { description }),
    },
    update: {
      ...common,
      description,
    },
  }
}

function formatInterval(value: string): string {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return translate("未设置")
  if (parsed >= 3_600_000 && parsed % 3_600_000 === 0) return translate("{value0} 小时", { value0: (parsed / 3_600_000) })
  if (parsed >= 60_000 && parsed % 60_000 === 0) return translate("{value0} 分钟", { value0: (parsed / 60_000) })
  if (parsed >= 1000 && parsed % 1000 === 0) return translate("{value0} 秒", { value0: (parsed / 1000) })
  return `${parsed} ms`
}

export function MonitorFormDialog(props: MonitorFormDialogProps) {
  const {
    open,
    monitor,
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
  const form = useForm<MonitorFormValues>({ defaultValues: EMPTY_MONITOR })
  const steps = useExperimentSteps(form, MONITOR_STEPS)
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
    const nextKey = monitor === null ? 'create' : `edit:${monitor.id}`
    if (initializationKey.current === nextKey) return
    initializationKey.current = nextKey
    gatewayDefaultsApplied.current = false
    timingDefaultsApplied.current = false
    setSubmitError(null)
    setAdvancedOpen(false)
    resetSteps()
    if (monitor !== null) {
      form.reset(toFormValues(monitor))
      return
    }
    const initial = defaultGatewayEndpoint(gateways)
    const initialPreset = defaultTimingPreset(timingPresets)
    form.reset({
      ...EMPTY_MONITOR,
      gatewayId: initial?.gateway.id ?? '',
      gatewayEndpointId: initial?.endpoint.id ?? '',
      timingPresetId: initialPreset?.id ?? '',
      expectedLatencyMilliseconds: String(
        initialPreset?.latencyMilliseconds ?? EMPTY_MONITOR.expectedLatencyMilliseconds,
      ),
      expectedLatencyJitter: String(
        initialPreset?.latencyJitter ?? EMPTY_MONITOR.expectedLatencyJitter,
      ),
      expectedGenerationSpeed: String(
        initialPreset?.generationSpeed ?? EMPTY_MONITOR.expectedGenerationSpeed,
      ),
      expectedGenerationSpeedJitter: String(
        initialPreset?.generationSpeedJitter ?? EMPTY_MONITOR.expectedGenerationSpeedJitter,
      ),
    })
  }, [form, gateways, monitor, open, resetSteps, timingPresets])

  useEffect(() => {
    if (!open || monitor !== null) return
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
  }, [form, gateways, monitor, open, timingPresets])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = monitor !== null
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
      await onSubmit(buildMonitorBody(form.getValues(), model))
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

  const summaryItems = [
    { key: 'monitor', label: translate("监控"), value: values.name.trim() || translate("未填写") },
    {
      key: 'target',
      label: translate("网关与入口"),
      value: `${selectedGateway?.name ?? translate("未选择网关")} · ${selectedProtocol?.title ?? translate("未选择协议")}`,
    },
    {
      key: 'request',
      label: translate("请求内容"),
      value: requestSummary,
    },
    {
      key: 'response',
      label: translate("响应来源"),
      value: responseSummary,
    },
    {
      key: 'simulation',
      label: translate("模拟节奏"),
      value: timingSummary,
    },
    {
      key: 'cadence',
      label: translate("采样节奏"),
      value: translate("每 {value0} · 最近 {value1} 天", { value0: (formatInterval(values.intervalMilliseconds)), value1: (values.windowDays || '-') }),
    },
    {
      key: 'status',
      label: translate("生效状态"),
      value: `${editing ? translate("保存后") : translate("创建后")}${values.enabled ? translate("立即启用") : translate("保持停用")}`,
    },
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
          {' '}{translate("下一步：")}{MONITOR_STEPS[step + 1]?.label}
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
          {editing ? translate("保存修改") : translate("创建监控")}
        </LoadingButton>
      )}
    </>
  )

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? translate("编辑实时监控") : translate("新建实时监控")}
      description={editing
        ? translate("修改采样对象、请求内容与节奏。")
        : translate("按固定间隔持续采样目标网关，观察可用性、延迟损失、耗时损失与速度损失。")}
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
        aria-label={translate("实时监控配置步骤")}
        className={`${EXPERIMENT_STEP_CLASS_NAME} shrink-0`}
        steps={MONITOR_STEPS}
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
            <Label htmlFor="monitor-name">{translate("监控名称")}</Label>
            <Input
              id="monitor-name"
              autoComplete="off"
              maxLength={120}
              placeholder={translate("例如：OSW 本地代理 · Chat 可用性")}
              aria-invalid={errors.name !== undefined}
              {...form.register('name', {
                validate: (value) => value.trim() !== '' || translate("监控名称不能为空"),
              })}
            />
            <FieldError errors={[errors.name]} />
          </Field>

          <Field data-invalid={errors.description !== undefined}>
            <Label htmlFor="monitor-description">{translate("监控说明")}</Label>
            <Textarea
              id="monitor-description"
              rows={2}
              maxLength={500}
              className="min-h-16 resize-none"
              placeholder={translate("可选，说明目标环境或观测目的")}
              {...form.register('description')}
            />
            <FieldError errors={[errors.description]} />
          </Field>

          <div className="border-t border-border pt-4">
            <GatewayEndpointSelector
              idPrefix="monitor"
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
            idPrefix="monitor"
            protocol={selectedProtocol}
            gatewayModel={selectedGatewayModel}
            datasetRevisions={datasetRevisions}
            responseSamples={responseSamples}
            timingPresets={timingPresets}
            protocols={protocols}
            promptPlaceholder="mimicai monitor"
          />
        </div>

        <div className={step === 2 ? 'space-y-5' : 'hidden'}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.intervalMilliseconds !== undefined}>
              <Label htmlFor="monitor-interval">{translate("采样间隔")}</Label>
              <InputGroup>
                <InputGroupInput
                  id="monitor-interval"
                  type="number"
                  min={1000}
                  max={86400000}
                  step={1000}
                  className="tabular-nums"
                  aria-invalid={errors.intervalMilliseconds !== undefined}
                  {...form.register('intervalMilliseconds', {
                    validate: (value) => validateInteger(value, translate("采样间隔"), 1000, 86_400_000),
                  })}
                />
                <InputGroupAddon align="inline-end">ms</InputGroupAddon>
              </InputGroup>
              <p className="text-ui-xs text-muted-foreground">
                {' '}{translate("当前每")}{' '}{formatInterval(values.intervalMilliseconds)} {' '}{translate("采样一次。")}{' '}</p>
              <FieldError errors={[errors.intervalMilliseconds]} />
            </Field>

            <Field data-invalid={errors.windowDays !== undefined}>
              <Label htmlFor="monitor-window">{translate("默认统计窗口")}</Label>
              <InputGroup>
                <InputGroupInput
                  id="monitor-window"
                  type="number"
                  min={1}
                  max={365}
                  step="1"
                  className="tabular-nums"
                  aria-invalid={errors.windowDays !== undefined}
                  {...form.register('windowDays', {
                    validate: (value) => validateInteger(value, translate("默认统计窗口"), 1, 365),
                  })}
                />
                <InputGroupAddon align="inline-end">{translate("天")}</InputGroupAddon>
              </InputGroup>
              <p className="text-ui-xs text-muted-foreground">
                {' '}{translate("只影响默认趋势范围，历史样本仍按留存策略保留。")}{' '}</p>
              <FieldError errors={[errors.windowDays]} />
            </Field>
          </div>

          <Field
            orientation="horizontal"
            className="rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35 px-3.5 py-3"
          >
            <FieldContent>
              <FieldTitle className="text-ui-sm font-medium">{translate("启用定时采样")}</FieldTitle>
              <FieldDescription className="text-ui-xs leading-5">
                {values.enabled
                  ? translate("保存后每 {value0} 自动采样一次。", { value0: (formatInterval(values.intervalMilliseconds)) })
                  : translate("保存后暂不采样，可稍后手动启用。")}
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
              aria-label={translate("启用实时监控")}
            />
          </Field>

          <FormAdvancedSection open={advancedOpen} onOpenChange={setAdvancedOpen}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={errors.timeoutMilliseconds !== undefined}>
                <Label htmlFor="monitor-timeout">{translate("单次请求超时")}</Label>
                <InputGroup>
                  <InputGroupInput
                    id="monitor-timeout"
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
                <Label htmlFor="monitor-startup-comparison-groups">{translate("启动预检组")}</Label>
                <Input
                  id="monitor-startup-comparison-groups"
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
                  {' '}{translate("服务启动或监控重新启用时补足；0 表示跳过。")}{' '}</p>
                <FieldError errors={[errors.startupComparisonGroupCount]} />
              </Field>
            </div>
            <p className="text-ui-xs leading-5 text-muted-foreground">
              {' '}{translate("每次采样前先并发执行经网关空任务与 MimicAI 自测双探测，作为本次测量基线。")}{' '}</p>
          </FormAdvancedSection>
        </div>

        <div className={step === 3 ? 'space-y-4' : 'hidden'}>
          <div className="flex items-start gap-2.5 text-ui-xs leading-5 text-muted-foreground">
            <CheckCircle2Icon
              className="mt-0.5 size-3.5 shrink-0 text-(--cf-success)"
              aria-hidden="true"
            />
            <span>
              {editing
                ? (values.enabled ? translate("保存后立即启用实时监控。") : translate("保存后保持停用。"))
                : (values.enabled ? translate("创建后立即启用实时监控。") : translate("创建后保持停用。"))}
              {' '}
              {' '}{translate("请核对关键配置后保存。")}{' '}</span>
          </div>
          <ExperimentSummary items={summaryItems} />
        </div>
      </div>
    </FormDialog>
  )
}
