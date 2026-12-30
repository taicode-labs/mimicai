import type {
  DurationDistribution,
  ObservationAttributionUnit,
  RatioDistribution,
} from '@modules/measurement'
import { getBuiltinProtocol } from '@root/protocols'

import type { MonitorBucket, MonitorDetail, MonitorErrorCount } from './schema'

function markdownCell(value: unknown): string {
  if (value === null || value === undefined) return '-'
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
}

function markdownRow(label: string, value: unknown): string {
  return `| ${markdownCell(label)} | ${markdownCell(value)} |`
}

function metric(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value}${suffix}`
}

function decimalMetric(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value.toFixed(2)}${suffix}`
}

function percentMetric(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`
}

function durationDistributionText(distribution: DurationDistribution): string {
  return [
    decimalMetric(distribution.averageMilliseconds, ' ms'),
    decimalMetric(distribution.p50Milliseconds, ' ms'),
    decimalMetric(distribution.p95Milliseconds, ' ms'),
  ].join(' / ')
}

function ratioDistributionText(distribution: RatioDistribution): string {
  return [
    percentMetric(distribution.average),
    percentMetric(distribution.p50),
    percentMetric(distribution.p95),
  ].join(' / ')
}

function validityLabel(value: ObservationAttributionUnit['result']['validity']): string {
  if (value === 'valid') return '损耗可用'
  if (value === 'degraded') return '测量降级'
  return '测量异常'
}

function reasonsText(detail: MonitorDetail): string {
  const reasons = detail.summary.attribution.validityReasons
  if (reasons.length === 0) return '-'
  return reasons.map((reason) => `${reason.severity}:${reason.code}:${reason.message}`).join('; ')
}

function availabilityText(detail: MonitorDetail): string {
  const availability = detail.summary.availability
  if (availability.total === 0) return '-'
  return `${percentMetric(availability.successRate)}（${availability.success} 成功 / ${availability.failed} 失败 / ${availability.excluded} 已排除 / ${availability.total} 目标网关请求）`
}

function statusLabel(status: MonitorDetail['lastStatus']): string {
  if (status === 'Success') return '正常'
  if (status === 'Failed') return '网关失败'
  if (status === 'Error') return '采样异常'
  return '尚未采样'
}

function bucketRow(bucket: MonitorBucket): string {
  const availability = bucket.availability
  const availabilityRate = availability.successRate === null
    ? '-'
    : percentMetric(availability.successRate)
  const latency = bucket.attribution.gatewayLatency.averageMilliseconds
  const duration = bucket.attribution.gatewayDuration.averageMilliseconds
  const generationLoss = bucket.attribution.generationSpeedLoss.average
  const throughputLoss = bucket.attribution.throughputSpeedLoss.average
  return [
    '|',
    markdownCell(bucket.startTime),
    '|',
    markdownCell(bucket.endTime),
    '|',
    bucket.total,
    '|',
    bucket.success,
    '|',
    availabilityRate,
    '|',
    decimalMetric(latency, ' ms'),
    '|',
    decimalMetric(duration, ' ms'),
    '|',
    percentMetric(generationLoss),
    '|',
    percentMetric(throughputLoss),
    '|',
  ].join(' ')
}

function errorRows(errors: readonly MonitorErrorCount[]): string[] {
  if (errors.length === 0) return ['| 无 | 0 |']
  return errors.map((error) => `| ${markdownCell(error.code)} | ${error.count} |`)
}

export function createMonitorMarkdown(detail: MonitorDetail): string {
  const specification = detail.testSpecification
  const endpoint = specification.gatewayEndpoint
  const measurementConfiguration = specification.measurementConfiguration
  const protocol = getBuiltinProtocol(endpoint.protocol)
  const measurement = protocol?.measurement ?? {
    usageUnit: 'unit',
    usageLabel: '计量',
    latencyLabel: '响应延迟',
    streamingLatencyLabel: '首内容延迟',
  }
  const summary = detail.summary
  const attribution = summary.attribution
  const gatewayName = endpoint.gatewayName
  const planSpeedSuffix = ` ${measurement.usageUnit}/s`
  const lines = [
    `# MimicAI 实时监控报告：${detail.name}`,
    '',
    `> 监控编号 \`${detail.id}\` · 状态 ${detail.enabled ? '已启用' : '已停用'} · 最近采样 ${detail.lastSampleTime ?? '-'} · 统计窗口最近 ${detail.analysisWindowDays} 天`,
    '',
    '## 监控概览',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('监控名称', detail.name),
    markdownRow('监控说明', detail.description ?? '-'),
    markdownRow('被测网关', `${gatewayName} (${endpoint.gatewayId})`),
    markdownRow('请求协议', endpoint.protocol),
    markdownRow('请求路径', specification.resolvedPath),
    markdownRow('统计窗口', `最近 ${detail.analysisWindowDays} 天`),
    markdownRow('采样间隔', `${detail.intervalMilliseconds} ms`),
    markdownRow('最近状态', statusLabel(detail.lastStatus)),
    markdownRow('最近采样', detail.lastSampleTime ?? '-'),
    markdownRow('下次采样', detail.enabled ? detail.nextSampleTime ?? '-' : '已停用'),
    markdownRow('最近错误', detail.lastErrorCode ?? '-'),
    markdownRow('分析计算时间', detail.analysisComputedTime),
    '',
    '## 采样配置',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('请求数据集', specification.requestDatasetRevision?.datasetName ?? '协议自动构造请求'),
    markdownRow(
      '响应来源',
      specification.responseSource === 'generated'
        ? '按实际上游协议自动生成'
        : `指定响应样本 · ${specification.responseSample?.protocol ?? '-'} · ${specification.responseSample?.datasetName ?? '-'} #${specification.responseSample?.sequence ?? '-'}`,
    ),
    markdownRow('时延预设', measurementConfiguration.timingPresetName ?? '自定义'),
    markdownRow(
      '模拟基准',
      `延迟 ${decimalMetric(measurementConfiguration.expectedLatencyMilliseconds, ' ms')} ± ${percentMetric(measurementConfiguration.expectedLatencyJitter)} / 生成速度 ${decimalMetric(measurementConfiguration.expectedGenerationSpeed, planSpeedSuffix)} ± ${percentMetric(measurementConfiguration.expectedGenerationSpeedJitter)}`,
    ),
    markdownRow('计量单位', `${measurement.usageLabel} (${measurement.usageUnit})`),
    markdownRow('超时时间', `${specification.executionConfiguration.timeoutMilliseconds} ms`),
    markdownRow('启动预检组', measurementConfiguration.startupComparisonGroupCount),
    markdownRow('保留窗口', `${detail.retentionDays} 天`),
    '',
    '## 核心指标',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('正式样本', summary.total),
    markdownRow('成功 / 失败', `${summary.success} / ${summary.failed}`),
    markdownRow('成功率', percentMetric(summary.successRate)),
    markdownRow('目标网关可用性', availabilityText(detail)),
    markdownRow('经目标网关空任务探测', `${summary.gatewayProbeSuccess} / ${summary.gatewayProbeCount}`),
    markdownRow('MimicAI 自测探测', `${summary.mimicaiProbeSuccess} / ${summary.mimicaiProbeCount}`),
    markdownRow(measurement.streamingLatencyLabel, `平均 ${metric(summary.latencyAverageMilliseconds, ' ms')} / P50 ${metric(summary.latencyP50Milliseconds, ' ms')} / P95 ${metric(summary.latencyP95Milliseconds, ' ms')}`),
    markdownRow('端到端耗时', `平均 ${metric(summary.totalDurationAverageMilliseconds, ' ms')} / P50 ${metric(summary.totalDurationP50Milliseconds, ' ms')} / P95 ${metric(summary.totalDurationP95Milliseconds, ' ms')}`),
    markdownRow('生成速度', `平均 ${metric(summary.generationSpeedAverage)} / P50 ${metric(summary.generationSpeedP50)} ${measurement.usageLabel}/s`),
    markdownRow('吞吐速度', `平均 ${metric(summary.throughputSpeedAverage)} / P50 ${metric(summary.throughputSpeedP50)} ${measurement.usageLabel}/s`),
    markdownRow(`输入 / 输出 / 总 ${measurement.usageLabel}`, `${summary.inputUnits} / ${summary.outputUnits} / ${summary.totalUnits}`),
    markdownRow('请求 / 响应体量', `${summary.requestSize.toFixed(2)} KB / ${summary.responseSize.toFixed(2)} KB`),
    '',
    '## 网关损耗测算',
    '',
    '| 项目 | 均值 / P50 / P95 |',
    '| --- | --- |',
    markdownRow('测量状态', validityLabel(attribution.validity)),
    markdownRow('测量异常或降级原因', reasonsText(detail)),
    markdownRow('MimicAI 自测基准', durationDistributionText(attribution.mimicaiServiceLatency)),
    markdownRow(`${gatewayName}空任务损失`, durationDistributionText(attribution.gatewayEmptyLatency)),
    markdownRow(`${gatewayName}实际任务损失`, durationDistributionText(attribution.gatewayPayloadLatency)),
    markdownRow(`${gatewayName}延迟损失`, durationDistributionText(attribution.gatewayLatency)),
    markdownRow(`${gatewayName}耗时损失`, durationDistributionText(attribution.gatewayDuration)),
    markdownRow('生成速度损失', ratioDistributionText(attribution.generationSpeedLoss)),
    markdownRow('吞吐速度损失', ratioDistributionText(attribution.throughputSpeedLoss)),
    markdownRow(
      '实际计划均值',
      `延迟 ${decimalMetric(attribution.plan.latencyAverageMilliseconds, ' ms')}，生成速度 ${decimalMetric(attribution.plan.generationSpeedAverage, planSpeedSuffix)}，吞吐速度 ${decimalMetric(attribution.plan.throughputSpeedAverage, planSpeedSuffix)}`,
    ),
    markdownRow('方法版本', attribution.methodologyVersion ?? '-'),
    markdownRow('完整批前对照', `${attribution.comparisons.complete} / ${attribution.comparisons.total}`),
    '',
    '## 时间趋势',
    '',
    '| 时间桶开始 | 时间桶结束 | 正式样本 | 成功 | 可用性 | 延迟损失均值 | 耗时损失均值 | 生成速度损失均值 | 吞吐速度损失均值 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...detail.buckets.map(bucketRow),
    '',
    '## 错误分布',
    '',
    '| 错误码 | 次数 |',
    '| --- | --- |',
    ...errorRows(detail.errors),
    '',
    '## 计算口径',
    '',
    '- 目标网关可用性只统计模拟环境健康且请求已发出的目标网关请求；模拟器不可用、测量无效、未发出、中断和无法判定的样本保留为已排除，不进入成功率分母。',
    '- 延迟损失 = 首内容延迟 - 模拟计划延迟 - MimicAI 自测基准；耗时损失 = 完整请求耗时 - 模拟计划完整耗时 - MimicAI 自测基准。',
    '- 生成速度只按首内容之后的生成阶段计算；吞吐速度按完整请求耗时计算输入与输出总量。负损失表示快于同批模拟基准，正损失表示更慢。',
    '- 每批正式采样前先执行经目标网关空任务探测与 MimicAI 自测探测，具体口径与页面一致。',
    '',
  ]
  return lines.join('\n')
}
