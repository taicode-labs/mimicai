import type { ExecutionTrigger } from '@modules/execution'
import type {
  DurationDistribution,
  DurationEstimate,
  ObservationAttributionUnit,
  RatioDistribution,
} from '@modules/measurement'
import type { ExecutionStatus } from '@modules/runner/schema'

import { measurementOf } from './measurement'
import type { TestExecutionBase } from './schema'
import type { TestExecutionSummaryMetrics } from './summary'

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

function percentMetric(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`
}

function decimalMetric(value: number | null, suffix = ''): string {
  return value === null ? '-' : `${value.toFixed(2)}${suffix}`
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

function durationEstimateText(estimate: DurationEstimate | null): string {
  if (estimate === null) return '-'
  const interval = estimate.lowerMilliseconds === null || estimate.upperMilliseconds === null
    ? 'CI 不可用'
    : `95% CI ${estimate.lowerMilliseconds.toFixed(2)} ~ ${estimate.upperMilliseconds.toFixed(2)} ms`
  return `${estimate.estimateMilliseconds.toFixed(2)} ms（${interval}；n=${estimate.sampleSize}）`
}

function validityLabel(value: ObservationAttributionUnit['result']['validity']): string {
  if (value === 'valid') return '损耗可用'
  if (value === 'degraded') return '测量降级'
  return '测量异常'
}

function instrumentHealthLabel(unit: ObservationAttributionUnit): string {
  if (unit.instrumentHealth.sampleCount === 0) return '未采样'
  if (unit.instrumentHealth.validity === 'valid') return '正常'
  if (unit.instrumentHealth.validity === 'degraded') return '降级'
  return '失效'
}

function optionalMilliseconds(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(1)} ms`
}

function optionalPercent(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(1)}%`
}

function optionalCpuPercent(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(1)}%`
}

function instrumentQueueText(unit: ObservationAttributionUnit): string {
  const { queueDepth, queueCapacity, queueOverflowCount, queueDroppedCount } = unit.instrumentHealth.metrics
  const depth = queueDepth === null
    ? '-'
    : queueCapacity === null
      ? String(queueDepth)
      : `${queueDepth}/${queueCapacity}`
  const dropped = Math.max(queueOverflowCount, queueDroppedCount)
  return dropped > 0 ? `${depth}（溢出 ${dropped}）` : depth
}

function instrumentHealthReasonsText(unit: ObservationAttributionUnit): string {
  const reasons = unit.instrumentHealth.issues
    .filter((reason) => reason.code.startsWith('INSTRUMENT_') || reason.code.startsWith('OBSERVATION_'))
    .map((reason) => `${reason.severity}:${reason.code}${reason.message === undefined ? '' : `:${reason.message}`}`)
  return reasons.length === 0 ? '-' : reasons.join('; ')
}

function unitContextText(unit: ObservationAttributionUnit): string {
  const context = unit.context
  if (context === null) return '缺少上下文'
  return `${context.stage} / ${context.protocol} / ${context.method} ${context.path} / ${context.concurrency === null ? '无并发' : `并发 ${context.concurrency}`}`
}

function unitReasonsText(unit: ObservationAttributionUnit): string {
  if (unit.result.validityReasons.length === 0) return '-'
  return unit.result.validityReasons
    .map((reason) => `${reason.severity}:${reason.code}`)
    .join('; ')
}

function summaryReasonsText(summary: TestExecutionSummaryMetrics['attribution']): string {
  if (summary.validityReasons.length === 0) return '-'
  return summary.validityReasons
    .map((reason) => `${reason.severity}:${reason.code}:${reason.message}`)
    .join('; ')
}

function turboStopReasonLabel(reason: string | null): string {
  if (reason === 'request_failure') return '出现失败请求'
  if (reason === 'throughput_drop') return '连续两级吞吐 P50 下降'
  if (reason === 'concurrency_limit') return '达到并发上限'
  return '-'
}

function executionStatusLabel(status: ExecutionStatus): string {
  switch (status) {
    case 'Pending':
      return '等待中'
    case 'Running':
      return '运行中'
    case 'Success':
      return '已完成'
    case 'Failed':
      return '失败'
    case 'Cancelled':
      return '已取消'
  }
}

function executionTriggerLabel(trigger: ExecutionTrigger): string {
  switch (trigger) {
    case 'manual':
      return '手动'
    case 'schedule':
      return '定时'
  }
}

