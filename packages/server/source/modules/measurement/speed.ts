export interface ProtocolSpeedInput {
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly totalDurationMilliseconds: number | null
  readonly generationDurationMilliseconds: number | null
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
  readonly generationDurationMilliseconds: number | null
  readonly inputUnits: number | null
  readonly outputUnits: number | null
  readonly plan: ObservationSpeedPlan | null
}

function finitePositive(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0
}

function finiteNonNegative(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value >= 0
}

/**
 * 生成速度只衡量首内容之后的输出阶段；吞吐速度衡量完整请求的输入与输出总量。
 */
export function protocolSpeeds(input: ProtocolSpeedInput): ProtocolSpeeds {
  const totalDurationMilliseconds = input.totalDurationMilliseconds
  const generationDurationMilliseconds = input.generationDurationMilliseconds
  const totalSeconds = finitePositive(totalDurationMilliseconds)
    ? totalDurationMilliseconds / 1000
    : null
  const generationSeconds = finitePositive(generationDurationMilliseconds)
    && finitePositive(totalDurationMilliseconds)
    && generationDurationMilliseconds <= totalDurationMilliseconds
    ? generationDurationMilliseconds / 1000
    : null
  const outputUnits = input.outputUnits
  const inputUnits = input.inputUnits
  const generationSpeed = finitePositive(outputUnits) && generationSeconds !== null
    ? outputUnits / generationSeconds
    : null
  const throughputSpeed = finiteNonNegative(inputUnits)
    && finiteNonNegative(outputUnits)
    && inputUnits + outputUnits > 0
    && totalSeconds !== null
    ? (inputUnits + outputUnits) / totalSeconds
    : null
  return { generationSpeed, throughputSpeed }
}

/**
 * 生成用于与模拟计划对比的实测速度。
 *
 * 同一协议下两侧处于同一计量体系，直接使用客户端观测到的用量；
 * 发生协议转换时，网关回写的 Token 计数可能来自另一套协议/转换后的请求，
 * 与计划单位不可比，因此以模拟计划固化的工作量按对应实测阶段折算速度。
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
    totalDurationMilliseconds: input.totalDurationMilliseconds,
    generationDurationMilliseconds: input.generationDurationMilliseconds,
  })
}
