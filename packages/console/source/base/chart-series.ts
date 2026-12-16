interface ChartPointDot {
  readonly r: number
  readonly fill: string
  readonly strokeWidth: number
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function hasSeriesValues<T extends object>(data: readonly T[], key: keyof T): boolean {
  return data.some((item) => isFiniteNumber(item[key]))
}

export function pointDotForSeries<T extends object>(data: readonly T[], key: keyof T, color: string): ChartPointDot | false {
  const values = data
    .map((item) => item[key])
    .filter(isFiniteNumber)
  if (values.length === 0) return false
  if (values.length > 1 && values.some((value) => value !== 0)) return false
  return {
    r: values.length === 1 ? 3 : 2.5,
    fill: color,
    strokeWidth: 0,
  }
}
