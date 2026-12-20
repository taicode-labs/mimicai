import { translate } from '@root/locale'

export const STATISTIC_OPTIONS = [
  { value: 'average', get label() { return translate("均值") } },
  { value: 'p90', label: 'P90' },
  { value: 'p95', label: 'P95' },
  { value: 'p99', label: 'P99' },
] as const

export type MetricStatistic = (typeof STATISTIC_OPTIONS)[number]['value']

const STATISTIC_VALUES = new Set<string>(
  STATISTIC_OPTIONS.map((option) => option.value),
)

export const STATISTIC_LABELS: Record<MetricStatistic, string> = {
  get average() { return translate("均值") },
  p90: 'P90',
  p95: 'P95',
  p99: 'P99',
}

export function isMetricStatistic(value: string): value is MetricStatistic {
  return STATISTIC_VALUES.has(value)
}
