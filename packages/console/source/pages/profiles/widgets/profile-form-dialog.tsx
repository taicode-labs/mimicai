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
  readonly ttftMs: string
  readonly tps: string
  readonly ttftJitter: string
  readonly tpsJitter: string
}

const EMPTY_PROFILE: ProfileFormValues = {
  name: '',
  description: '',
  ttftMs: '800',
  tps: '40',
  ttftJitter: '0',
  tpsJitter: '0',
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
          ttftMs: String(profile.ttftMs),
          tps: String(profile.tps),
          ttftJitter: String(profile.ttftJitter),
          tpsJitter: String(profile.tpsJitter),
        })
  }, [form, open, profile])

  const editing = profile !== null
  const errors = form.formState.errors

  const handleClose = () => onOpenChange(false)

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    const ttftMs = Number(values.ttftMs)
    const tps = Number(values.tps)
    const ttftJitter = Number(values.ttftJitter)
    const tpsJitter = Number(values.tpsJitter)

    if (![ttftMs, tps, ttftJitter, tpsJitter].every(Number.isFinite)) {
      setSubmitError('TTFT、TPS 与抖动必须是有效数字')
      return
    }
    if (ttftJitter < 0 || ttftJitter > 1 || tpsJitter < 0 || tpsJitter > 1) {
      setSubmitError('TTFT 抖动与 TPS 抖动必须在 0 到 1 之间')
      return
    }

    await onSubmit({
      name: values.name.trim(),
      description: values.description.trim() || undefined,
      ttftMs,
      tps,
      ttftJitter,
      tpsJitter,
    })
  })

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) handleClose() }}>
      <DialogContent className="sm:max-w-(--dialog-width-xl)">
        <DialogHeader>
          <DialogTitle>{editing ? '编辑 Timing profile' : '新建 Timing profile'}</DialogTitle>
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
              <p className="text-ui-2xs text-muted-foreground">
                {editing ? '名称创建后不可修改。' : '用于测试任务和请求头引用。'}
              </p>
              <FieldError errors={[errors.name]} />
            </Field>

            <Field data-invalid={errors.ttftMs !== undefined}>
              <Label htmlFor="profile-ttft">TTFT (ms)</Label>
              <Input
                id="profile-ttft"
                type="number"
                min={0}
                step="1"
                aria-invalid={errors.ttftMs !== undefined}
                {...form.register('ttftMs', {
                  validate: (value) => validateNumber(value, 'TTFT'),
                })}
              />
              <FieldError errors={[errors.ttftMs]} />
            </Field>

            <Field data-invalid={errors.tps !== undefined}>
              <Label htmlFor="profile-tps">TPS</Label>
              <Input
                id="profile-tps"
                type="number"
                min={0}
                step="0.1"
                aria-invalid={errors.tps !== undefined}
                {...form.register('tps', {
                  validate: (value) => validateNumber(value, 'TPS'),
                })}
              />
              <FieldError errors={[errors.tps]} />
            </Field>

            <Field data-invalid={errors.ttftJitter !== undefined}>
              <Label htmlFor="profile-ttft-jitter">TTFT 抖动</Label>
              <Input
                id="profile-ttft-jitter"
                type="number"
                min={0}
                max={1}
                step="0.01"
                aria-invalid={errors.ttftJitter !== undefined}
                {...form.register('ttftJitter', { validate: validateJitter })}
              />
              <p className="text-ui-2xs text-muted-foreground">0 ~ 1，按 seed 稳定抖动</p>
              <FieldError errors={[errors.ttftJitter]} />
            </Field>

            <Field data-invalid={errors.tpsJitter !== undefined}>
              <Label htmlFor="profile-tps-jitter">TPS 抖动</Label>
              <Input
                id="profile-tps-jitter"
                type="number"
                min={0}
                max={1}
                step="0.01"
                aria-invalid={errors.tpsJitter !== undefined}
                {...form.register('tpsJitter', { validate: validateJitter })}
              />
              <p className="text-ui-2xs text-muted-foreground">0 ~ 1，按 seed 稳定抖动</p>
              <FieldError errors={[errors.tpsJitter]} />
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
