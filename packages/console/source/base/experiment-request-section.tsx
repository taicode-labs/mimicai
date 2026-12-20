import type { FieldErrors, UseFormRegister, UseFormReturn, UseFormSetValue } from 'react-hook-form'
import { DatabaseIcon, SparklesIcon } from 'lucide-react'

import {
  formatBytes,
  formatMs,
} from '@taicode/common-base/format'
import {
  DescriptionList,
  type DescriptionListItem,
} from '@taicode/common-web/components'
import {
  Badge,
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
  ResponseSampleSummary,
  TimingPreset,
} from '@root/services/mimicai'
import { translate } from '@root/locale'

export type ExperimentResponseSource = 'generated' | 'sample'

export interface ExperimentRequestFormValues {
  readonly prompt: string
  readonly requestDatasetRevisionId: string
  readonly responseSource: ExperimentResponseSource
  readonly responseSampleId: string
  readonly timingPresetId: string
  readonly expectedLatencyMilliseconds: string
  readonly expectedLatencyJitter: string
  readonly expectedGenerationSpeed: string
  readonly expectedGenerationSpeedJitter: string
}

interface ExperimentRequestSectionProps<TValues extends ExperimentRequestFormValues> {
  readonly form: UseFormReturn<TValues>
  readonly idPrefix: string
  readonly protocol: DatasetProtocol | undefined
  readonly gatewayModel: string | null
  readonly datasetRevisions: readonly DatasetRevisionSummary[]
  readonly responseSamples: readonly ResponseSampleSummary[]
  readonly timingPresets: readonly TimingPreset[]
  readonly protocols: readonly DatasetProtocol[]
  readonly promptPlaceholder: string
}

