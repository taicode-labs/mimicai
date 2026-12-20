import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'

import { FormDialog } from '@taicode/common-web/components/form-dialog'
import {
  Alert,
  AlertDescription,
  Field,
  FieldError,
  Input,
  Label,
  Textarea,
} from '@taicode/common-web/ui'

import type { TimingPreset, UpsertTimingPresetInput } from '@root/services/mimicai'
import { translate } from '@root/locale'

export interface TimingPresetFormValues {
  readonly name: string
  readonly description: string
  readonly latencyMilliseconds: string
  readonly generationSpeed: string
  readonly latencyJitter: string
  readonly generationSpeedJitter: string
}

const EMPTY_TIMING_PRESET: TimingPresetFormValues = {
  name: '',
  description: '',
  latencyMilliseconds: '10000',
  generationSpeed: '150',
  latencyJitter: '0',
  generationSpeedJitter: '0',
}

interface TimingPresetFormDialogProps {
  readonly open: boolean
  readonly timingPreset: TimingPreset | null
  readonly saving: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onSubmit: (body: UpsertTimingPresetInput) => Promise<void>
}

function validateNumber(value: string, label: string): true | string {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0
    ? true
    : translate("{value0}必须是大于等于 0 的数字", { value0: (label) })
}

function validateJitter(value: string): true | string {
  const parsed = Number(value)
  return value.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
    ? true
    : translate("抖动必须在 0 到 1 之间")
}

