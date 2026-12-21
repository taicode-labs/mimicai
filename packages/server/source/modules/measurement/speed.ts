export interface ProtocolSpeedInput {
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly durationMilliseconds: number | null
}

export interface ProtocolSpeeds {
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
}

function isFiniteNonNegative(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0
}

/**
 * 速度统一使用完整请求耗时计算，避免首内容之后的极短生成阶段放大测量噪声。
 */
export function protocolSpeeds(input: ProtocolSpeedInput): ProtocolSpeeds {
  const durationMilliseconds = input.durationMilliseconds
  if (
    durationMilliseconds === null
    || !Number.isFinite(durationMilliseconds)
    || durationMilliseconds <= 0
  ) {
    return { generationSpeed: null, throughputSpeed: null }
  }

  const seconds = durationMilliseconds / 1000
  const outputUnits = input.outputUnits
  const inputUnits = input.inputUnits
  const generationSpeed = isFiniteNonNegative(outputUnits) && outputUnits > 0
    ? outputUnits / seconds
    : null
  const throughputSpeed = isFiniteNonNegative(inputUnits)
    && isFiniteNonNegative(outputUnits)
    && inputUnits + outputUnits > 0
    ? (inputUnits + outputUnits) / seconds
    : null
  return { generationSpeed, throughputSpeed }
}
