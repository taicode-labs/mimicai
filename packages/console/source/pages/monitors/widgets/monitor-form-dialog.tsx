import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  TriangleAlertIcon,
} from 'lucide-react'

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
  FieldContent,
  FieldDescription,
  FieldError,
  FieldTitle,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
  NativeSelect,
  NativeSelectOption,
  Step,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import { GatewayEndpointSelector } from '@root/base/gateway-endpoint-selector'
import { ExperimentSummaryGroup } from '@root/base/experiment-summary'
import {
  EXPERIMENT_STEP_CLASS_NAME,
  useExperimentSteps,
  type ExperimentStep,
} from '@root/base/experiment-steps'
import { RequestContentPreview } from '@root/base/request-content-types'
import {
  defaultGatewayEndpoint,
  gatewayDefaultModel,
  preferredGatewayEndpoint,
  validateInteger,
} from '@root/base/execution-form'
import { TimingPresetSummary } from '@root/base/timing-preset-summary'
import {
  formatBytes,
  formatDuration,
  formatMs,
  formatPercent,
} from '@taicode/common-base/format'
import { formatDate } from '@taicode/common-base/datetime'

import { formatSpeed } from '@root/format'
import { measurementLabels } from '@root/measurement'

import type {
  CreateMonitorInput,
  DatasetRevisionSummary,
  DatasetProtocol,
  GatewayView,
  MonitorView,
  TimingPreset,
  UpdateMonitorInput,
} from '@root/services/mimicai'

export interface MonitorFormValues {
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
  readonly intervalMilliseconds: string
  readonly windowDays: string
  readonly timeoutMilliseconds: string
  readonly startupComparisonGroupCount: string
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
  prompt: '',
  datasetRevisionId: '',
  timingPresetId: '',
  expectedLatencyMilliseconds: '150',
  expectedLatencyJitter: '0',
  expectedGenerationSpeed: '40',
  expectedGenerationSpeedJitter: '0',
  intervalMilliseconds: '60000',
  windowDays: '7',
  timeoutMilliseconds: '120000',
  startupComparisonGroupCount: '100',
  streaming: true,
  enabled: true,
}

const MONITOR_STEPS: readonly ExperimentStep<MonitorFormValues>[] = [
  {
    key: 'basic',
    label: '基础',
    title: '监控基础信息',
    description: '为持续监控命名并说明适用环境，便于在列表和趋势页中识别。',
    fields: ['name', 'description'],
  },
  {
    key: 'gateway',
    label: '网关',
    title: '目标网关',
    description: '选择被持续观测的网关与本次执行使用的协议入口。',
    fields: ['gatewayId', 'gatewayEndpointId'],
  },
  {
    key: 'request',
    label: '请求',
    title: '请求与回放',
    description: '配置发往目标网关的请求内容，以及 MimicAI 回放时的模拟基准。',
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
    key: 'cadence',
    label: '节奏',
    title: '采样节奏',
    description: '设置采样间隔、统计窗口、超时与启动预检。',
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
    label: '确认',
    title: '确认配置',
    description: '核对测量对象、模拟内容与采样节奏后完成配置。',
    fields: [],
  },
]

interface MonitorFormDialogProps {
  readonly open: boolean
  readonly monitor: MonitorView | null
  readonly gateways: readonly GatewayView[]
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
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
    intervalMilliseconds: String(monitor.intervalMilliseconds),
    windowDays: String(monitor.windowDays),
    timeoutMilliseconds: String(
      specification.executionConfiguration.timeoutMilliseconds,
    ),
    startupComparisonGroupCount: String(
      specification.measurementConfiguration.startupComparisonGroupCount,
    ),
    streaming: specification.requestConfiguration.streaming,
    enabled: monitor.enabled,
  }
}