export function createMarkdown(testExecution: TestExecutionBase, summary: TestExecutionSummaryMetrics): string {
  const environment = testExecution.environment
  const specification = testExecution.testSpecification
  const execution = specification.executionConfiguration
  const measurementConfiguration = specification.measurementConfiguration
  const gateway = `${environment.gatewayName} (${environment.gatewayBaseUrl})`
  const measurement = measurementOf(environment.requestProtocol)
  const latencyLabel = measurement.streamingLatencyLabel
  const attribution = summary.attribution
  const units = attribution.units
  const gatewayName = environment.gatewayName
  const planSpeedSuffix = ` ${measurement.usageUnit}/s`
  const lines = [
    `# MimicAI 测试报告：${testExecution.taskName}`,
    '',
    `> 报告编号 \`${testExecution.id}\` · 状态 ${executionStatusLabel(testExecution.status)} · 触发方式 ${executionTriggerLabel(testExecution.trigger)}`,
    '',
    '## 运行概览',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('开始时间', testExecution.startedTime ?? '-'),
    markdownRow('完成时间', testExecution.finishedTime ?? '-'),
    markdownRow('请求总数', testExecution.requestCount),
    markdownRow('空任务探测（含启动预检）', testExecution.probeRequestCount),
    markdownRow('正式请求', testExecution.formalRequestCount),
    markdownRow(
      '目标网关可用性',
      summary.availability.total === 0
        ? '-'
        : `${percentMetric(summary.availability.successRate)}（${summary.availability.success} 成功 / ${summary.availability.failed} 失败 / ${summary.availability.excluded} 已排除 / ${summary.availability.total} 目标网关请求）`,
    ),
    '',
    '## 任务配置',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('目标网关', gateway),
    markdownRow('请求协议', environment.requestProtocol),
    markdownRow('请求路径', specification.resolvedPath),
    markdownRow('请求数据集', specification.requestDatasetRevision?.datasetName ?? '协议自动构造请求'),
    markdownRow(
      '响应来源',
      specification.responseSource === 'generated'
        ? '按实际上游协议自动生成'
        : `指定响应样本 · ${specification.responseSample?.protocol ?? '-'} · ${specification.responseSample?.datasetName ?? '-'} #${specification.responseSample?.sequence ?? '-'}`,
    ),
    markdownRow('时延预设', measurementConfiguration.timingPresetName ?? '自定义'),
    markdownRow('计量单位', `${measurement.usageLabel} (${measurement.usageUnit})`),
    markdownRow('负载模式', execution.turbo ? 'Turbo 阶梯压测' : '固定并发'),
    markdownRow(execution.turbo ? '起始并发' : '并发', execution.concurrency),
    ...(execution.turbo ? [markdownRow('每级请求数', execution.requestsPerStage)] : []),
    markdownRow('启动预检组', measurementConfiguration.startupComparisonGroupCount),
    markdownRow('传输方式', 'SSE 流式'),
    '',
    '## 网关损耗测算',
    '',
    '测算只读取实际执行的不可变 SimulationPlan 与观测事实，不读取任务配置中的期望值。',
    '',
    '### 测算摘要',
    '',
    '| 项目 | 均值 / P50 / P95 |',
    '| --- | --- |',
    markdownRow('测量状态', validityLabel(attribution.validity)),
    markdownRow('测量异常或降级原因', summaryReasonsText(attribution)),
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
    '',
    '### 批前对照与探测',
    '',
    '| 项目 | 成功 / 总数 |',
    '| --- | --- |',
    markdownRow(
      '完整批前对照（正式请求）',
      `${attribution.comparisons.complete} / ${attribution.comparisons.total}`,
    ),
    markdownRow(
      '经目标网关批前探测（参与测算）',
      `${attribution.probes.gatewaySuccessful} / ${attribution.probes.gatewayTotal}`,
    ),
    markdownRow(
      'MimicAI 自测探测（参与测算）',
      `${attribution.probes.mimicaiSuccessful} / ${attribution.probes.mimicaiTotal}`,
    ),
    '',
    '- 批前探测按物理请求去重；同一批正式请求共享的一组双探测只计一次。',
    '- 启动预检不进入以上统计，也不进入损耗公式。',
    '',
  ]
  if (units.length === 0) {
    lines.push('当前没有可用于损耗测算的正式请求。', '')
  } else {
    lines.push(
      '### 测量单元',
      '',
      `| 测量单元 | 阶段与语义请求 | 测量状态 | MimicAI 自测基准 | ${gatewayName}空任务损失 | ${gatewayName}实际任务损失 | ${gatewayName}延迟损失 | ${gatewayName}耗时损失 | 完整批前对照（正式请求） | 生成速度损失 | 吞吐速度损失 | 原因 | 方法版本 |`,
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...units.map((unit) => [
        '|',
        markdownCell(unit.key),
        '|',
        markdownCell(unitContextText(unit)),
        '|',
        validityLabel(unit.result.validity),
        '|',
        markdownCell(durationEstimateText(unit.result.mimicaiServiceLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayEmptyLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayPayloadLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayLatency)),
        '|',
        markdownCell(durationEstimateText(unit.result.gatewayDuration)),
        '|',
        `${unit.result.counts.comparisonComplete}/${unit.result.counts.comparisonTotal}`,
        '|',
        percentMetric(unit.result.speedLoss.generation?.estimate ?? null),
        '|',
        percentMetric(unit.result.speedLoss.throughput?.estimate ?? null),
        '|',
        markdownCell(unitReasonsText(unit)),
        '|',
        markdownCell(unit.result.methodologyVersion),
        '|',
      ].join(' ')),
      '',
    )
  }
  lines.push(
    '### 测量仪器诊断',
    '',
    '| 测量单元 | 状态 | 样本数 | 事件循环 P95 | 定时漂移 | 观测队列 | 写入耗时 | CPU | 内存 | 原因 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...units.map((unit) => [
      '|',
      markdownCell(unit.key),
      '|',
      instrumentHealthLabel(unit),
      '|',
      unit.instrumentHealth.sampleCount,
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.eventLoopDelayMilliseconds),
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.timerDriftMilliseconds),
      '|',
      markdownCell(instrumentQueueText(unit)),
      '|',
      optionalMilliseconds(unit.instrumentHealth.metrics.writeLatencyMilliseconds),
      '|',
      optionalCpuPercent(unit.instrumentHealth.metrics.cpuPercent),
      '|',
      optionalPercent(unit.instrumentHealth.metrics.memoryUsedRatio),
      '|',
      markdownCell(instrumentHealthReasonsText(unit)),
      '|',
    ].join(' ')),
    '',
    `- 健康策略版本：${units[0]?.instrumentHealth.policyVersion ?? '-'}`,
    '- 事件循环、定时漂移、写入耗时、CPU 与内存仅用于解释测量环境，不直接决定延迟、耗时与速度损失是否可信。',
    '- 观测队列溢出、仪器缓冲溢出和观测写入失败会造成样本缺失，仍会使对应测量单元失效。',
    '',
  )
  lines.push(
    '## 指标明细',
    '',
    '### 请求执行',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('执行耗时', metric(summary.durationMilliseconds, ' ms')),
    markdownRow('请求吞吐', metric(summary.requestsPerSecond, ' req/s')),
    markdownRow(`输入 ${measurement.usageLabel}`, summary.inputUnits),
    markdownRow(`输出 ${measurement.usageLabel}`, summary.outputUnits),
    markdownRow(`总 ${measurement.usageLabel}`, summary.totalUnits),
    markdownRow('失败请求', `${summary.failed} / ${summary.total}`),
    markdownRow('失败率', percentMetric(summary.errorRate)),
    '',
    `### ${latencyLabel}`,
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('平均延迟', metric(summary.latencyAverageMilliseconds, ' ms')),
    markdownRow('P50', metric(summary.latencyP50Milliseconds, ' ms')),
    markdownRow('P90', metric(summary.latencyP90Milliseconds, ' ms')),
    markdownRow('P95', metric(summary.latencyP95Milliseconds, ' ms')),
    markdownRow('P99', metric(summary.latencyP99Milliseconds, ' ms')),
    markdownRow('最大值', metric(summary.latencyMaxMilliseconds, ' ms')),
    '',
    '### 端到端耗时',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('端到端总耗时 P50 / P95 / P99', `${metric(summary.totalDurationP50Milliseconds)} / ${metric(summary.totalDurationP95Milliseconds)} / ${metric(summary.totalDurationP99Milliseconds)} ms`),
    '',
    '### 生成速度与吞吐速度',
    '',
    '| 项目 | 值 |',
    '| --- | --- |',
    markdownRow('生成速度平均 / P50', `${metric(summary.generationSpeedAverage)} / ${metric(summary.generationSpeedP50)} ${measurement.usageLabel}/s`),
    markdownRow('吞吐速度平均 / P50', `${metric(summary.throughputSpeedAverage)} / ${metric(summary.throughputSpeedP50)} ${measurement.usageLabel}/s`),
  )
  if (summary.turbo !== null && summary.turbo.enabled) {
    lines.push(
      '## Turbo 阶梯压测',
      '',
      `- 最大稳定并发：${metric(summary.turbo.maxStableConcurrency)}`,
      `- 峰值吞吐速度 P50：${metric(summary.turbo.peakThroughputSpeed, ` ${measurement.usageLabel}/s`)}`,
      `- 停止原因：${turboStopReasonLabel(summary.turbo.stopReason)}`,
      '',
      '| 并发 | 成功 / 总数 | 吞吐速度 P50 | 请求吞吐 | 状态 |',
      '| --- | --- | --- | --- | --- |',
      ...summary.turbo.stages.map((stage) => {
        const status = !stage.complete
          ? '运行中'
          : stage.failed > 0
            ? '有失败'
            : '正常'
        return `| ${stage.concurrency} | ${stage.success} / ${stage.total} | ${metric(stage.throughputSpeedP50, ` ${measurement.usageLabel}/s`)} | ${metric(stage.requestsPerSecond, ' req/s')} | ${status} |`
      }),
      '',
    )
  }
  lines.push(
    '## 计算口径',
    '',
    '```text',
    'streaming plannedLatencyMilliseconds = plan.timing.latencyMilliseconds',
    'nonStreaming plannedLatencyMilliseconds = plan.timing.totalDurationMilliseconds',
    '每批正式请求发送前先并发发送经目标网关空任务探测和 MimicAI 自测探测，本批共享这组基线',
    'mimicaiServiceLatencyMilliseconds = directMimicaiProbeDurationMilliseconds',
    `${gatewayName}EmptyLatencyMilliseconds = gatewayProbeDurationMilliseconds - directMimicaiProbeDurationMilliseconds`,
    `${gatewayName}PayloadLatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - gatewayProbeDurationMilliseconds`,
    `${gatewayName}LatencyMilliseconds = ${gatewayName}EmptyLatencyMilliseconds + ${gatewayName}PayloadLatencyMilliseconds`,
    `${gatewayName}LatencyMilliseconds = observedLatencyMilliseconds - plannedLatencyMilliseconds - mimicaiServiceLatencyMilliseconds`,
    `${gatewayName}DurationMilliseconds = observedTotalDurationMilliseconds - plannedTotalDurationMilliseconds - mimicaiServiceLatencyMilliseconds`,
    '目标网关可用性 = Available / (Available + GatewayFailed)',
    'generationSpeedLoss = 1 - observedGenerationSpeed / plannedGenerationSpeed',
    'throughputSpeedLoss = 1 - observedThroughputSpeed / plannedThroughputSpeed',
    'generationDurationMilliseconds = totalDurationMilliseconds - latencyMilliseconds',
    'generationSpeed = outputUnits / (generationDurationMilliseconds / 1000)',
    'throughputSpeed = (inputUnits + outputUnits) / (totalDurationMilliseconds / 1000)',
    'plannedGenerationSpeed = plan.outputUnits / (plan.generationDurationMilliseconds / 1000)',
    'plannedThroughputSpeed = (plan.inputUnits + plan.outputUnits) / (plan.totalDurationMilliseconds / 1000)',
    '```',
    '',
    '- 测量单元按阶段、并发、连接方式、协议、方法、路径、流式方式与语义请求摘要 `requestDigest` 分组；批次标识不参与分组。',
    '- 每批正式请求发送前先并发执行经目标网关空任务探测与 MimicAI 自测探测，本批共享这组当下基线，避免探测请求与被测负载争抢网关并发。',
    '- MimicAI 自测基准包含执行器直连 MimicAI 的网络与处理成本；经网关空任务探测与 MimicAI 自测基准的差值表示网关空任务损失。',
    `- ${gatewayName}损失 = 空任务损失 + 实际任务损失；实际任务损失表示正式请求相对同一时刻经网关空任务探测多出的耗时，并已扣除模拟计划延迟。`,
    `- ${gatewayName}耗时损失表示完整请求相对模拟计划完整耗时多出的时间，并扣除同批 MimicAI 自测基准；生成速度只使用首内容之后的生成阶段，吞吐速度使用完整请求耗时。`,
    '- 所有损失保留正负号。正延迟表示增加耗时，负延迟表示实测快于对应参照；正速度损失表示变慢，负速度损失表示变快。',
    '- 损失与速度损失均给出 95% 置信区间。至少需要 3 条具备完整批前对照的正式请求；缺任一侧探测时不会回填全局均值，只会减少参与计算的完整样本数。',
    '- 启动预检用于确认启动阶段的链路与网络状态，不替代每批正式请求前的批前双探测基线。',
    '- 目标网关可用性只统计模拟环境健康且请求已发出的样本；模拟器不可用、测量无效、未发出、中断和无法判定的样本保留为已排除，不进入成功率分母。',
    '',
  )
  return lines.join('\n')
}
