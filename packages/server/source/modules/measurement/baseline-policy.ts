import type { MeasurementIssue } from './types'

export const RECOMMENDED_BASELINE_SAMPLES = 100

export function baselineSampleSizeIssue(configuredSamples: number): MeasurementIssue | null {
  if (configuredSamples <= 0 || configuredSamples >= RECOMMENDED_BASELINE_SAMPLES) {
    return null
  }
  return {
    code: 'BASELINE_SAMPLE_SIZE_LOW',
    severity: 'warning',
    message: `启动基线配置为 ${configuredSamples} 条，低于推荐值 ${RECOMMENDED_BASELINE_SAMPLES} 条，归因可信度已降低`,
  }
}

export function withBaselineSamplePolicy<
  TResult extends { readonly issues: readonly MeasurementIssue[] },
>(result: TResult, configuredSamples: number): TResult {
  const issue = baselineSampleSizeIssue(configuredSamples)
  if (issue === null) return result
  return {
    ...result,
    issues: [...result.issues, issue],
  }
}