export function TimingPresetFormDialog(props: TimingPresetFormDialogProps) {
  const { open, timingPreset, saving, onOpenChange, onSubmit } = props
  const [submitError, setSubmitError] = useState<string | null>(null)
  const form = useForm<TimingPresetFormValues>({
    defaultValues: EMPTY_TIMING_PRESET,
  })

  useEffect(() => {
    if (!open) return
    setSubmitError(null)
    form.reset(timingPreset === null
      ? EMPTY_TIMING_PRESET
      : {
          name: timingPreset.name,
          description: timingPreset.description ?? '',
          latencyMilliseconds: String(timingPreset.latencyMilliseconds),
          generationSpeed: String(timingPreset.generationSpeed),
          latencyJitter: String(timingPreset.latencyJitter),
          generationSpeedJitter: String(timingPreset.generationSpeedJitter),
        })
  }, [form, open, timingPreset])

  const editing = timingPreset !== null
  const errors = form.formState.errors

  const handleSubmit = form.handleSubmit(async (values) => {
    setSubmitError(null)
    const latencyMilliseconds = Number(values.latencyMilliseconds)
    const generationSpeed = Number(values.generationSpeed)
    const latencyJitter = Number(values.latencyJitter)
    const generationSpeedJitter = Number(values.generationSpeedJitter)

    if (![latencyMilliseconds, generationSpeed, latencyJitter, generationSpeedJitter].every(Number.isFinite)) {
      setSubmitError(translate("模拟基准延迟、生成速度与抖动必须是有效数字"))
      return
    }
    if (latencyJitter < 0 || latencyJitter > 1 || generationSpeedJitter < 0 || generationSpeedJitter > 1) {
      setSubmitError(translate("模拟基准延迟抖动与生成速度抖动必须在 0 到 1 之间"))
      return
    }

    await onSubmit({
      name: values.name.trim(),
      description: values.description.trim() || undefined,
      latencyMilliseconds,
      generationSpeed,
      latencyJitter,
      generationSpeedJitter,
    })
  })

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) onOpenChange(false) }}
      title={editing ? translate("编辑时延预设") : translate("新建时延预设")}
      description={translate("抖动使用稳定的 seed，范围 0 到 1。")}
      size="xl"
      bodyClassName="grid gap-4"
      loading={saving}
      submitText={editing ? translate("保存修改") : translate("创建预设")}
      onSubmit={handleSubmit}
    >
      {submitError === null ? null : (
        <Alert variant="destructive">
          <AlertDescription>{submitError}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field className="sm:col-span-2" data-invalid={errors.name !== undefined}>
          <Label htmlFor="timing-preset-name">{translate("名称")}</Label>
          <Input
            id="timing-preset-name"
            autoComplete="off"
            placeholder={translate("例如：fast 或 hk-gateway-baseline")}
            disabled={editing}
            aria-invalid={errors.name !== undefined}
            {...form.register('name', {
              validate: (value) => value.trim() !== '' || translate("名称不能为空"),
            })}
          />
          <p className="text-ui-xs text-muted-foreground">
            {editing ? translate("名称创建后不可修改。") : translate("用于测试任务和请求头引用。")}
          </p>
          <FieldError errors={[errors.name]} />
        </Field>

        <Field data-invalid={errors.latencyMilliseconds !== undefined}>
          <Label htmlFor="timing-preset-latency">{translate("模拟基准延迟 (ms)")}</Label>
          <Input
            id="timing-preset-latency"
            type="number"
            min={0}
            step="1"
            aria-invalid={errors.latencyMilliseconds !== undefined}
            {...form.register('latencyMilliseconds', {
              validate: (value) => validateNumber(value, translate("模拟基准延迟")),
            })}
          />
          <FieldError errors={[errors.latencyMilliseconds]} />
        </Field>

        <Field data-invalid={errors.generationSpeed !== undefined}>
          <Label htmlFor="timing-preset-generation-speed">{translate("模拟基准生成速度（每秒协议计量数）")}</Label>
          <Input
            id="timing-preset-generation-speed"
            type="number"
            min={0.1}
            step="0.1"
            aria-invalid={errors.generationSpeed !== undefined}
            {...form.register('generationSpeed', {
              validate: (value) => {
                const parsed = Number(value)
                return value.trim() !== '' && Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
                  ? true
                  : translate("模拟基准生成速度必须是大于 0 且不超过 100000 的数字")
              },
            })}
          />
          <p className="text-ui-xs text-muted-foreground">
            {' '}{translate("实际单位由任务或监控选择的协议声明。")}{' '}</p>
          <FieldError errors={[errors.generationSpeed]} />
        </Field>

        <Field data-invalid={errors.latencyJitter !== undefined}>
          <Label htmlFor="timing-preset-latency-jitter">{translate("模拟基准延迟抖动")}</Label>
          <Input
            id="timing-preset-latency-jitter"
            type="number"
            min={0}
            max={1}
            step="0.01"
            aria-invalid={errors.latencyJitter !== undefined}
            {...form.register('latencyJitter', { validate: validateJitter })}
          />
          <p className="text-ui-xs text-muted-foreground">{translate("0 ~ 1，按 seed 稳定抖动")}</p>
          <FieldError errors={[errors.latencyJitter]} />
        </Field>

        <Field data-invalid={errors.generationSpeedJitter !== undefined}>
          <Label htmlFor="timing-preset-generation-speed-jitter">{translate("生成速度抖动")}</Label>
          <Input
            id="timing-preset-generation-speed-jitter"
            type="number"
            min={0}
            max={1}
            step="0.01"
            aria-invalid={errors.generationSpeedJitter !== undefined}
            {...form.register('generationSpeedJitter', { validate: validateJitter })}
          />
          <p className="text-ui-xs text-muted-foreground">{translate("0 ~ 1，按 seed 稳定抖动")}</p>
          <FieldError errors={[errors.generationSpeedJitter]} />
        </Field>

        <Field className="sm:col-span-2" data-invalid={errors.description !== undefined}>
          <Label htmlFor="timing-preset-description">{translate("描述")}</Label>
          <Textarea
            id="timing-preset-description"
            rows={2}
            className="min-h-16 resize-none"
            placeholder={translate("可选")}
            {...form.register('description')}
          />
          <FieldError errors={[errors.description]} />
        </Field>
      </div>
    </FormDialog>
  )
}