export function ExperimentRequestSection<TValues extends ExperimentRequestFormValues>(
  props: ExperimentRequestSectionProps<TValues>,
) {
  const values = props.form.watch()
  const errors = props.form.formState.errors as FieldErrors<ExperimentRequestFormValues>
  const register = props.form.register as unknown as UseFormRegister<ExperimentRequestFormValues>
  const setValue = props.form.setValue as unknown as UseFormSetValue<ExperimentRequestFormValues>
  const labels = measurementLabels(props.protocol, true)
  const protocolById = new Map(props.protocols.map((protocol) => [protocol.id, protocol]))
  const compatibleDatasetRevisions = props.protocol === undefined
    ? []
    : props.datasetRevisions.filter((item) => item.protocol === props.protocol?.id)
  const selectedDatasetRevision = compatibleDatasetRevisions.find(
    (item) => item.id === values.requestDatasetRevisionId,
  )
  const missingDatasetRevision = values.requestDatasetRevisionId !== ''
    && selectedDatasetRevision === undefined
  const selectedResponseSample = props.responseSamples.find(
    (item) => item.id === values.responseSampleId,
  )
  const missingResponseSample = values.responseSampleId !== ''
    && selectedResponseSample === undefined
  const selectedTimingPreset = props.timingPresets.find(
    (item) => item.id === values.timingPresetId,
  )
  const missingTimingPreset = values.timingPresetId !== ''
    && selectedTimingPreset === undefined
  const customTiming = values.timingPresetId === ''

  function changeDatasetRevision(value: string): void {
    setValue('requestDatasetRevisionId', value, {
      shouldDirty: true,
      shouldValidate: true,
    })
  }

  function changeResponseSource(value: string): void {
    if (value !== 'generated' && value !== 'sample') return
    setValue('responseSource', value, {
      shouldDirty: true,
      shouldValidate: true,
    })
    if (value === 'generated') {
      setValue('responseSampleId', '', {
        shouldDirty: true,
        shouldValidate: true,
      })
    }
  }

  function changeResponseSample(value: string): void {
    setValue('responseSampleId', value, {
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

  const responseSampleItems: readonly DescriptionListItem[] = selectedResponseSample === undefined
    ? []
    : [
        {
          key: 'sample',
          label: translate("响应样本"),
          value: `${selectedResponseSample.datasetName} / v${selectedResponseSample.datasetVersion} #${selectedResponseSample.sequence}`,
          mono: true,
        },
        {
          key: 'sample-protocol',
          label: translate("声明协议"),
          value: protocolById.get(selectedResponseSample.protocol)?.title ?? selectedResponseSample.protocol,
          mono: true,
        },
        {
          key: 'content-type',
          label: translate("响应方式"),
          value: selectedResponseSample.streaming ? translate("SSE 流式") : translate("JSON 非流式"),
        },
        {
          key: 'size',
          label: translate("响应体大小"),
          value: formatBytes(selectedResponseSample.responseBytes),
          mono: true,
        },
        {
          key: 'status',
          label: translate("状态码 / 输出计量"),
          value: `${selectedResponseSample.responseStatus} / ${selectedResponseSample.outputUnits ?? '-'} ${protocolById.get(selectedResponseSample.protocol)?.measurement.usageLabel ?? ''}`.trim(),
          mono: true,
        },
        {
          key: 'relation',
          label: translate("与请求协议"),
          value: selectedResponseSample.protocol === props.protocol?.id
            ? translate("同协议")
            : translate("跨协议转换"),
        },
      ]

  return (
    <div className="space-y-5">
      <Field>
        <Label htmlFor={`${props.idPrefix}-dataset-revision`}>{translate("请求数据集")}</Label>
        <NativeSelect
          id={`${props.idPrefix}-dataset-revision`}
          value={values.requestDatasetRevisionId}
          aria-label={translate("请求数据集")}
          onChange={(event) => changeDatasetRevision(event.target.value)}
        >
          <NativeSelectOption value="">{translate("协议自动构造请求")}</NativeSelectOption>
          {missingDatasetRevision ? (
            <NativeSelectOption value={values.requestDatasetRevisionId}>
              {values.requestDatasetRevisionId}{translate("（不可用）")}{' '}</NativeSelectOption>
          ) : null}
          {compatibleDatasetRevisions.map((item) => (
            <NativeSelectOption key={item.id} value={item.id}>
              {item.datasetName} · v{item.version} {' '}{translate("· 请求")}{' '}{formatBytes(item.requestBytes)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="text-ui-xs text-muted-foreground">
          {' '}{translate("只控制发往目标网关的请求体；数据集协议必须与当前请求协议一致。")}{' '}</p>
      </Field>

      {missingDatasetRevision ? (
        <div className="rounded-(--radius-ui-md) border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-ui-xs text-destructive">
          {' '}{translate("当前请求数据集「")}{values.requestDatasetRevisionId}{translate("」不可用，请重新选择。")}{' '}</div>
      ) : (
        <RequestContentPreview
          context={{
            requestDatasetRevision: selectedDatasetRevision ?? null,
            protocol: props.protocol ?? null,
            model: props.gatewayModel,
            prompt: values.prompt,
            streaming: true,
          }}
        />
      )}

      {values.requestDatasetRevisionId === '' ? (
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
        <Label>{translate("响应来源")}</Label>
        <ToggleGroup
          type="single"
          value={values.responseSource}
          variant="outline"
          className="w-full"
          onValueChange={changeResponseSource}
        >
          <ToggleGroupItem value="generated" className="flex-1">
            <SparklesIcon />
            {' '}{translate("按实际协议自动生成")}{' '}
          </ToggleGroupItem>
          <ToggleGroupItem value="sample" className="flex-1">
            <DatabaseIcon />
            {' '}{translate("指定响应样本")}{' '}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-ui-xs leading-5 text-muted-foreground">
          {values.responseSource === 'generated'
            ? translate("MimicAI 根据目标网关实际转发到入站路由的协议生成合法响应。")
            : translate("样本协议可以与请求协议不同，用于验证网关协议转换；实际入站协议与样本协议不一致时会报错且不消耗计划。")}
        </p>
      </Field>

      {values.responseSource === 'sample' ? (
        <>
          <Field data-invalid={errors.responseSampleId !== undefined}>
            <Label htmlFor={`${props.idPrefix}-response-sample`}>{translate("响应样本")}</Label>
            <NativeSelect
              id={`${props.idPrefix}-response-sample`}
              value={values.responseSampleId}
              aria-label={translate("响应样本")}
              aria-invalid={errors.responseSampleId !== undefined}
              onChange={(event) => changeResponseSample(event.target.value)}
            >
              <NativeSelectOption value="">{translate("请选择响应样本")}</NativeSelectOption>
              {missingResponseSample ? (
                <NativeSelectOption value={values.responseSampleId}>
                  {values.responseSampleId}{translate("（不可用）")}{' '}</NativeSelectOption>
              ) : null}
              {props.responseSamples.map((sample) => {
                const protocolLabel = protocolById.get(sample.protocol)?.title ?? sample.protocol
                return (
                  <NativeSelectOption key={sample.id} value={sample.id}>
                    {protocolLabel} · {sample.datasetName} v{sample.datasetVersion} #{sample.sequence}
                    {' · '}
                    {sample.streaming ? 'SSE' : 'JSON'}
                    {' · '}
                    {formatBytes(sample.responseBytes)}
                  </NativeSelectOption>
                )
              })}
            </NativeSelect>
            <FieldError errors={[errors.responseSampleId]} />
          </Field>

          {missingResponseSample ? (
            <div className="rounded-(--radius-ui-md) border border-destructive/30 bg-destructive/5 px-3.5 py-3 text-ui-xs text-destructive">
              {' '}{translate("当前响应样本不可用，请重新选择。")}{' '}</div>
          ) : selectedResponseSample === undefined ? null : (
            <div className="space-y-2">
              {selectedResponseSample.protocol === props.protocol?.id ? null : (
                <Badge variant="warning">
                  {translate("跨协议转换测试")}
                </Badge>
              )}
              <DescriptionList
                variant="label-strips"
                columns={2}
                items={responseSampleItems}
              />
            </div>
          )}
        </>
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
