import type { FieldErrors, UseFormRegister, UseFormReturn, UseFormSetValue } from 'react-hook-form'
import {
  FileJsonIcon,
  RadioIcon,
} from 'lucide-react'

import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'
import {
  Field,
  FieldError,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Label,
  NativeSelect,
  NativeSelectOption,
  Textarea,
  ToggleGroup,
  ToggleGroupItem,
} from '@taicode/common-web/ui'

import { formatSpeed } from '@root/format'
import { measurementLabels } from '@root/measurement'
import { RequestContentPreview } from '@root/base/request-content-types'
import { TimingPresetSummary } from '@root/base/timing-preset-summary'

import type {
  DatasetProtocol,
  DatasetRevisionSummary,
  TimingPreset,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

export interface ExperimentRequestFormValues {
  readonly prompt: string
  readonly datasetRevisionId: string
  readonly timingPresetId: string
  readonly expectedLatencyMilliseconds: string
  readonly expectedLatencyJitter: string
  readonly expectedGenerationSpeed: string
  readonly expectedGenerationSpeedJitter: string
  readonly streaming: boolean
}

interface ExperimentRequestSectionProps<TValues extends ExperimentRequestFormValues> {
  readonly form: UseFormReturn<TValues>
  readonly idPrefix: string
  readonly protocol: DatasetProtocol | undefined
  readonly gatewayModel: string | null
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly timingPresets: readonly TimingPreset[]
  readonly promptPlaceholder: string
}

export function ExperimentRequestSection<TValues extends ExperimentRequestFormValues>(
  props: ExperimentRequestSectionProps<TValues>,
) {
  const values = props.form.watch()
  const errors = props.form.formState.errors as FieldErrors<ExperimentRequestFormValues>
  const register = props.form.register as unknown as UseFormRegister<ExperimentRequestFormValues>
  const setValue = props.form.setValue as unknown as UseFormSetValue<ExperimentRequestFormValues>
  const labels = measurementLabels(props.protocol, values.streaming)
  const compatibleDatasetRevisions = props.protocol === undefined
    ? []
    : props.datasetRevisions.filter((item) => item.protocol === props.protocol?.id)
  const selectedDatasetRevision = compatibleDatasetRevisions.find(
    (item) => item.id === values.datasetRevisionId,
  )
  const missingDatasetRevision = values.datasetRevisionId !== ''
    && selectedDatasetRevision === undefined
  const selectedTimingPreset = props.timingPresets.find(
    (item) => item.id === values.timingPresetId,
  )
  const missingTimingPreset = values.timingPresetId !== ''
    && selectedTimingPreset === undefined
  const customTiming = values.timingPresetId === ''

  function changeStreaming(next: string): void {
    if (next === '') return
    setValue('streaming', next === 'streaming', {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  function changeDatasetRevision(value: string): void {
    setValue('datasetRevisionId', value, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  function changeTimingPreset(value: string): void {
    setValue('timingPresetId', value, {
      shouldDirty: true,
      shouldValidate: true,
    })
    const selected = props.timingPresets.find((item) => item.id === value)
    if (selected === undefined) return
    setValue('expectedLatencyMilliseconds', String(selected.latencyMilliseconds), {
      shouldDirty: true,
      shouldValidate: true,
    })
    setValue('expectedLatencyJitter', String(selected.latencyJitter), {
      shouldDirty: true,
      shouldValidate: true,
    })
    setValue('expectedGenerationSpeed', String(selected.generationSpeed), {
      shouldDirty: true,
      shouldValidate: true,
    })
    setValue('expectedGenerationSpeedJitter', String(selected.generationSpeedJitter), {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  return (
    <div className="space-y-5">
      <Field>
        <Label>{translate("响应方式")}</Label>
        <ToggleGroup
          type="single"
          value={values.streaming ? 'streaming' : 'json'}
          variant="outline"
          className="w-full"
          onValueChange={changeStreaming}
        >
          <ToggleGroupItem value="streaming" className="flex-1">
            <RadioIcon />
            {' '}{translate("SSE 流式")}{' '}</ToggleGroupItem>
          <ToggleGroupItem value="json" className="flex-1">
            <FileJsonIcon />
            {' '}{translate("JSON 非流式")}{' '}</ToggleGroupItem>
        </ToggleGroup>
        <p className="text-ui-xs text-muted-foreground">
          {values.streaming
            ? translate("按首个内容单元计算响应延迟，并观察生成速度。")
            : translate("按完整响应计算延迟；不计算生成速度。")}
        </p>
      </Field>

      <Field>
        <Label htmlFor={`${props.idPrefix}-dataset-revision`}>{translate("测试数据")}</Label>
        <NativeSelect
          id={`${props.idPrefix}-dataset-revision`}
          value={values.datasetRevisionId}
          aria-label={translate("测试数据")}
          onChange={(event) => changeDatasetRevision(event.target.value)}
        >
          <NativeSelectOption value="">{translate("通用 Prompt（协议合成）")}</NativeSelectOption>
          {missingDatasetRevision ? (
            <NativeSelectOption value={values.datasetRevisionId}>
              {values.datasetRevisionId}{translate("（不可用）")}{' '}</NativeSelectOption>
          ) : null}
          {compatibleDatasetRevisions.map((item) => (
            <NativeSelectOption key={item.id} value={item.id}>
              {item.datasetName} · v{item.version} {' '}{translate("· 请求")}{' '}{formatBytes(item.requestBytes)} {' '}{translate("/ 响应")}{' '}{formatBytes(item.responseBytes)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-ui-xs text-muted-foreground">
          {' '}{translate("选择录制数据可覆盖不同请求与响应大小；留空时按协议构造合法请求。")}{' '}</p>
      </Field>

      {missingDatasetRevision ? (
        <div className="rounded-(--radius-ui-md) border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-ui-xs text-destructive">
          {' '}{translate("当前测试数据「")}{values.datasetRevisionId}{translate("」不可用，请重新选择。")}{' '}</div>
      ) : (
        <RequestContentPreview
          context={{
            datasetRevision: selectedDatasetRevision ?? null,
            protocol: props.protocol ?? null,
            model: props.gatewayModel,
            prompt: values.prompt,
            streaming: values.streaming,
          }}
        />
      )}

      {values.datasetRevisionId === '' ? (
        <Field data-invalid={errors.prompt !== undefined}>
          <Label htmlFor={`${props.idPrefix}-prompt`}>Prompt</Label>
          <Textarea
            id={`${props.idPrefix}-prompt`}
            rows={2}
            maxLength={20_000}
            className="min-h-16 resize-none"
            placeholder={props.promptPlaceholder}
            aria-invalid={errors.prompt !== undefined}
            {...register('prompt')}
          />
          <p className="text-ui-xs text-muted-foreground">
            {' '}{translate("留空时使用协议默认内容。")}{' '}</p>
          <FieldError errors={[errors.prompt]} />
        </Field>
      ) : null}

      <Field>
        <Label htmlFor={`${props.idPrefix}-timing-preset`}>{translate("时延预设")}</Label>
        <NativeSelect
          id={`${props.idPrefix}-timing-preset`}
          value={values.timingPresetId}
          aria-label={translate("时延预设")}
          onChange={(event) => changeTimingPreset(event.target.value)}
        >
          <NativeSelectOption value="">{translate("自定义")}</NativeSelectOption>
          {missingTimingPreset ? (
            <NativeSelectOption value={values.timingPresetId}>
              {values.timingPresetId}{translate("（不可用）")}{' '}</NativeSelectOption>
          ) : null}
          {props.timingPresets.map((item) => (
            <NativeSelectOption key={item.id} value={item.id}>
              {item.name} · {formatMs(item.latencyMilliseconds)} / {formatSpeed(item.generationSpeed, labels.speedUnit)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-ui-xs text-muted-foreground">
          {' '}{translate("预设会固定延迟与生成速度；选择自定义后可分别调整。")}{' '}</p>
      </Field>

      {missingTimingPreset ? (
        <p className="text-ui-xs text-destructive">
          {' '}{translate("当前时延预设不可用，请重新选择或切换为自定义。")}{' '}</p>
      ) : null}

      {selectedTimingPreset === undefined ? (
        customTiming ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={errors.expectedLatencyMilliseconds !== undefined}>
              <Label htmlFor={`${props.idPrefix}-expected-latency`}>{translate("模拟基准延迟")}</Label>
              <InputGroup>
                <InputGroupInput
                  id={`${props.idPrefix}-expected-latency`}
                  type="number"
                  min={0}
                  max={600000}
                  step="1"
                  className="tabular-nums"
                  aria-invalid={errors.expectedLatencyMilliseconds !== undefined}
                  {...register('expectedLatencyMilliseconds', {
                    validate: (value) => {
                      const parsed = Number(value)
                      return Number.isInteger(parsed) && parsed >= 0 && parsed <= 600_000
                        ? true
                        : translate("模拟基准延迟必须是 0 到 600000 之间的整数")
                    },
                  })}
                />
                <InputGroupAddon align="inline-end">ms</InputGroupAddon>
              </InputGroup>
              <FieldError errors={[errors.expectedLatencyMilliseconds]} />
            </Field>

            <Field data-invalid={errors.expectedLatencyJitter !== undefined}>
              <Label htmlFor={`${props.idPrefix}-expected-latency-jitter`}>{translate("延迟抖动")}</Label>
              <Input
                id={`${props.idPrefix}-expected-latency-jitter`}
                type="number"
                min={0}
                max={1}
                step="0.01"
                className="tabular-nums"
                aria-invalid={errors.expectedLatencyJitter !== undefined}
                {...register('expectedLatencyJitter', {
                  validate: (value) => {
                    const parsed = Number(value)
                    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
                      ? true
                      : translate("延迟抖动必须是 0 到 1 之间的数字")
                  },
                })}
              />
              <p className="text-ui-xs text-muted-foreground">{translate("0 到 1 的稳定波动比例。")}</p>
              <FieldError errors={[errors.expectedLatencyJitter]} />
            </Field>

            <Field data-invalid={errors.expectedGenerationSpeed !== undefined}>
              <Label htmlFor={`${props.idPrefix}-expected-generation-speed`}>{translate("模拟基准生成速度")}</Label>
              <InputGroup>
                <InputGroupInput
                  id={`${props.idPrefix}-expected-generation-speed`}
                  type="number"
                  min={0.1}
                  max={100000}
                  step="0.1"
                  className="tabular-nums"
                  aria-invalid={errors.expectedGenerationSpeed !== undefined}
                  {...register('expectedGenerationSpeed', {
                    validate: (value) => {
                      const parsed = Number(value)
                      return Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000
                        ? true
                        : translate("模拟基准生成速度必须是大于 0 且不超过 100000 的数字")
                    },
                  })}
                />
                <InputGroupAddon align="inline-end">{labels.speedUnit}</InputGroupAddon>
              </InputGroup>
              <FieldError errors={[errors.expectedGenerationSpeed]} />
            </Field>

            <Field data-invalid={errors.expectedGenerationSpeedJitter !== undefined}>
              <Label htmlFor={`${props.idPrefix}-expected-generation-speed-jitter`}>{translate("速度抖动")}</Label>
              <Input
                id={`${props.idPrefix}-expected-generation-speed-jitter`}
                type="number"
                min={0}
                max={1}
                step="0.01"
                className="tabular-nums"
                aria-invalid={errors.expectedGenerationSpeedJitter !== undefined}
                {...register('expectedGenerationSpeedJitter', {
                  validate: (value) => {
                    const parsed = Number(value)
                    return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
                      ? true
                      : translate("速度抖动必须是 0 到 1 之间的数字")
                  },
                })}
              />
              <p className="text-ui-xs text-muted-foreground">{translate("0 到 1 的稳定波动比例。")}</p>
              <FieldError errors={[errors.expectedGenerationSpeedJitter]} />
            </Field>
          </div>
        ) : null
      ) : (
        <TimingPresetSummary
          preset={selectedTimingPreset}
          speedUnit={labels.speedUnit}
        />
      )}
    </div>
  )
}
