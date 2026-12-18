const STUDENT_T_95 = [
  12.7062047364,
  4.3026527299,
  3.1824463053,
  2.7764451052,
  2.5705818356,
  2.4469118488,
  2.3646242510,
  2.3060041350,
  2.2621571627,
  2.2281388520,
  2.2009851601,
  2.1788128297,
  2.1603686565,
  2.1447866879,
  2.1314495456,
  2.1199052992,
  2.1098155778,
  2.1009220402,
  2.0930240544,
  2.0859634473,
  2.0796138447,
  2.0738730679,
  2.0686576104,
  2.0638985616,
  2.0595385528,
  2.0555294386,
  2.0518305165,
  2.0484071418,
  2.0452296421,
  2.0422724563,
] as const

export interface SampleSummary {
  readonly count: number
  readonly mean: number | null
  readonly sampleVariance: number | null
  readonly sampleStandardDeviation: number | null
}

export interface VarianceComponent {
  readonly sampleSize: number
  readonly sampleVariance: number
}

export interface MeanConfidenceInterval {
  readonly lower: number
  readonly upper: number
  readonly standardError: number
  readonly degreesOfFreedom: number
}

export function average(values: readonly number[]): number | null {
  assertFiniteValues(values)
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

export function percentile(values: readonly number[], fraction: number): number | null {
  assertFiniteValues(values)
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new RangeError('分位比例必须在 0 到 1 之间')
  }
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(fraction * sorted.length) - 1),
  )
  return sorted[index] ?? null
}

function assertFiniteValues(values: readonly number[]): void {
  if (values.some((value) => !Number.isFinite(value))) {
    throw new RangeError('统计样本必须全部为有限数字')
  }
}

export function summarizeSamples(values: readonly number[]): SampleSummary {
  assertFiniteValues(values)
  if (values.length === 0) {
    return {
      count: 0,
      mean: null,
      sampleVariance: null,
      sampleStandardDeviation: null,
    }
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  if (values.length === 1) {
    return {
      count: 1,
      mean,
      sampleVariance: null,
      sampleStandardDeviation: null,
    }
  }
  const squaredDifference = values.reduce(
    (sum, value) => sum + (value - mean) ** 2,
    0,
  )
  const sampleVariance = squaredDifference / (values.length - 1)
  return {
    count: values.length,
    mean,
    sampleVariance,
    sampleStandardDeviation: Math.sqrt(sampleVariance),
  }
}

function studentTCritical95(degreesOfFreedom: number): number {
  if (!Number.isFinite(degreesOfFreedom) || degreesOfFreedom <= 0) {
    throw new RangeError('自由度必须为正数')
  }
  if (degreesOfFreedom <= 30) {
    const lowerIndex = Math.max(0, Math.floor(degreesOfFreedom) - 1)
    const upperIndex = Math.min(STUDENT_T_95.length - 1, Math.ceil(degreesOfFreedom) - 1)
    const lower = STUDENT_T_95[lowerIndex] ?? STUDENT_T_95[0]
    const upper = STUDENT_T_95[upperIndex] ?? lower
    const fraction = degreesOfFreedom - Math.floor(degreesOfFreedom)
    return lower + (upper - lower) * fraction
  }
  // 双侧 95% t 分布在自由度 30 以上可用该渐近式保持微小误差。
  return 1.9599639845
    + 2.3722609219 / degreesOfFreedom
    + 2.8225037198 / (degreesOfFreedom ** 2)
}

/**
 * 对独立方差分量之和构造均值的 95% t 置信区间。
 * 延迟损耗测算传入“正式请求残差”和“批前探测”两个分量；速度损失只传前者。
 */
export function meanConfidenceInterval(estimate: number, components: readonly VarianceComponent[]): MeanConfidenceInterval | null {
  if (!Number.isFinite(estimate) || components.length === 0) return null
  const squaredStandardErrors: number[] = []
  let totalDegreesOfFreedom = 0

  for (const component of components) {
    if (
      !Number.isInteger(component.sampleSize)
      || component.sampleSize < 2
      || !Number.isFinite(component.sampleVariance)
      || component.sampleVariance < 0
    ) {
      return null
    }
    squaredStandardErrors.push(component.sampleVariance / component.sampleSize)
    totalDegreesOfFreedom += component.sampleSize - 1
  }

  const varianceOfMean = squaredStandardErrors.reduce((sum, value) => sum + value, 0)
  const standardError = Math.sqrt(varianceOfMean)
  if (varianceOfMean === 0) {
    return {
      lower: estimate,
      upper: estimate,
      standardError: 0,
      degreesOfFreedom: totalDegreesOfFreedom,
    }
  }

  const denominator = components.reduce((sum, component) => {
    const componentVarianceOfMean = component.sampleVariance / component.sampleSize
    return sum + (componentVarianceOfMean ** 2) / (component.sampleSize - 1)
  }, 0)
  const degreesOfFreedom = varianceOfMean ** 2 / denominator
  const margin = studentTCritical95(degreesOfFreedom) * standardError
  return {
    lower: estimate - margin,
    upper: estimate + margin,
    standardError,
    degreesOfFreedom,
  }
}
