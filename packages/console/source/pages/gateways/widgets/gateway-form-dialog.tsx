import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  KeyRoundIcon,
  PlugZapIcon,
  ServerIcon,
} from 'lucide-react'

import { StatusText } from '@taicode/common-web/components'
import { FormDialog } from '@taicode/common-web/components/form-dialog'
import { LoadingButton } from '@taicode/common-web/components/loading-button'
import { getErrorMessage } from '@taicode/common-base/error'
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldError,
  Input,
  Label,
  Step,
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import { EXPERIMENT_STEP_CLASS_NAME } from '@root/base/experiment-steps'

import type {
  CreateGatewayInput,
  DatasetProtocol,
  GatewayConnectionTestInput,
  GatewayConnectionTestResult,
  GatewayView,
  UpdateGatewayInput,
} from '@root/services/mimicai'

export interface GatewaySubmitPayload {
  readonly create: CreateGatewayInput
  readonly update: UpdateGatewayInput
}

interface GatewayFormValues {
  readonly name: string
  readonly description: string
  readonly mimicaiBaseUrl: string
  readonly defaultModel: string
  readonly apiKey: string
  readonly clearApiKey: boolean
}

const DEFAULT_MIMICAI_BASE_URL = 'http://host.docker.internal:8451'
const DEFAULT_MODEL = 'mimicai-demo'

const EMPTY_FORM: GatewayFormValues = {
  name: '',
  description: '',
  mimicaiBaseUrl: DEFAULT_MIMICAI_BASE_URL,
  defaultModel: DEFAULT_MODEL,
  apiKey: '',
  clearApiKey: false,
}

const STEPS = [
  {
    key: 'identity',
    label: '创建网关',
    title: '创建网关',
    description: '先建立网关记录。完成下一步配置并保存后，网关才会出现在列表和任务选择中。',
  },
  {
    key: 'protocols',
    label: '协议配置',
    title: '选择支持协议',
    description: '选择目标网关需要承载的模型接口协议；任务和监控只能使用这里选中的协议入口。',
  },
  {
    key: 'upstream',
    label: '接入 MimicAI',
    title: '接入 MimicAI',
    description: '配置 MimicAI 上游信息，并按每个协议提供的完整接入地址与说明完成目标网关配置。',
  },
] as const

