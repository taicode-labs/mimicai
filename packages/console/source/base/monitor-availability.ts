export type AvailabilityLevel = 'success' | 'warning' | 'danger' | 'empty'

export interface AvailabilityChartColors {
  readonly success: string
  readonly warning: string
  readonly danger: string
  readonly empty: string
}

export interface MonitorAvailabilityValue {
  readonly total: number
  readonly evaluated?: number
  readonly success: number
  readonly failed: number
  readonly excluded?: number
  readonly successRate: number | null
}

export const AVAILABILITY_CHART_COLORS: AvailabilityChartColors = {
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
  empty: 'var(--cf-line-overlay-strong)',
}

export function availabilityRateOf(
  availability: MonitorAvailabilityValue,
): number | null {
  const rate = availability.successRate
  if (
    availability.total <= 0
    || rate === null
    || !Number.isFinite(rate)
  ) {
    return null
  }
  return Math.round(rate * 1_000) / 1_000
}

export function availabilityLevelOf(
  availability: MonitorAvailabilityValue,
): AvailabilityLevel {
  const rate = availabilityRateOf(availability)
  if (rate === null) return 'empty'
  if (rate >= 0.99) return 'success'
  if (rate >= 0.9) return 'warning'
  return 'danger'
}

export function availabilityColorOf(level: AvailabilityLevel): string {
  return AVAILABILITY_CHART_COLORS[level]
}
