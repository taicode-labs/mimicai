import type { Database } from '@root/stores/database'

export interface StartupProbeSnapshot {
  readonly succeeded: boolean
  readonly probeEndpoint: 'TargetGateway' | 'MimicaiService' | null
  readonly protocol: string
  readonly stage: string
  readonly path: string
  readonly concurrency: number | null
  readonly connectionMode: string
}

export interface StartupGroupSnapshot {
  readonly id: string
  readonly startedTime: Date
  readonly observations: readonly StartupProbeSnapshot[]
}

export interface StartupGroupContext {
  readonly protocol: string
  readonly stage: string
  readonly path: string
  readonly concurrency: number | null
  readonly connectionMode: string
}

export interface StartupGroupRetention {
  readonly keptIds: readonly string[]
  readonly deletedIds: readonly string[]
  readonly retainedGroupCount: number
  readonly remainingGroupCount: number
}

export interface StartupGroupPruneInput {
  readonly monitorId: string
  readonly configuredGroupCount: number
  readonly probeEpochStartTime: Date
  readonly context: StartupGroupContext
}

function probeMatchesContext(probe: StartupProbeSnapshot, context: StartupGroupContext): boolean {
  return probe.protocol === context.protocol
    && probe.stage === context.stage
    && probe.path === context.path
    && probe.concurrency === context.concurrency
    && probe.connectionMode === context.connectionMode
}

function groupIsUsable(group: StartupGroupSnapshot, context: StartupGroupContext, probeEpochStartTime: Date): boolean {
  if (group.startedTime.getTime() < probeEpochStartTime.getTime()) return false
  const gateway = group.observations.find((item) => item.probeEndpoint === 'TargetGateway')
  const mimicai = group.observations.find((item) => item.probeEndpoint === 'MimicaiService')
  return gateway?.succeeded === true
    && mimicai?.succeeded === true
    && probeMatchesContext(gateway, context)
    && probeMatchesContext(mimicai, context)
}

/**
 * 启动预检组是受配置限制的一次性基线，不是随时间累积的采样历史。
 *
 * 新探测周期开始时旧周期的组直接淘汰；当前周期只保留探测成功且上下文匹配的组，
 * 并限制在配置数量以内。失败、上下文不匹配或超出配额的组全部删除。
 */
export function evaluateStartupGroupRetention(groups: readonly StartupGroupSnapshot[], context: StartupGroupContext, probeEpochStartTime: Date, configuredGroupCount: number): StartupGroupRetention {
  if (!Number.isInteger(configuredGroupCount) || configuredGroupCount < 0) {
    throw new RangeError('启动预检组数量必须是非负整数')
  }
  const epochMilliseconds = probeEpochStartTime.getTime()
  const retainedCandidates: StartupGroupSnapshot[] = []
  const deletedGroupIds: string[] = []
  for (const group of groups) {
    if (
      group.startedTime.getTime() < epochMilliseconds
      || !groupIsUsable(group, context, probeEpochStartTime)
    ) {
      deletedGroupIds.push(group.id)
      continue
    }
    retainedCandidates.push(group)
  }
  retainedCandidates.sort((left, right) => {
    const timeOrder = right.startedTime.getTime() - left.startedTime.getTime()
    if (timeOrder !== 0) return timeOrder
    return right.id.localeCompare(left.id)
  })
  const keptGroups = retainedCandidates.slice(0, configuredGroupCount)
  const surplusGroupIds = retainedCandidates
    .slice(configuredGroupCount)
    .map((group) => group.id)
  const retainedGroupCount = keptGroups.length
  return {
    keptIds: keptGroups.map((group) => group.id),
    deletedIds: [...deletedGroupIds, ...surplusGroupIds],
    retainedGroupCount,
    remainingGroupCount: configuredGroupCount - retainedGroupCount,
  }
}

export async function pruneStartupComparisonGroups(db: Database, input: StartupGroupPruneInput): Promise<StartupGroupRetention> {
  const groups = await db.comparisonGroup.findMany({
    where: {
      monitorId: input.monitorId,
      purpose: 'Startup',
    },
    select: {
      id: true,
      startedTime: true,
      observations: {
        select: {
          succeeded: true,
          probeEndpoint: true,
          protocol: true,
          stage: true,
          path: true,
          concurrency: true,
          connectionMode: true,
        },
      },
    },
  })
  const retention = evaluateStartupGroupRetention(
    groups,
    input.context,
    input.probeEpochStartTime,
    input.configuredGroupCount,
  )
  if (retention.deletedIds.length > 0) {
    await db.comparisonGroup.deleteMany({
      where: {
        id: { in: [...retention.deletedIds] },
        monitorId: input.monitorId,
        purpose: 'Startup',
      },
    })
    await db.monitor.updateMany({
      where: { id: input.monitorId },
      data: { analysisSourceRevision: { increment: 1 } },
    })
  }
  return retention
}
