import type { MeasurementIssue } from '@modules/measurement'
import { digestJson } from '@shared/canonical-json'

import { errorInfo } from './request'
import type {
  ExecutionPlanCoordinator,
  ExecutionTarget,
} from './types'

export interface PlanAssociationCheck {
  readonly valid: boolean
  readonly state: string | null
  readonly observedProtocol: string | null
  readonly claimedTime: string | null
  readonly completedTime: string | null
  readonly failureCode: string | null
  readonly queryErrorMessage: string | null
}

export function planIssue(code: string, message: string): MeasurementIssue {
  return { code, severity: 'error', message }
}

export function executionSpecificationDigest(target: ExecutionTarget): string {
  return digestJson({
    gatewayId: target.gatewayId,
    requestProtocol: target.requestProtocol,
    model: target.model,
    streaming: target.streaming,
    timeoutMilliseconds: target.timeoutMilliseconds,
    timing: target.timing,
    requestDatasetRevisionId: target.requestDatasetRevisionId,
    requestDatasetName: target.requestDatasetName,
    responseSource: target.responseSource,
    responseSampleId: target.responseSampleId,
    prompt: target.prompt,
  })
}

export function checkPlanAssociation(planId: string, planCoordinator: ExecutionPlanCoordinator): PlanAssociationCheck {
  try {
    const status = planCoordinator.planStatus(planId)
    return {
      valid: status !== null && status.claimedTime !== null,
      state: status?.state ?? null,
      observedProtocol: status?.observedProtocol ?? null,
      claimedTime: status?.claimedTime ?? null,
      completedTime: status?.completedTime ?? null,
      failureCode: status?.failureCode ?? null,
      queryErrorMessage: null,
    }
  } catch (error) {
    return {
      valid: false,
      state: null,
      observedProtocol: null,
      claimedTime: null,
      completedTime: null,
      failureCode: null,
      queryErrorMessage: errorInfo(error, false).message,
    }
  }
}

export function planAssociationIssue(planId: string, association: PlanAssociationCheck): MeasurementIssue {
  const message = association.queryErrorMessage !== null
    ? `查询内部执行计划状态失败：${association.queryErrorMessage}`
    : association.state === null
      ? `内部执行计划注册表不存在计划 ${planId}`
      : `模拟数据面未认领执行计划（当前状态：${association.state}）`
  return planIssue('PLAN_ASSOCIATION_INVALID', message)
}

export function planAssociationDetails(association: PlanAssociationCheck): Record<string, unknown> {
  return {
    planRegistryState: association.state,
    planRegistryObservedProtocol: association.observedProtocol,
    planRegistryClaimedTime: association.claimedTime,
    planRegistryCompletedTime: association.completedTime,
    planRegistryFailureCode: association.failureCode,
    planRegistryQueryErrorMessage: association.queryErrorMessage,
  }
}
