import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'

import { LoadingButton } from '@taicode/common-web/components/loading-button'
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
  Switch,
  Textarea,
} from '@taicode/common-web/ui'

import { formatMs, formatNumber } from '@root/format'

import type {
  CassetteSummary,
  CreateTestTaskInput,
  TestTaskView,
  TimingProfile,
  UpdateTestTaskInput,
} from '@root/services/mimicai'

export type TaskMode = 'manual' | 'once' | 'cron'

export interface TaskFormValues {
  readonly name: string
  readonly description: string
  readonly targetBaseUrl: string
  readonly apiKey: string
  readonly model: string
  readonly path: string
  readonly prompt: string
  readonly cassetteName: string
  readonly profileName: string
  readonly expectedTtftMs: string
  readonly expectedTps: string
  readonly concurrency: string
  readonly totalRequests: string
  readonly warmupRequests: string
  readonly timeoutMs: string
  readonly nopPath: string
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
  targetBaseUrl: 'http://localhost:8451',
  apiKey: '',
  model: 'mimicai-demo',
  path: '/v1/chat/completions',
  prompt: '',
  cassetteName: '',
  profileName: '',
  expectedTtftMs: '800',
  expectedTps: '40',
  concurrency: '4',
  totalRequests: '20',
  warmupRequests: '2',
  timeoutMs: '120000',
  nopPath: '/nop',
  baselineRequests: '5',
  mode: 'manual',
  cron: '*/30 * * * *',
  runAt: '',
  streaming: true,
  enabled: true,
}

interface TaskFormDialogProps {
  readonly open: boolean
  readonly task: TestTaskView | null
  readonly cassettes: readonly CassetteSummary[]
  readonly profiles: readonly TimingProfile[]
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (payload: TaskSubmitPayload) => Promise<void>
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
    targetBaseUrl: task.targetBaseUrl,
    apiKey: '',
    model: task.model,
    path: task.path,
    prompt: task.prompt ?? '',
    cassetteName: task.cassetteName ?? '',
    profileName: task.profileName ?? '',
    expectedTtftMs: String(task.expectedTtftMs),
    expectedTps: String(task.expectedTps),
    concurrency: String(task.concurrency),
    totalRequests: String(task.totalRequests),
    warmupRequests: String(task.warmupRequests),
    timeoutMs: String(task.timeoutMs),
    nopPath: task.nopPath,
    baselineRequests: String(task.baselineRequests),
    mode: task.mode === 'once' || task.mode === 'cron' ? task.mode : 'manual',
    cron: task.cron ?? '*/30 * * * *',
    runAt: task.mode === 'once' ? toDateTimeLocal(task.nextRunTime) : '',
    streaming: task.streaming,
    enabled: task.enabled,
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

function validateHttpUrl(value: string): true | string {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '目标网关必须是有效的 HTTP 或 HTTPS 地址'
    return true
  } catch {
    return '目标网关必须是有效的 HTTP 或 HTTPS 地址'
  }
}

