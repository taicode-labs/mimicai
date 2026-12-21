export interface ProtocolSpeedInput {
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly durationMilliseconds: number | null
}

export interface ProtocolSpeeds {
  readonly generationSpeed: number | null
  readonly throughputSpeed: number | null
}

export interface ObservationSpeedPlan {
  readonly source: string
  readonly requestProtocol: string
  readonly expectedResponseProtocol: string | null
  readonly responseProtocol: string | null
  readonly associationValid: boolean
  readonly inputUnits: number | null
  readonly outputUnits: number | null
}

export interface ObservationSpeedInput {
  readonly protocol: string | null
  readonly succeeded: boolean
  readonly totalDurationMilliseconds: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly plan: ObservationSpeedPlan | null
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

/**
 * 生成用于与模拟计划对比的实测速度。
 *
 * 同一协议下两侧处于同一计量体系，直接使用客户端观测到的用量；
 * 发生协议转换时，网关回写的 Token 计数可能来自另一套协议/转换后的请求，
 * 与计划单位不可比，因此以模拟计划固化的工作量按完整实测耗时折算速度。
 */
export function observationSpeeds(input: ObservationSpeedInput): ProtocolSpeeds {
  if (!input.succeeded) {
    return { generationSpeed: null, throughputSpeed: null }
  }
  const plan = input.plan
  const planValid = plan !== null
    && plan.associationValid
    && plan.requestProtocol === input.protocol
    && (
      plan.source !== 'sample'
      || plan.expectedResponseProtocol === plan.responseProtocol
    )
  const convertedProtocol = planValid
    && plan.responseProtocol !== null
    && plan.responseProtocol !== plan.requestProtocol
  return protocolSpeeds({
    inputUnits: convertedProtocol ? plan.inputUnits : input.inputUnits,
    outputUnits: convertedProtocol ? plan.outputUnits : input.outputUnits,
    durationMilliseconds: input.totalDurationMilliseconds,
  })
}