function buildMonitorBody(form: MonitorFormValues, model: string): MonitorSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('监控名称不能为空')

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

  const expectedLatencyMilliseconds = parseInteger(
    form.expectedLatencyMilliseconds,
    '模拟基准延迟',
    0,
    600_000,
  )
  const expectedLatencyJitter = parseJitter(form.expectedLatencyJitter, '延迟抖动')
  const intervalMilliseconds = parseInteger(
    form.intervalMilliseconds,
    '采样间隔',
    1000,
    86_400_000,
  )
  const windowDays = parseInteger(form.windowDays, '统计窗口', 1, 365)
  const timeoutMilliseconds = parseInteger(
    form.timeoutMilliseconds,
    '超时',
    1000,
    600_000,
  )
  const startupComparisonGroupCount = parseInteger(
    form.startupComparisonGroupCount,
    '启动预检组',
    0,
    200,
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
    throw new Error('模拟基准生成速度必须是大于 0 且不超过 100000 的数字')
  }

  const description = form.description.trim()
  const prompt = form.prompt.trim()
  const datasetRevisionId = form.datasetRevisionId.trim() || null
  const timingPresetId = form.timingPresetId.trim() || null

  const common = {
    name,
    experimentSpecification: {
      gatewayEndpointId,
      datasetRevisionId,
      requestConfiguration: {
        model: normalizedModel,
        prompt: prompt || null,
        streaming: form.streaming,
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

interface FormSectionProps {
  readonly title: string
  readonly description?: string
  readonly className?: string
  readonly children: ReactNode
}

function FormSection(props: FormSectionProps) {
  return (
    <section className={props.className}>
      <div className="mb-3">
        <h4 className="text-ui-sm font-semibold text-foreground">{props.title}</h4>
        {props.description === undefined ? null : (
          <p className="mt-0.5 text-ui-xs leading-5 text-muted-foreground">
            {props.description}
          </p>
        )}
      </div>
      <div className="space-y-4">{props.children}</div>
    </section>
  )
}

export function MonitorFormDialog(props: MonitorFormDialogProps) {
  const {
    open,
    monitor,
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
  const form = useForm<MonitorFormValues>({ defaultValues: EMPTY_MONITOR })
  const steps = useExperimentSteps(form, MONITOR_STEPS)
  const resetSteps = steps.reset
  // 详情轮询会替换 monitor 对象；只在弹窗打开或切换编辑目标时初始化一次。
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
    const nextKey = monitor === null
      ? 'create'
      : `edit:${monitor.id}`
    if (initializationKey.current === nextKey) return
    initializationKey.current = nextKey
    setSubmitError(null)
    resetSteps()
    if (monitor !== null) {
      form.reset(toFormValues(monitor))
      return
    }
    const initial = defaultGatewayEndpoint(gateways)
    const initialGateway = initial?.gateway
    const initialEndpoint = initial?.endpoint
    form.reset({
      ...EMPTY_MONITOR,
      gatewayId: initialGateway?.id ?? '',
      gatewayEndpointId: initialEndpoint?.id ?? '',
    })
  }, [form, gateways, monitor, open, protocols, resetSteps])

  const values = form.watch()
  const errors = form.formState.errors
  const editing = monitor !== null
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
      await onSubmit(buildMonitorBody(form.getValues(), model))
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

  const formId = 'mimicai-monitor-form'
  const selectedGatewayModel = gatewayDefaultModel(selectedGateway)
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="h-[min(88dvh,54rem)] sm:max-w-(--dialog-width-2xl)">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{editing ? '编辑实时监控' : '新建实时监控'}</DialogTitle>
          <DialogDescription>
            按固定间隔持续采样目标网关，并滚动统计延迟损失、速度损失与目标网关可用性。
          </DialogDescription>
        </DialogHeader>

        <Step
          aria-label="实时监控配置步骤"
          className={EXPERIMENT_STEP_CLASS_NAME}
          steps={MONITOR_STEPS}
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

              <div className={step === 2 ? 'space-y-6' : 'hidden'}>
                <FormSection
                  title="请求内容"
                  description="决定发往目标网关的请求形态、测试数据与 Prompt。"
                >
                  <Field
                    orientation="horizontal"
                    className="rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35 px-3.5 py-3"
                  >
                    <FieldContent>
                      <FieldTitle className="text-ui-xs font-medium">流式响应</FieldTitle>
                      <FieldDescription className="text-ui-xs leading-5">
                        {streaming
                          ? 'SSE 流式，响应延迟记录至首个内容单元。'
                          : 'JSON 非流式，响应延迟记录至完整响应。'}
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      checked={streaming}
                      onCheckedChange={(checked) => changeStreaming(checked === true)}
                      aria-label="流式响应"
                    />
                  </Field>

                  <Field>
                    <Label htmlFor="monitor-dataset-revision">测试数据</Label>
                    <NativeSelect
                      id="monitor-dataset-revision"
                      value={datasetRevisionId}
                      aria-label="测试数据"
                      onChange={(event) => changeDatasetRevision(event.target.value)}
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
                      选择后循环发送录制请求；未选择时按协议构造请求并合成合法响应。
                    </p>
                  </Field>

                  {missingDatasetRevision ? (
                    <div className="rounded-(--radius-ui-md) border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-ui-xs text-destructive">
                      当前测试数据「{datasetRevisionId}」不可用，请重新选择。
                    </div>
                  ) : (
                    <RequestContentPreview
                      context={{
                        datasetRevision: selectedDatasetRevision ?? null,
                        protocol: selectedProtocol ?? null,
                        model: selectedGatewayModel,
                        prompt: values.prompt,
                        streaming,
                      }}
                    />
                  )}

                  {datasetRevisionId === '' ? (
                    <Field data-invalid={errors.prompt !== undefined}>
                      <Label htmlFor="monitor-prompt">Prompt</Label>
                      <Textarea
                        id="monitor-prompt"
                        rows={3}
                        maxLength={20_000}
                        className="min-h-20 resize-none"
                        placeholder="mimicai monitor"
                        {...form.register('prompt')}
                      />
                      <p className="text-ui-xs text-muted-foreground">
                        留空时按所选协议生成默认请求；填写后作为请求正文里的用户内容。
                      </p>
                      <FieldError errors={[errors.prompt]} />
                    </Field>
                  ) : null}
                </FormSection>

                <FormSection
                  className="border-t border-border pt-5"
                  title="模拟基准"
                  description="设置 MimicAI 回放时的基准延迟与生成速度。"
                >
                  <Field>
                    <Label htmlFor="monitor-timing-preset">时延预设</Label>
                    <NativeSelect
                      id="monitor-timing-preset"
                      value={timingPresetId}
                      aria-label="时延预设"
                      onChange={(event) => changeTimingPreset(event.target.value)}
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

                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field data-invalid={errors.expectedLatencyMilliseconds !== undefined}>
                      <Label htmlFor="monitor-expected-latency">模拟基准延迟</Label>
                      <InputGroup>
                        <InputGroupInput
                          id="monitor-expected-latency"
                          type="number"
                          min={0}
                          max={600000}
                          step="1"
                          className="tabular-nums"
                          aria-invalid={errors.expectedLatencyMilliseconds !== undefined}
                          {...form.register('expectedLatencyMilliseconds', {
                            validate: (value) => validateInteger(value, '模拟基准延迟', 0, 600_000),
                          })}
                        />
                        <InputGroupAddon align="inline-end">ms</InputGroupAddon>
                      </InputGroup>
                      <FieldError errors={[errors.expectedLatencyMilliseconds]} />
                    </Field>

                    <Field data-invalid={errors.expectedLatencyJitter !== undefined}>
                      <Label htmlFor="monitor-expected-latency-jitter">延迟抖动</Label>
                      <Input
                        id="monitor-expected-latency-jitter"
                        type="number"
                        min={0}
                        max={1}
                        step="0.01"
                        className="tabular-nums"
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
                      <Label htmlFor="monitor-expected-generation-speed">模拟基准生成速度</Label>
                      <InputGroup>
                        <InputGroupInput
                          id="monitor-expected-generation-speed"
                          type="number"
                          min={0.1}
                          max={100000}
                          step="0.1"
                          className="tabular-nums"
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
                        <InputGroupAddon align="inline-end">{labels.speedUnit}</InputGroupAddon>
                      </InputGroup>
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
                        className="tabular-nums"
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

                  <TimingPresetSummary
                    preset={selectedTimingPreset}
                    speedUnit={labels.speedUnit}
                  />
                </FormSection>
              </div>

              <div className={step === 3 ? 'space-y-6' : 'hidden'}>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field data-invalid={errors.intervalMilliseconds !== undefined}>
                    <Label htmlFor="monitor-interval">采样间隔</Label>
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
                          validate: (value) => validateInteger(value, '采样间隔', 1000, 86_400_000),
                        })}
                      />
                      <InputGroupAddon align="inline-end">ms</InputGroupAddon>
                    </InputGroup>
                    <p className="text-ui-xs text-muted-foreground">
                      当前 {formatInterval(values.intervalMilliseconds)}。
                    </p>
                    <FieldError errors={[errors.intervalMilliseconds]} />
                  </Field>

                  <Field data-invalid={errors.windowDays !== undefined}>
                    <Label htmlFor="monitor-window">默认统计窗口</Label>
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
                          validate: (value) => validateInteger(value, '默认统计窗口', 1, 365),
                        })}
                      />
                      <InputGroupAddon align="inline-end">天</InputGroupAddon>
                    </InputGroup>
                    <p className="text-ui-xs text-muted-foreground">
                      详情页仍可切换当天、7、30、90 天。
                    </p>
                    <FieldError errors={[errors.windowDays]} />
                  </Field>

                  <Field data-invalid={errors.timeoutMilliseconds !== undefined}>
                    <Label htmlFor="monitor-timeout">单次请求超时</Label>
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
                          validate: (value) => validateInteger(value, '超时', 1000, 600_000),
                        })}
                      />
                      <InputGroupAddon align="inline-end">ms</InputGroupAddon>
                    </InputGroup>
                    <FieldError errors={[errors.timeoutMilliseconds]} />
                  </Field>
                </div>

                <FormSection
                  className="border-t border-border pt-5"
                  title="采样前双探测"
                  description="每次采样前先并发发送两条空任务探测，以本次探测作为当下基线，再发送正式请求。"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">经网关空任务</Badge>
                    <Badge variant="outline">MimicAI 自测探测</Badge>
                    <span className="text-ui-2xs text-muted-foreground">
                      先于正式请求并发发送
                    </span>
                  </div>

                  <Field
                    className="max-w-64"
                    data-invalid={errors.startupComparisonGroupCount !== undefined}
                  >
                    <Label htmlFor="monitor-startup-comparison-groups">启动预检组</Label>
                    <Input
                      id="monitor-startup-comparison-groups"
                      type="number"
                      min={0}
                      max={200}
                      step="1"
                      className="tabular-nums"
                      aria-invalid={errors.startupComparisonGroupCount !== undefined}
                      {...form.register('startupComparisonGroupCount', {
                        validate: (value) => validateInteger(value, '启动预检组', 0, 200),
                      })}
                    />
                    <p className="text-ui-xs text-muted-foreground">
                      服务启动或监控重新启用后先补足的启动预检组；推荐 100 组。
                    </p>
                    <FieldError errors={[errors.startupComparisonGroupCount]} />
                  </Field>
                </FormSection>

                <FormSection
                  className="border-t border-border pt-5"
                  title="运行状态"
                  description="决定保存后是否立即开始定时采样。"
                >
                  <Field
                    orientation="horizontal"
                    className="rounded-(--radius-ui-md) border border-border bg-(--cf-surface-recessed)/35 px-3.5 py-3"
                  >
                    <FieldContent>
                      <FieldTitle className="text-ui-xs font-medium">启用定时采样</FieldTitle>
                      <FieldDescription className="text-ui-xs leading-5">
                        {enabled
                          ? `保存后立即按 ${formatInterval(values.intervalMilliseconds)} 的间隔开始采样。`
                          : '保存后暂不采样，可稍后手动启用。'}
                        {' '}
                        停用后调度器不再发起请求，历史样本会保留至留存期结束。
                      </FieldDescription>
                    </FieldContent>
                    <Switch
                      checked={enabled}
                      onCheckedChange={(checked) => form.setValue('enabled', checked === true, { shouldDirty: true })}
                      aria-label="启用实时监控"
                    />
                  </Field>
                </FormSection>
              </div>

              <div className={step === 4 ? 'space-y-6' : 'hidden'}>
                <div className="flex items-start gap-2.5 text-ui-xs leading-5 text-muted-foreground">
                  <CheckCircle2Icon
                    className="mt-0.5 size-3.5 shrink-0 text-(--cf-success)"
                    aria-hidden="true"
                  />
                  <span>
                    {editing
                      ? (enabled ? '保存后立即启用实时监控。' : '保存后保持停用。')
                      : (enabled ? '创建后立即启用实时监控。' : '创建后保持停用。')}
                    {' '}
                    {editing ? '请核对关键配置后保存。' : '请核对关键配置后创建。'}
                  </span>
                </div>

                <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                  <ExperimentSummaryGroup
                    title="测量对象"
                    items={[
                      { key: 'monitor', label: '监控', value: values.name.trim() || '未填写' },
                      {
                        key: 'gateway',
                        label: '网关',
                        value: selectedGateway?.name ?? '未选择网关',
                      },
                      {
                        key: 'endpoint',
                        label: '协议入口',
                        value: selectedEndpoint?.baseUrl ?? '未选择入口',
                        mono: true,
                      },
                      {
                        key: 'protocol',
                        label: '协议',
                        value: selectedProtocol?.title ?? '未选择协议',
                      },
                    ]}
                  />

                  <ExperimentSummaryGroup
                    title="模拟内容"
                    items={[
                      {
                        key: 'request-content',
                        label: '请求内容',
                        value: datasetRevisionId === ''
                          ? '通用 Prompt'
                          : `测试数据 · ${selectedDatasetRevision?.datasetName ?? datasetRevisionId}${selectedDatasetRevision === undefined ? '' : ` · ${protocolById.get(selectedDatasetRevision.protocol)?.title ?? selectedDatasetRevision.protocol} v${selectedDatasetRevision.version}`}`,
                      },
                      {
                        key: 'response-mode',
                        label: '响应方式',
                        value: streaming ? 'SSE 流式' : 'JSON 非流式',
                      },
                      {
                        key: 'timing-preset',
                        label: '时延预设',
                        value: selectedTimingPreset?.name ?? '自定义',
                      },
                      {
                        key: 'baseline-latency',
                        label: '基准延迟',
                        value: (
                          <>
                            {values.expectedLatencyMilliseconds.trim() === ''
                              ? '-'
                              : formatMs(Number(values.expectedLatencyMilliseconds))}
                            {' ± '}
                            {values.expectedLatencyJitter.trim() === ''
                              ? '-'
                              : formatPercent(Number(values.expectedLatencyJitter))}
                          </>
                        ),
                        mono: true,
                      },
                      {
                        key: 'baseline-speed',
                        label: '生成速度',
                        value: (
                          <>
                            {values.expectedGenerationSpeed.trim() === ''
                              ? '-'
                              : formatSpeed(Number(values.expectedGenerationSpeed), labels.speedUnit)}
                            {' ± '}
                            {values.expectedGenerationSpeedJitter.trim() === ''
                              ? '-'
                              : formatPercent(Number(values.expectedGenerationSpeedJitter))}
                          </>
                        ),
                        mono: true,
                      },
                    ]}
                  />

                  <ExperimentSummaryGroup
                    title="采样节奏"
                    items={[
                      {
                        key: 'interval',
                        label: '采样间隔',
                        value: `每 ${formatInterval(values.intervalMilliseconds)}`,
                      },
                      {
                        key: 'window',
                        label: '统计窗口',
                        value: `最近 ${values.windowDays || '-'} 天`,
                      },
                      {
                        key: 'timeout',
                        label: '单次超时',
                        value: values.timeoutMilliseconds.trim() === ''
                          ? '-'
                          : formatMs(Number(values.timeoutMilliseconds)),
                        mono: true,
                      },
                      {
                        key: 'probes',
                        label: '批前双探测',
                        value: `每次采样前 2 条 · 启动预检 ${values.startupComparisonGroupCount || '-'} 组`,
                      },
                    ]}
                  />

                  <ExperimentSummaryGroup
                    title="运行状态"
                    items={[
                      {
                        key: 'enabled',
                        label: '生效状态',
                        value: `${editing ? '保存后' : '创建后'}${enabled ? '立即启用' : '保持停用'}`,
                      },
                      {
                        key: 'last-sample',
                        label: '最近采样',
                        value: editing && monitor.lastSampleTime !== null
                          ? formatDate(monitor.lastSampleTime)
                          : editing
                            ? '尚无采样记录'
                            : enabled
                              ? '创建后开始首次采样'
                              : '尚未启用',
                        mono: true,
                      },
                    ]}
                  />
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
              下一步：{MONITOR_STEPS[step + 1]?.label}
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