function buildTaskBody(form: TaskFormValues): TaskSubmitPayload {
  const name = form.name.trim()
  if (name === '') throw new Error('任务名称不能为空')

  const targetBaseUrl = form.targetBaseUrl.trim()
  const targetValidation = validateHttpUrl(targetBaseUrl)
  if (targetValidation !== true) throw new Error(targetValidation)

  const model = form.model.trim()
  if (model === '') throw new Error('模型不能为空')

  const path = form.path.trim()
  if (path === '') throw new Error('请求路径不能为空')

  const nopPath = form.nopPath.trim()
  if (nopPath === '') throw new Error('nop 路径不能为空')

  const parseInteger = (value: string, label: string, min: number, max: number): number => {
    const result = validateInteger(value, label, min, max)
    if (result !== true) throw new Error(result)
    return Number(value)
  }

  const concurrency = parseInteger(form.concurrency, '并发', 1, 200)
  const totalRequests = parseInteger(form.totalRequests, '总请求数', 1, 20_000)
  const warmupRequests = parseInteger(form.warmupRequests, '预热请求', 0, 2000)
  const timeoutMs = parseInteger(form.timeoutMs, '超时', 1000, 600_000)
  const expectedTtftMs = parseInteger(form.expectedTtftMs, '期望 TTFT', 0, 600_000)
  const baselineRequests = parseInteger(form.baselineRequests, '基线探测次数', 0, 200)

  const expectedTps = Number(form.expectedTps)
  if (!Number.isFinite(expectedTps) || expectedTps <= 0 || expectedTps > 100_000) {
    throw new Error('期望 TPS 必须是大于 0 且不超过 100000 的数字')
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
  const apiKey = form.apiKey.trim() || undefined

  const common = {
    name,
    description,
    targetBaseUrl,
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
    expectedTtftMs,
    expectedTps,
    nopPath,
    baselineRequests,
    mode: form.mode,
    cron: form.mode === 'cron' ? form.cron.trim() : undefined,
    runAt,
    enabled: form.enabled,
  }

  return {
    create: {
      ...common,
      ...(apiKey === undefined ? {} : { apiKey }),
    },
    update: {
      ...common,
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(form.mode === 'cron' ? {} : { cron: '' }),
    },
  }
}

export function TaskFormDialog(props: TaskFormDialogProps) {
  const { open, task, cassettes, profiles, saving, onOpenChange, onSubmit } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<TaskFormValues>({
    defaultValues: EMPTY_TASK,
  })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset(task === null ? EMPTY_TASK : toFormValues(task))
  }, [form, open, task])

  const mode = form.watch('mode')
  const cassetteName = form.watch('cassetteName')
  const profileName = form.watch('profileName')
  const streaming = form.watch('streaming')
  const enabled = form.watch('enabled')
  const errors = form.formState.errors
  const editing = task !== null

  const missingCassette = cassetteName !== ''
    && !cassettes.some((item) => item.name === cassetteName)
  const missingProfile = profileName !== ''
    && !profiles.some((item) => item.name === profileName)

  const changeProfile = (value: string) => {
    const selected = profiles.find((item) => item.name === value)
    form.setValue('profileName', value, { shouldDirty: true })
    if (selected !== undefined) {
      form.setValue('expectedTtftMs', String(selected.ttftMs), { shouldDirty: true, shouldValidate: true })
      form.setValue('expectedTps', String(selected.tps), { shouldDirty: true, shouldValidate: true })
    }
  }

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    try {
      await onSubmit(buildTaskBody(values))
    } catch (cause) {
      setSubmitError(errorMessage(cause))
    }
  })

  const formId = 'mimicai-task-form'

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onOpenChange(false) }}>
      <DialogContent className="h-[min(90dvh,60rem)] sm:max-w-(--dialog-width-2xl)">
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle>{editing ? '编辑测试任务' : '新建测试任务'}</DialogTitle>
          <DialogDescription>MimicAI 会在任务开始时先测 nop 基线，再执行正式请求。</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-col overflow-hidden p-0">
          <form id={formId} className="flex h-full min-h-0 flex-col" onSubmit={handleSubmit}>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {submitError === null ? null : (
                <div className="px-5 pt-4">
                  <Alert variant="destructive">
                    <AlertDescription>{submitError}</AlertDescription>
                  </Alert>
                </div>
              )}

              <section className="border-b border-border bg-(--cf-surface-recessed)/30 px-5 py-4">
                <h3 className="mb-3 text-ui-sm font-semibold text-foreground">基础信息</h3>
                <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
                  <Field data-invalid={errors.name !== undefined}>
                    <Label htmlFor="task-name">任务名称</Label>
                    <Input
                      id="task-name"
                      autoComplete="off"
                      className="bg-background"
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
                    <Input
                      id="task-description"
                      autoComplete="off"
                      className="bg-background"
                      placeholder="可选"
                      {...form.register('description')}
                    />
                    <FieldError errors={[errors.description]} />
                  </Field>
                </div>
              </section>

              <section className="border-b border-border px-5 py-4">
                <h3 className="mb-3 text-ui-sm font-semibold text-foreground">请求内容</h3>
                <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
                  <Field data-invalid={errors.targetBaseUrl !== undefined}>
                    <Label htmlFor="task-target">目标网关</Label>
                    <Input
                      id="task-target"
                      autoComplete="off"
                      placeholder="http://localhost:8451"
                      aria-invalid={errors.targetBaseUrl !== undefined}
                      {...form.register('targetBaseUrl', { validate: validateHttpUrl })}
                    />
                    <FieldError errors={[errors.targetBaseUrl]} />
                  </Field>

                  <Field data-invalid={errors.apiKey !== undefined}>
                    <Label htmlFor="task-api-key">API Key</Label>
                    <Input
                      id="task-api-key"
                      type="password"
                      autoComplete="new-password"
                      placeholder={editing && task.apiKeySet ? '留空保持原值' : 'sk-...'}
                      {...form.register('apiKey')}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      {!editing
                        ? '可选，作为 Bearer Token 发送给目标网关。'
                        : task.apiKeySet
                          ? '已配置 API Key；留空表示不修改。'
                          : '当前未配置 API Key，填写后会保存。'}
                    </p>
                    <FieldError errors={[errors.apiKey]} />
                  </Field>

                  <Field data-invalid={errors.model !== undefined}>
                    <Label htmlFor="task-model">模型</Label>
                    <Input
                      id="task-model"
                      autoComplete="off"
                      placeholder="mimicai-demo"
                      aria-invalid={errors.model !== undefined}
                      {...form.register('model', {
                        validate: (value) => value.trim() !== '' || '模型不能为空',
                      })}
                    />
                    <FieldError errors={[errors.model]} />
                  </Field>

                  <Field data-invalid={errors.path !== undefined}>
                    <Label htmlFor="task-path">请求路径</Label>
                    <Input
                      id="task-path"
                      autoComplete="off"
                      className="font-mono"
                      placeholder="/v1/chat/completions"
                      aria-invalid={errors.path !== undefined}
                      {...form.register('path', {
                        validate: (value) => value.trim() !== '' || '请求路径不能为空',
                      })}
                    />
                    <FieldError errors={[errors.path]} />
                  </Field>

                  <Field>
                    <Label htmlFor="task-cassette">测试数据</Label>
                    <NativeSelect
                      id="task-cassette"
                      value={cassetteName}
                      onChange={(event) => form.setValue('cassetteName', event.target.value, { shouldDirty: true })}
                      aria-label="测试数据"
                    >
                      <NativeSelectOption value="">不使用（通用 Prompt）</NativeSelectOption>
                      {missingCassette ? (
                        <NativeSelectOption value={cassetteName}>{cassetteName}（不可用）</NativeSelectOption>
                      ) : null}
                      {cassettes.map((item) => (
                        <NativeSelectOption key={item.id} value={item.name}>
                          {item.name} · {item.entryCount} 条
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-2xs text-muted-foreground">
                      {editing ? '留空保持当前选择。' : '不选择时使用 Prompt 或自动生成请求。'}
                    </p>
                  </Field>

                  <Field>
                    <Label htmlFor="task-profile">Timing Profile</Label>
                    <NativeSelect
                      id="task-profile"
                      value={profileName}
                      onChange={(event) => changeProfile(event.target.value)}
                      aria-label="Timing Profile"
                    >
                      <NativeSelectOption value="">自定义</NativeSelectOption>
                      {missingProfile ? (
                        <NativeSelectOption value={profileName}>{profileName}（不可用）</NativeSelectOption>
                      ) : null}
                      {profiles.map((item) => (
                        <NativeSelectOption key={item.id} value={item.name}>
                          {item.name} · {formatMs(item.ttftMs)} / {formatNumber(item.tps)} TPS
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                    <p className="text-ui-2xs text-muted-foreground">选择后自动填充期望 TTFT 与 TPS。</p>
                  </Field>

                  <Field className="md:col-span-2">
                    <Label htmlFor="task-prompt">Prompt</Label>
                    <Textarea
                      id="task-prompt"
                      rows={2}
                      className="min-h-16 resize-none"
                      placeholder="mimicai benchmark"
                      {...form.register('prompt')}
                    />
                    <p className="text-ui-2xs text-muted-foreground">
                      不选测试数据时使用；留空则自动生成一条最小 Chat Completions 请求。
                    </p>
                  </Field>
                </div>
              </section>

              <section className="border-b border-border bg-(--cf-surface-recessed)/30 px-5 py-4">
                <h3 className="mb-3 text-ui-sm font-semibold text-foreground">时延与负载</h3>
                <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
                  <Field data-invalid={errors.expectedTtftMs !== undefined}>
                    <Label htmlFor="task-expected-ttft">期望 TTFT (ms)</Label>
                    <Input
                      id="task-expected-ttft"
                      type="number"
                      min={0}
                      step="1"
                      className="bg-background"
                      aria-invalid={errors.expectedTtftMs !== undefined}
                      {...form.register('expectedTtftMs', {
                        validate: (value) => validateInteger(value, '期望 TTFT', 0, 600_000),
                      })}
                    />
                    <FieldError errors={[errors.expectedTtftMs]} />
                  </Field>

                  <Field data-invalid={errors.expectedTps !== undefined}>
                    <Label htmlFor="task-expected-tps">期望 TPS</Label>
                    <Input
                      id="task-expected-tps"
                      type="number"
                      min={0.1}
                      step="0.1"
                      className="bg-background"
                      aria-invalid={errors.expectedTps !== undefined}
                      {...form.register('expectedTps', {
                        validate: (value) => {
                          const parsed = Number(value)
                          return Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
                            ? true
                            : '期望 TPS 必须是大于 0 且不超过 100000 的数字'
                        },
                      })}
                    />
                    <FieldError errors={[errors.expectedTps]} />
                  </Field>

                  <Field data-invalid={errors.concurrency !== undefined}>
                    <Label htmlFor="task-concurrency">并发</Label>
                    <Input
                      id="task-concurrency"
                      type="number"
                      min={1}
                      max={200}
                      step="1"
                      className="bg-background"
                      aria-invalid={errors.concurrency !== undefined}
                      {...form.register('concurrency', {
                        validate: (value) => validateInteger(value, '并发', 1, 200),
                      })}
                    />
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
                      className="bg-background"
                      aria-invalid={errors.totalRequests !== undefined}
                      {...form.register('totalRequests', {
                        validate: (value) => validateInteger(value, '总请求数', 1, 20_000),
                      })}
                    />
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
                      className="bg-background"
                      aria-invalid={errors.warmupRequests !== undefined}
                      {...form.register('warmupRequests', {
                        validate: (value) => validateInteger(value, '预热请求', 0, 2000),
                      })}
                    />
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
                      className="bg-background"
                      aria-invalid={errors.timeoutMs !== undefined}
                      {...form.register('timeoutMs', {
                        validate: (value) => validateInteger(value, '超时', 1000, 600_000),
                      })}
                    />
                    <FieldError errors={[errors.timeoutMs]} />
                  </Field>

                  <Field data-invalid={errors.nopPath !== undefined}>
                    <Label htmlFor="task-nop-path">nop 路径</Label>
                    <Input
                      id="task-nop-path"
                      autoComplete="off"
                      className="bg-background font-mono"
                      placeholder="/nop"
                      aria-invalid={errors.nopPath !== undefined}
                      {...form.register('nopPath', {
                        validate: (value) => value.trim() !== '' || 'nop 路径不能为空',
                      })}
                    />
                    <p className="text-ui-2xs text-muted-foreground">用于测量目标网关的空状态转发延迟。</p>
                    <FieldError errors={[errors.nopPath]} />
                  </Field>

                  <Field data-invalid={errors.baselineRequests !== undefined}>
                    <Label htmlFor="task-baseline">基线探测次数</Label>
                    <Input
                      id="task-baseline"
                      type="number"
                      min={0}
                      max={200}
                      step="1"
                      className="bg-background"
                      aria-invalid={errors.baselineRequests !== undefined}
                      {...form.register('baselineRequests', {
                        validate: (value) => validateInteger(value, '基线探测次数', 0, 200),
                      })}
                    />
                    <FieldError errors={[errors.baselineRequests]} />
                  </Field>
                </div>
              </section>

              <section className="px-5 py-4">
                <h3 className="mb-3 text-ui-sm font-semibold text-foreground">调度与状态</h3>
                <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
                  <Field>
                    <Label htmlFor="task-mode">调度方式</Label>
                    <NativeSelect
                      id="task-mode"
                      aria-label="调度方式"
                      value={mode}
                      onChange={(event) => {
                        form.setValue('mode', event.target.value as TaskMode, { shouldDirty: true })
                        form.clearErrors(['cron', 'runAt'])
                      }}
                    >
                      <NativeSelectOption value="manual">手动</NativeSelectOption>
                      <NativeSelectOption value="once">单次</NativeSelectOption>
                      <NativeSelectOption value="cron">Cron 定时</NativeSelectOption>
                    </NativeSelect>
                  </Field>

                  {mode === 'once' ? (
                    <Field data-invalid={errors.runAt !== undefined}>
                      <Label htmlFor="task-run-at">执行时间</Label>
                      <Input
                        id="task-run-at"
                        type="datetime-local"
                        aria-invalid={errors.runAt !== undefined}
                        {...form.register('runAt', {
                          validate: (value) => value !== '' || '单次任务必须填写执行时间',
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
                        className="font-mono"
                        placeholder="*/30 * * * *"
                        aria-invalid={errors.cron !== undefined}
                        {...form.register('cron', {
                          validate: (value) => value.trim() !== '' || '定时任务必须填写 cron 表达式',
                        })}
                      />
                      <p className="text-ui-2xs text-muted-foreground">例如：*/30 * * * *</p>
                      <FieldError errors={[errors.cron]} />
                    </Field>
                  ) : <div className="hidden md:block" />}

                  <Field>
                    <Label>流式响应</Label>
                    <div className="flex h-9 items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
                      <Switch
                        checked={streaming}
                        onCheckedChange={(checked) => form.setValue('streaming', checked === true, { shouldDirty: true })}
                        aria-label="流式响应"
                      />
                      <span className="min-w-0 truncate text-ui-sm text-muted-foreground">
                        {streaming ? 'SSE 流式' : 'JSON 非流式'}
                      </span>
                    </div>
                    <p className="text-ui-2xs text-muted-foreground">开启后按 SSE 解析首 token 时间。</p>
                  </Field>

                  <Field>
                    <Label>任务状态</Label>
                    <div className="flex h-9 items-center gap-3 rounded-(--radius-ui-md) border border-border px-3">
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
              </section>
            </div>
          </form>
        </DialogBody>
        <DialogFooter className="border-t border-border px-5">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <LoadingButton
            as={Button}
            type="submit"
            form={formId}
            loading={saving}
            loadingText="正在保存…"
          >
            {editing ? '保存修改' : '创建任务'}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
