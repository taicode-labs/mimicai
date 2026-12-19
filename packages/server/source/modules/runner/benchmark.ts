import { average, percentile } from '@modules/measurement'

export interface TurboStageSample {
  readonly succeeded: boolean
  readonly throughputSpeed: number | null
  readonly startedTime: Date
  readonly finishedTime: Date
}

export interface TurboStageAssessment {
  readonly durationMilliseconds: number
  readonly requestsPerSecond: number
  readonly throughputSpeedAverage: number | null
  readonly throughputSpeedP50: number | null
  readonly score: number
}

export const TURBO_CONFIRMED_DECLINE_STAGES = 2

export interface TurboTrendState {
  readonly previousScore: number | null
  readonly consecutiveDeclines: number
}

export function advanceTurboTrend(state: TurboTrendState, score: number): {
  readonly state: TurboTrendState
  readonly confirmedDecline: boolean
} {
  if (state.previousScore !== null && score < state.previousScore) {
    const consecutiveDeclines = state.consecutiveDeclines + 1
    return {
      state: { previousScore: score, consecutiveDeclines },
      confirmedDecline: consecutiveDeclines >= TURBO_CONFIRMED_DECLINE_STAGES,
    }
  }
  return {
    state: { previousScore: score, consecutiveDeclines: 0 },
    confirmedDecline: false,
  }
}

/**
 * 按正式请求自身的起止时间评估一个 Turbo 并发阶段。
 *
 * 正式阶段前后的空任务探测属于对照证据，不计入阶段耗时。
 */
export function assessTurboStage(samples: readonly TurboStageSample[]): TurboStageAssessment {
  const successful = samples.filter((sample) => sample.succeeded)
  const throughputSpeeds = successful.map((sample) => sample.throughputSpeed).filter(
    (value): value is number => value !== null,
  )
  const throughputSpeedAverage = average(throughputSpeeds)
  const throughputSpeedP50 = percentile(throughputSpeeds, 0.5)
  const durationMilliseconds = samples.length === 0
    ? 0
    : Math.max(0,
        Math.max(...samples.map((sample) => sample.finishedTime.getTime()))
        - Math.min(...samples.map((sample) => sample.startedTime.getTime())),
      )
  const requestsPerSecond = durationMilliseconds === 0
    ? 0
    : samples.length / (durationMilliseconds / 1000)
  return {
    durationMilliseconds,
    requestsPerSecond,
    throughputSpeedAverage,
    throughputSpeedP50,
    score: throughputSpeedP50 ?? requestsPerSecond,
  }
}