interface GatewayFormDialogProps {
  readonly open: boolean
  readonly gateway: GatewayView | null
  readonly protocols: readonly DatasetProtocol[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: GatewaySubmitPayload) => Promise<void>
  readonly onTestConnection: (
    input: GatewayConnectionTestInput,
  ) => Promise<GatewayConnectionTestResult>
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function endpointPathOf(protocol: DatasetProtocol, model: string): string {
  return protocol.endpointPathTemplate.replaceAll(
    '{model}',
    encodeURIComponent(model.trim() || DEFAULT_MODEL),
  )
}

function fullEndpointPreview(baseUrl: string, protocol: DatasetProtocol, model: string, fallbackBaseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  const resolvedBaseUrl = normalized === '' ? fallbackBaseUrl : normalized
  return `${resolvedBaseUrl}${endpointPathOf(protocol, model)}`
}

function durationLabel(durationMilliseconds: number): string {
  if (durationMilliseconds < 1000) return `${durationMilliseconds} ms`
  return `${(durationMilliseconds / 1000).toFixed(1)} 秒`
}

interface GatewayProbeSummary {
  readonly succeeded: boolean
  readonly statusCode: number | null
  readonly durationMilliseconds: number
  readonly message: string
}

interface ProbeLineProps {
  readonly label: string
  readonly probe: GatewayProbeSummary
}

function ProbeLine(props: ProbeLineProps) {
  const { label, probe } = props
  const Icon = probe.succeeded ? CheckCircle2Icon : CircleAlertIcon
  return (
    <div className="flex items-start gap-2 text-current">
      <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-ui-xs font-medium">{label}</span>
          <span className="text-ui-2xs tabular-nums opacity-70">
            {probe.statusCode === null ? '未连接' : `HTTP ${probe.statusCode}`}
            {' · '}
            {durationLabel(probe.durationMilliseconds)}
          </span>
        </div>
        <p className="mt-0.5 text-ui-xs leading-5 opacity-80">{probe.message}</p>
      </div>
    </div>
  )
}

export function GatewayFormDialog(props: GatewayFormDialogProps) {
  const {
    open,
    gateway,
    protocols,
    saving,
    onOpenChange,
    onSubmit,
    onTestConnection,
  } = props
  const editing = gateway !== null
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [completedSteps, setCompletedSteps] = useState<readonly number[]>([])
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [enabledProtocols, setEnabledProtocols] = useState<Record<string, boolean>>({})
  const [endpointUrls, setEndpointUrls] = useState<Record<string, string>>({})
  const [endpointErrors, setEndpointErrors] = useState<Record<string, string>>({})
  const [protocolValidationAttempted, setProtocolValidationAttempted] = useState(false)
  const [testingProtocol, setTestingProtocol] = useState<string | null>(null)
  const [testErrors, setTestErrors] = useState<Record<string, string>>({})
  const [testResults, setTestResults] = useState<Record<string, GatewayConnectionTestResult>>({})
  const form = useForm<GatewayFormValues>({ defaultValues: EMPTY_FORM })
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const nextStep: 0 | 1 | 2 = gateway === null ? 0 : 1
    setStep(nextStep)
    setCompletedSteps(gateway === null ? [] : [0])
    setSubmitError(null)
    setEndpointErrors({})
    setProtocolValidationAttempted(false)
    setTestingProtocol(null)
    setTestErrors({})
    setTestResults({})
    form.reset(gateway === null
      ? EMPTY_FORM
      : {
          name: gateway.name,
          description: gateway.description ?? '',
          mimicaiBaseUrl: gateway.mimicaiBaseUrl ?? DEFAULT_MIMICAI_BASE_URL,
          defaultModel: gateway.defaultModel ?? DEFAULT_MODEL,
          apiKey: '',
          clearApiKey: false,
        })

    const enabled: Record<string, boolean> = {}
    const urls: Record<string, string> = {}
    for (const protocol of protocols) {
      const endpoint = gateway?.endpoints.find((item) => item.protocol === protocol.id)
      enabled[protocol.id] = endpoint !== undefined
      urls[protocol.id] = endpoint?.baseUrl ?? ''
    }
    if (gateway === null && protocols[0] !== undefined) {
      enabled[protocols[0].id] = true
    }
    setEnabledProtocols(enabled)
    setEndpointUrls(urls)
  }, [form, gateway, open, protocols])

  const values = form.watch()
  const errors = form.formState.errors
  const apiKeySet = editing && gateway.apiKeySet
  const activeStep = STEPS[step]
  const selectedProtocols = protocols.filter((protocol) => (
    enabledProtocols[protocol.id] === true
  ))
  const currentStepErrors = step === 0
    ? [errors.name?.message].filter((message): message is string => message !== undefined)
    : step === 1
      ? selectedProtocols.length === 0 && protocolValidationAttempted
        ? ['至少选择一种网关支持的接口协议']
        : []
      : [
          errors.mimicaiBaseUrl?.message,
          errors.defaultModel?.message,
          ...Object.values(endpointErrors),
        ].filter((message): message is string => message !== undefined)

  useEffect(() => {
    if (!open) return
    const scroller = bodyRef.current?.closest('[data-slot="dialog-body"]')
    if (scroller instanceof HTMLElement) scroller.scrollTop = 0
  }, [open, step])

  useEffect(() => {
    setTestErrors({})
    setTestResults({})
  }, [
    enabledProtocols,
    endpointUrls,
    values.apiKey,
    values.clearApiKey,
    values.defaultModel,
    values.mimicaiBaseUrl,
  ])

  useEffect(() => {
    const subscription = form.watch((_nextValues, info) => {
      if (info.name === 'name' || info.name === 'description') {
        setCompletedSteps((current) => current.filter((index) => index !== 0))
      }
      if (info.name === 'mimicaiBaseUrl' || info.name === 'defaultModel') {
        setCompletedSteps((current) => current.filter((index) => index !== 2))
      }
    })
    return () => subscription.unsubscribe()
  }, [form])

  function clearEndpointError(protocol: string): void {
    setEndpointErrors((current) => {
      if (current[protocol] === undefined) return current
      const next = { ...current }
      delete next[protocol]
      return next
    })
  }

  async function validateIdentity(): Promise<boolean> {
    setSubmitError(null)
    return form.trigger(['name', 'description'], { shouldFocus: true })
  }

  async function validateUpstream(): Promise<boolean> {
    setSubmitError(null)
    return form.trigger(['mimicaiBaseUrl', 'defaultModel'], { shouldFocus: true })
  }

  function validateProtocols(): boolean {
    setSubmitError(null)
    if (selectedProtocols.length > 0) return true
    setProtocolValidationAttempted(true)
    return false
  }

  async function selectedEndpoints(): Promise<CreateGatewayInput['endpoints'] | null> {
    setSubmitError(null)
    if (!validateProtocols()) return null
    if (!await validateUpstream()) return null

    const selected = protocols
      .filter((protocol) => enabledProtocols[protocol.id] === true)
      .map((protocol) => ({
        protocol: protocol.id,
        baseUrl: endpointUrls[protocol.id]?.trim() ?? '',
      }))
    const nextErrors: Record<string, string> = {}
    for (const endpoint of selected) {
      if (!isHttpUrl(endpoint.baseUrl)) {
        nextErrors[endpoint.protocol] = '请输入有效的 HTTP 或 HTTPS 地址'
      }
    }
    setEndpointErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return null
    return selected
  }

  function buildTestInput(endpoint: CreateGatewayInput['endpoints'][number]): GatewayConnectionTestInput {
    const current = form.getValues()
    const apiKey = current.apiKey.trim()
    return {
      ...(gateway === null ? {} : { gatewayId: gateway.id }),
      mimicaiBaseUrl: current.mimicaiBaseUrl.trim().replace(/\/+$/, ''),
      model: current.defaultModel.trim(),
      protocol: endpoint.protocol,
      baseUrl: endpoint.baseUrl.replace(/\/+$/, ''),
      ...(apiKey !== ''
        ? { apiKey }
        : current.clearApiKey || gateway === null
          ? { apiKey: null }
          : {}),
    }
  }

  async function goToStep(index: 0 | 1 | 2): Promise<void> {
    setSubmitError(null)
    if (index <= step) {
      setStep(index)
      return
    }
    if (index >= 1) {
      if (!await validateIdentity()) return
      setCompletedSteps((current) => current.includes(0) ? current : [...current, 0])
    }
    if (index >= 2) {
      if (!validateProtocols()) return
      setCompletedSteps((current) => current.includes(1) ? current : [...current, 1])
    }
    setStep(index)
  }

  function goNext(): void {
    if (step === 2) return
    void goToStep((step + 1) as 1 | 2)
  }

  function goBack(): void {
    if (step === 0) return
    setSubmitError(null)
    setStep((step - 1) as 0 | 1)
  }

  async function testConnection(protocol: string): Promise<void> {
    setTestErrors((current) => {
      if (current[protocol] === undefined) return current
      const next = { ...current }
      delete next[protocol]
      return next
    })
    setTestResults((current) => {
      if (current[protocol] === undefined) return current
      const next = { ...current }
      delete next[protocol]
      return next
    })
    const upstreamValid = await form.trigger(
      ['mimicaiBaseUrl', 'defaultModel'],
      { shouldFocus: true },
    )
    if (!upstreamValid) return
    const baseUrl = endpointUrls[protocol]?.trim() ?? ''
    if (!isHttpUrl(baseUrl)) {
      setEndpointErrors((current) => ({
        ...current,
        [protocol]: '请输入有效的 HTTP 或 HTTPS 地址',
      }))
      return
    }
    const input = buildTestInput({ protocol, baseUrl })
    setTestingProtocol(protocol)
    try {
      const result = await onTestConnection(input)
      setTestResults((current) => ({ ...current, [protocol]: result }))
    } catch (cause) {
      setTestErrors((current) => ({ ...current, [protocol]: getErrorMessage(cause) }))
    } finally {
      setTestingProtocol(null)
    }
  }

  async function save(): Promise<void> {
    const endpoints = await selectedEndpoints()
    if (endpoints === null) return
    const current = form.getValues()
    const apiKey = current.apiKey.trim()
    const create = {
      name: current.name.trim(),
      ...(current.description.trim() === '' ? {} : { description: current.description.trim() }),
      mimicaiBaseUrl: current.mimicaiBaseUrl.trim().replace(/\/+$/, ''),
      defaultModel: current.defaultModel.trim(),
      ...(apiKey === '' ? {} : { apiKey }),
      endpoints,
    } satisfies CreateGatewayInput
    const update = {
      name: current.name.trim(),
      description: current.description.trim() || null,
      mimicaiBaseUrl: current.mimicaiBaseUrl.trim().replace(/\/+$/, ''),
      defaultModel: current.defaultModel.trim(),
      endpoints,
      ...(current.clearApiKey ? { apiKey: null } : apiKey === '' ? {} : { apiKey }),
    } satisfies UpdateGatewayInput

    try {
      await onSubmit({ create, update })
    } catch (cause) {
      setSubmitError(getErrorMessage(cause))
    }
  }

  function handleFormSubmit(): void {
    if (step < 2) {
      goNext()
      return
    }
    void save()
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) onOpenChange(false) }}
      title={editing ? '编辑网关' : '新建网关'}
      description={editing
        ? '更新网关接入配置；保存前可以重新测试 MimicAI 与目标网关的完整链路。'
        : '分三步完成：创建网关、配置支持协议、接入 MimicAI。'}
      size="2xl"
      className="max-h-[min(92dvh,56rem)]"
      bodyClassName="p-0"
      onSubmit={handleFormSubmit}
      footer={(
        <>
          {step === 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:mr-auto"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:mr-auto"
              onClick={goBack}
            >
              <ChevronLeftIcon />
              上一步
            </Button>
          )}
          {step < 2 ? (
            <Button
              type="button"
              size="sm"
              onClick={goNext}
            >
              下一步：{STEPS[step + 1]?.label}
              <ChevronRightIcon />
            </Button>
          ) : (
            <LoadingButton
              as={Button}
              type="button"
              loading={saving}
              loadingText="正在保存…"
              onClick={() => { void save() }}
            >
              {editing ? '保存修改' : '完成配置'}
            </LoadingButton>
          )}
        </>
      )}
    >
      <Step
        aria-label="网关配置步骤"
        className={EXPERIMENT_STEP_CLASS_NAME}
        steps={STEPS}
        current={step}
        completed={completedSteps}
        onSelect={(index) => { void goToStep(index as 0 | 1 | 2) }}
      />

      <div ref={bodyRef} className="px-4 py-5 sm:px-5">
        {currentStepErrors.length > 0 ? (
          <Alert variant="destructive" className="mb-5">
            <CircleAlertIcon />
            <AlertTitle>当前步骤还需修正</AlertTitle>
            <AlertDescription>
              共 {currentStepErrors.length} 项：{currentStepErrors[0]}
            </AlertDescription>
          </Alert>
        ) : null}
        {submitError === null ? null : (
          <Alert variant="destructive" className="mb-5">
            <CircleAlertIcon />
            <AlertTitle>暂时无法保存</AlertTitle>
            <AlertDescription>{submitError}</AlertDescription>
          </Alert>
        )}

        <div className="mb-5">
          <h3 className="text-base font-semibold text-foreground">{activeStep.title}</h3>
          <p className="mt-1 max-w-2xl text-ui-sm text-muted-foreground">{activeStep.description}</p>
        </div>

        <div className={step === 0 ? 'space-y-5' : 'hidden'}>
          <div className="grid gap-4">
            <Field data-invalid={errors.name !== undefined}>
              <Label htmlFor="gateway-name">网关名称</Label>
              <Input
                id="gateway-name"
                autoComplete="off"
                maxLength={120}
                placeholder="例如：HK 生产网关"
                aria-invalid={errors.name !== undefined}
                {...form.register('name', {
                  validate: (value) => value.trim() !== '' || '网关名称不能为空',
                })}
              />
              <p className="text-ui-xs text-muted-foreground">用于列表、任务和报告中识别这组网关配置。</p>
              <FieldError errors={[errors.name]} />
            </Field>

            <Field data-invalid={errors.description !== undefined}>
              <Label htmlFor="gateway-description">描述</Label>
              <Textarea
                id="gateway-description"
                rows={3}
                maxLength={500}
                className="min-h-20 resize-none"
                placeholder="可选，说明网关所在环境或用途"
                {...form.register('description')}
              />
              <p className="text-ui-xs text-muted-foreground">最多 500 字，不影响测试执行。</p>
              <FieldError errors={[errors.description]} />
            </Field>
          </div>

          <Alert variant="muted">
            <ChevronRightIcon />
            <AlertTitle>下一步配置支持协议</AlertTitle>
            <AlertDescription>
              选择目标网关支持的模型接口协议；MimicAI 完整接入地址和说明会在第三步提供。
            </AlertDescription>
          </Alert>
        </div>

        <div className={step === 1 ? 'grid gap-2.5' : 'hidden'}>
          {protocols.map((protocol) => {
            const enabled = enabledProtocols[protocol.id] === true
            return (
              <div
                key={protocol.id}
                className={[
                  'rounded-(--radius-ui-md) border px-4 py-3.5 transition-colors',
                  enabled
                    ? 'border-border bg-background'
                    : 'border-border/70 bg-(--cf-surface-recessed)/35',
                ].join(' ')}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className={enabled
                        ? 'text-ui-sm font-semibold text-foreground'
                        : 'text-ui-sm font-semibold text-muted-foreground'}
                      >
                        {protocol.title}
                      </span>
                      <code className="font-mono text-ui-2xs text-muted-foreground">
                        {protocol.id}
                      </code>
                    </div>
                    <p className="mt-1.5 text-ui-xs leading-5 text-muted-foreground">
                      {protocol.description || '代码注册的模型接口协议。'}
                    </p>
                    <p className="mt-1.5 break-all font-mono text-ui-2xs text-muted-foreground/80">
                      请求路径 {protocol.endpointPathTemplate}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
                    <StatusText tone={enabled ? 'success' : 'neutral'} size="xs">
                      {enabled ? '已选择' : '未选择'}
                    </StatusText>
                    <Switch
                      checked={enabled}
                      onCheckedChange={(checked) => {
                        const nextEnabled = checked === true
                        setEnabledProtocols((current) => ({
                          ...current,
                          [protocol.id]: nextEnabled,
                        }))
                        setCompletedSteps((current) => current.filter((index) => index !== 1))
                        setProtocolValidationAttempted(false)
                        setSubmitError(null)
                        clearEndpointError(protocol.id)
                      }}
                      aria-label={`选择 ${protocol.title}`}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className={step === 2 ? 'grid gap-5' : 'hidden'}>
          <Alert variant="muted">
            <ServerIcon />
            <AlertTitle>MimicAI 上游</AlertTitle>
            <AlertDescription>
              配置目标网关可访问的 MimicAI 地址。下面的协议接入地址会根据这里填写的内容实时生成。
            </AlertDescription>
          </Alert>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <Field data-invalid={errors.mimicaiBaseUrl !== undefined}>
              <Label htmlFor="gateway-mimicai-url">MimicAI 地址</Label>
              <Input
                id="gateway-mimicai-url"
                autoComplete="off"
                className="font-mono text-ui-xs"
                placeholder={DEFAULT_MIMICAI_BASE_URL}
                aria-invalid={errors.mimicaiBaseUrl !== undefined}
                {...form.register('mimicaiBaseUrl', {
                  validate: (value) => {
                    const normalized = value.trim()
                    if (normalized === '') return '请填写 MimicAI 地址'
                    return isHttpUrl(normalized) || '请输入有效的 HTTP 或 HTTPS 地址'
                  },
                })}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-ui-2xs text-muted-foreground">快速填入</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    form.setValue('mimicaiBaseUrl', 'http://mimicai:8080', {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }}
                >
                  同一 Compose 网络
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    form.setValue('mimicaiBaseUrl', DEFAULT_MIMICAI_BASE_URL, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }}
                >
                  宿主机 / 其他容器
                </Button>
              </div>
              <FieldError errors={[errors.mimicaiBaseUrl]} />
            </Field>

            <Field data-invalid={errors.defaultModel !== undefined}>
              <Label htmlFor="gateway-default-model">默认模型</Label>
              <Input
                id="gateway-default-model"
                autoComplete="off"
                maxLength={200}
                placeholder={DEFAULT_MODEL}
                aria-invalid={errors.defaultModel !== undefined}
                {...form.register('defaultModel', {
                  validate: (value) => value.trim() !== '' || '默认模型不能为空',
                })}
              />
              <p className="text-ui-xs text-muted-foreground">新建测试任务和实时监控时会自动带入，仍可按任务覆盖。</p>
              <FieldError errors={[errors.defaultModel]} />
            </Field>
          </div>

          <Field>
            <Label htmlFor="gateway-api-key">目标网关 API Key</Label>
            <Input
              id="gateway-api-key"
              type="password"
              autoComplete="new-password"
              maxLength={500}
              disabled={values.clearApiKey}
              placeholder={apiKeySet ? '留空保持原值' : '可选，写入后不再回显'}
              {...form.register('apiKey')}
            />
            <p className="text-ui-xs text-muted-foreground">
              {apiKeySet
                ? '当前已加密保存。留空保持不变，输入新值会覆盖。'
                : '可选。请求目标网关时会按协议自动转换为对应鉴权头。'}
            </p>
          </Field>

          {apiKeySet ? (
            <div className="flex items-center justify-between gap-3 rounded-(--radius-ui-md) border border-border px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <div className="text-ui-xs font-medium text-foreground">清除已保存的 API Key</div>
                  <div className="text-ui-2xs text-muted-foreground">保存后，后续请求不再携带鉴权。</div>
                </div>
              </div>
              <Switch
                checked={values.clearApiKey}
                onCheckedChange={(checked) => {
                  form.setValue('clearApiKey', checked === true, { shouldDirty: true })
                  if (checked === true) form.setValue('apiKey', '')
                }}
                aria-label="清除已保存的 API Key"
              />
            </div>
          ) : null}

          <section className="border-t border-border pt-5">
            <div>
              <h4 className="text-ui-sm font-semibold text-foreground">协议接入信息</h4>
              <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                将每个 MimicAI 完整地址配置为目标网关对应协议的上游入口，再填写 MimicAI
                访问目标网关时使用的根地址并测试连接。
              </p>
            </div>

            {selectedProtocols.length === 0 ? (
              <Alert variant="destructive" className="mt-4">
                <CircleAlertIcon />
                <AlertTitle>尚未选择协议</AlertTitle>
                <AlertDescription>请先返回第二步，至少选择一个目标网关支持的协议。</AlertDescription>
              </Alert>
            ) : (
              <div className="mt-4 grid gap-3">
                {selectedProtocols.map((protocol) => {
                  const endpointError = endpointErrors[protocol.id]
                  const testError = testErrors[protocol.id]
                  const testResult = testResults[protocol.id]
                  const currentBaseUrl = endpointUrls[protocol.id] ?? ''
                  const mimicaiEndpoint = fullEndpointPreview(
                    values.mimicaiBaseUrl,
                    protocol,
                    values.defaultModel,
                    DEFAULT_MIMICAI_BASE_URL,
                  )
                  const gatewayEndpoint = fullEndpointPreview(
                    currentBaseUrl,
                    protocol,
                    values.defaultModel,
                    'https://gateway.example.com',
                  )
                  return (
                    <article
                      key={protocol.id}
                      className="overflow-hidden rounded-(--radius-ui-md) border border-border bg-background"
                    >
                      <div className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <div className="truncate text-ui-sm font-semibold text-foreground">
                            {protocol.title}
                          </div>
                          <div className="mt-0.5 font-mono text-ui-2xs text-muted-foreground">
                            {protocol.id}
                          </div>
                        </div>
                      </div>

                      <div className="border-t border-border px-4 py-4">
                        <div className="rounded-(--radius-ui-sm) border border-border bg-(--cf-surface-recessed)/45 px-3 py-3">
                          <p className="text-ui-xs font-medium text-foreground">MimicAI 完整接入地址</p>
                          <p className="mt-2 break-all font-mono text-ui-xs text-foreground">
                            {mimicaiEndpoint}
                          </p>
                          <p className="mt-2 text-ui-xs leading-5 text-muted-foreground">
                            {protocol.description || '使用代码注册的协议适配器接入 MimicAI。'}
                          </p>
                          <p className="mt-1 text-ui-xs leading-5 text-muted-foreground">
                            在目标网关中添加此上游地址，并按 {protocol.title} 协议转发请求。
                          </p>
                        </div>

                        <Field className="mt-4" data-invalid={endpointError !== undefined}>
                          <Label htmlFor={`gateway-endpoint-${protocol.id}`}>目标网关根地址</Label>
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <Input
                              id={`gateway-endpoint-${protocol.id}`}
                              autoComplete="off"
                              className="min-w-0 flex-1 font-mono text-ui-xs"
                              placeholder="https://gateway.example.com"
                              aria-invalid={endpointError !== undefined}
                              value={currentBaseUrl}
                              onChange={(event) => {
                                const value = event.target.value
                                setEndpointUrls((current) => ({ ...current, [protocol.id]: value }))
                                clearEndpointError(protocol.id)
                              }}
                            />
                            <LoadingButton
                              as={Button}
                              type="button"
                              variant="outline"
                              size="sm"
                              className="shrink-0"
                              loading={testingProtocol === protocol.id}
                              loadingText="测试中…"
                              disabled={saving || testingProtocol !== null}
                              onClick={() => { void testConnection(protocol.id) }}
                            >
                              <PlugZapIcon />
                              测试连接
                            </LoadingButton>
                          </div>
                          <div className="rounded-(--radius-ui-sm) border border-border bg-(--cf-surface-recessed)/45 px-3 py-2.5">
                            <p className="text-ui-xs leading-5 text-muted-foreground">
                              目标网关完整入口由网关根地址拼接协议请求路径。
                            </p>
                            <p className="mt-1 break-all font-mono text-ui-xs text-foreground/80">
                              {gatewayEndpoint}
                            </p>
                          </div>
                          {endpointError === undefined ? null : <FieldError>{endpointError}</FieldError>}
                          {testError === undefined ? null : (
                            <Alert variant="destructive" className="mt-3">
                              <CircleAlertIcon />
                              <AlertTitle>测试请求失败</AlertTitle>
                              <AlertDescription>{testError}</AlertDescription>
                            </Alert>
                          )}
                          {testResult === undefined ? null : (
                            <Alert
                              variant={testResult.succeeded ? 'default' : 'destructive'}
                              className="mt-3"
                            >
                              {testResult.succeeded ? (
                                <CheckCircle2Icon className="text-(--cf-success)" />
                              ) : (
                                <CircleAlertIcon />
                              )}
                              <AlertTitle>{testResult.succeeded ? '链路连接通过' : '链路尚未接通'}</AlertTitle>
                              <AlertDescription>
                                <div className="mt-1 grid gap-2 sm:grid-cols-2">
                                  <ProbeLine label="MimicAI 地址" probe={testResult.mimicai} />
                                  <ProbeLine label="目标网关链路" probe={testResult.gateway} />
                                </div>
                              </AlertDescription>
                            </Alert>
                          )}
                        </Field>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </FormDialog>
  )
}
