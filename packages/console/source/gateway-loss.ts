export interface GatewayTimingSample {
  readonly ok: boolean
  readonly totalMs: number
  readonly baselineLatencyMs: number | null
  readonly expectedLatencyMs: number | null
  readonly outputUnits: number | null
  readonly expectedGenerationSpeed: number | null
}

/**
 * 网关引入的速度折损。
 *
 * 实测速度高于模拟基准时视为没有折损，避免正常抖动被展示成负损耗。
 */
export function speedLossRatio(
  actual: number | null | undefined,
  expected: number | null | undefined,
): number | null {
  if (
    actual === null
    || actual === undefined
    || expected === null
    || expected === undefined
    || expected <= 0
  ) {
    return null
  }
  return Math.max(0, (expected - actual) / expected)
}

/**
 * 一次成功请求相对模拟上游基线的额外总耗时。
 *
 * 期望上游总耗时包含模拟首包耗时与完整生成耗时；再扣除同批次基础探测，
 * 余下部分即为网关在首包与流式转发阶段共同引入的时间增量。
 */
export function gatewayTotalLossMs(sample: GatewayTimingSample): number | null {
  if (
    !sample.ok
    || sample.expectedLatencyMs === null
    || sample.outputUnits === null
    || sample.expectedGenerationSpeed === null
    || sample.expectedGenerationSpeed <= 0
  ) {
    return null
  }

  const expectedGenerationMs = (
    sample.outputUnits / sample.expectedGenerationSpeed
  ) * 1_000
  const expectedUpstreamTotalMs = sample.expectedLatencyMs + expectedGenerationMs
  const baselineMs = sample.baselineLatencyMs ?? 0
  return Math.max(0, Math.round(sample.totalMs - expectedUpstreamTotalMs - baselineMs))
}
