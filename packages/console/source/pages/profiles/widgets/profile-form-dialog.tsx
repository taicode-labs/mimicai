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
  Textarea,
} from '@taicode/common-web/ui'

import type { TimingProfile, UpsertTimingProfileInput } from '@root/services/mimicai'

export interface ProfileFormValues {
  readonly name: string
  readonly description: string
  readonly latencyMs: string
  readonly generationSpeed: string
  readonly latencyJitter: string
  readonly generationSpeedJitter: string
}

const EMPTY_PROFILE: ProfileFormValues = {
  name: '',
  description: '',
  latencyMs: '800',
  generationSpeed: '40',
  latencyJitter: '0',
  generationSpeedJitter: '0',
}

interface ProfileFormDialogProps {
  readonly open: boolean
  readonly profile: TimingProfile | null
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (body: UpsertTimingProfileInput) => Promise<void>
}

function validateNumber(value: string, label: string): true | string {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0
    ? true
    : `${label}必须是大于等于 0 的数字`
}

function validateJitter(value: string): true | string {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
    ? true
    : '抖动必须在 0 到 1 之间'
}

export function ProfileFormDialog(props: ProfileFormDialogProps) {
  const { open, profile, saving, onOpenChange, onSubmit } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<ProfileFormValues>({
    defaultValues: EMPTY_PROFILE,
  })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset(profile === null
      ? EMPTY_PROFILE
      : {
          name: profile.name,
          description: profile.description ?? '',
          latencyMs: String(profile.latencyMs),
          generationSpeed: String(profile.generationSpeed),
          latencyJitter: String(profile.latencyJitter),
          generationSpeedJitter: String(profile.generationSpeedJitter),
        })
  }, [form, open, profile])

  const editing = profile !== null
  const errors = form.formState.errors

  const handleClose = () => onOpenChange(false)

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    const latencyMs = Number(values.latencyMs)
    const generationSpeed = Number(values.generationSpeed)
    const latencyJitter = Number(values.latencyJitter)
    const generationSpeedJitter = Number(values.generationSpeedJitter)

    if (![latencyMs, generationSpeed, latencyJitter, generationSpeedJitter].every(Number.isFinite)) {
      setSubmitError('模拟基准延迟、生成速度与抖动必须是有效数字')
      return
    }
    if (latencyJitter < 0 || latencyJitter > 1 || generationSpeedJitter < 0 || generationSpeedJitter > 1) {
      setSubmitError('模拟基准延迟抖动与生成速度抖动必须在 0 到 1 之间')
      return
    }

    await onSubmit({
      name: values.name.trim(),
      description: values.description.trim() || undefined,
      latencyMs,
      generationSpeed,
      latencyJitter,
      generationSpeedJitter,
    })
  })

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) handleClose() }}>
      <DialogContent className="sm:max-w-(--dialog-width-xl)">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑时延预设' : '新建时延预设'}</DialogTitle>
          <DialogDescription>抖动使用稳定的 seed，范围 0 到 1。</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          {submitError === null ? null : (
            <Alert variant="destructive">
              <AlertDescription>{submitError}</AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2" data-invalid={errors.name !== undefined}>
              <Label htmlFor="profile-name">名称</Label>
              <Input
                id="profile-name"
                autoComplete="off"
                placeholder="例如：fast 或 hk-gateway-baseline"
                disabled={editing}
                aria-invalid={errors.name !== undefined}
                {...form.register('name', {
                  validate: (value) => value.trim() !== '' || '名称不能为空',
                })}
              />
              <p className="text-ui-xs text-muted-foreground">
                {editing ? '名称创建后不可修改。' : '用于测试任务和请求头引用。'}
              </p>
              <FieldError errors={[errors.name]} />
            </Field>

            <Field data-invalid={errors.latencyMs !== undefined}>
              <Label htmlFor="profile-latency">模拟基准延迟 (ms)</Label>
              <Input
                id="profile-latency"
                type="number"
                min={0}
                step="1"
                aria-invalid={errors.latencyMs !== undefined}
                {...form.register('latencyMs', {
                  validate: (value) => validateNumber(value, '模拟基准延迟'),
                })}
              />
              <FieldError errors={[errors.latencyMs]} />
            </Field>

            <Field data-invalid={errors.generationSpeed !== undefined}>
              <Label htmlFor="profile-generation-speed">模拟基准生成速度（每秒协议计量数）</Label>
              <Input
                id="profile-generation-speed"
                type="number"
                min={0.1}
                step="0.1"
                aria-invalid={errors.generationSpeed !== undefined}
                {...form.register('generationSpeed', {
                  validate: (value) => {
                    const parsed = Number(value)
                    return value.trim() !== '' && Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
                      ? true
                      : '模拟基准生成速度必须是大于 0 且不超过 100000 的数字'
                  },
                })}
              />
              <p className="text-ui-xs text-muted-foreground">
                实际单位由任务或监控选择的协议声明。
              </p>
              <FieldError errors={[errors.generationSpeed]} />
            </Field>

            <Field data-invalid={errors.latencyJitter !== undefined}>
              <Label htmlFor="profile-latency-jitter">模拟基准延迟抖动</Label>
              <Input
                id="profile-latency-jitter"
                type="number"
                min={0}
                max={1}
                step="0.01"
                aria-invalid={errors.latencyJitter !== undefined}
                {...form.register('latencyJitter', { validate: validateJitter })}
              />
              <p className="text-ui-xs text-muted-foreground">0 ~ 1，按 seed 稳定抖动</p>
              <FieldError errors={[errors.latencyJitter]} />
            </Field>

            <Field data-invalid={errors.generationSpeedJitter !== undefined}>
              <Label htmlFor="profile-generation-speed-jitter">生成速度抖动</Label>
              <Input
                id="profile-generation-speed-jitter"
                type="number"
                min={0}
                max={1}
                step="0.01"
                aria-invalid={errors.generationSpeedJitter !== undefined}
                {...form.register('generationSpeedJitter', { validate: validateJitter })}
              />
              <p className="text-ui-xs text-muted-foreground">0 ~ 1，按 seed 稳定抖动</p>
              <FieldError errors={[errors.generationSpeedJitter]} />
            </Field>

            <Field className="sm:col-span-2" data-invalid={errors.description !== undefined}>
              <Label htmlFor="profile-description">描述</Label>
              <Textarea
                id="profile-description"
                rows={2}
                className="min-h-16 resize-none"
                placeholder="可选"
                {...form.register('description')}
              />
              <FieldError errors={[errors.description]} />
            </Field>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={handleClose}>取消</Button>
          <LoadingButton
            as={Button}
            type="button"
            loading={saving}
            loadingText="正在保存…"
            onClick={handleSubmit}
          >
            保存
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
