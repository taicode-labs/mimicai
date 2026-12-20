import { UserError } from '@errors'
import {
  type ExecutionTarget,
  resolveExecutionPath,
} from '@modules/execution'
import type {
  ExperimentSpecificationDefinition,
  ExperimentSpecificationService,
} from '@modules/experiment'
import type { GatewayService } from '@modules/gateway/service'
import type { TaskRow } from '@modules/task/service'

import {
  type RunEnvironment,
  RunEnvironmentSchema,
} from './schema'

export interface RunnerTaskSnapshot {
  readonly id: string
  readonly name: string
  readonly experimentSpecificationId: string
  readonly definition: ExperimentSpecificationDefinition
  readonly environment: RunEnvironment
  readonly target: ExecutionTarget
}

export async function snapshotOf(task: TaskRow, gateways: GatewayService, experiments: ExperimentSpecificationService): Promise<RunnerTaskSnapshot> {
  const experimentSpecification = task.experimentSpecification
  const definition = experiments.definitionOf(experimentSpecification)
  const connection = await gateways.resolveEndpointConnection(experimentSpecification.gatewayEndpointId)
  if (connection.mimicaiBaseUrl === null || connection.mimicaiBaseUrl.trim() === '') {
    throw new UserError(
      'GATEWAY_MIMICAI_BASE_URL_REQUIRED',
      { gatewayId: connection.gatewayId },
      `网关「${connection.gatewayName}」尚未配置 MimicAI 地址，无法执行直连空任务探测`,
    )
  }
  const path = resolveExecutionPath(connection.protocol, {
    model: definition.requestConfiguration.model,
    streaming: true,
    recordedPath: experimentSpecification.requestDatasetRevision?.requestPath ?? null,
  })
  if (path.trim() === '') {
    throw new UserError(
      'INVALID_EXPERIMENT_SPECIFICATION',
      { field: 'requestConfiguration.model' },
      '实验规格无法解析请求路径',
    )
  }
  const datasetName = experimentSpecification.requestDatasetRevision?.dataset.name ?? null
  const environment = RunEnvironmentSchema.parse({
    gatewayId: connection.gatewayId,
    gatewayName: connection.gatewayName,
    gatewayEndpointId: connection.gatewayEndpointId,
    gatewayBaseUrl: connection.baseUrl,
    mimicaiBaseUrl: connection.mimicaiBaseUrl,
    requestProtocol: connection.protocol,
    requestDatasetRevisionId: experimentSpecification.requestDatasetRevisionId,
    requestDatasetName: datasetName,
    responseSource: definition.responseSource,
    responseSampleId: definition.responseSampleId,
  })
  return {
    id: task.id,
    name: task.name,
    experimentSpecificationId: task.experimentSpecificationId,
    definition,
    environment,
    target: {
      taskId: task.id,
      gatewayId: connection.gatewayId,
      gatewayName: connection.gatewayName,
      gatewayBaseUrl: connection.baseUrl,
      mimicaiBaseUrl: connection.mimicaiBaseUrl,
      apiKey: connection.apiKey,
      requestProtocol: connection.protocol,
      model: definition.requestConfiguration.model,
      prompt: definition.requestConfiguration.prompt,
      requestDatasetRevisionId: experimentSpecification.requestDatasetRevisionId,
      requestDatasetName: datasetName,
      responseSource: definition.responseSource,
      responseSampleId: definition.responseSampleId,
      timingPresetId: definition.measurementConfiguration.timingPresetId,
      streaming: true,
      timeoutMilliseconds: definition.executionConfiguration.timeoutMilliseconds,
      timing: {
        latencyMilliseconds: definition.measurementConfiguration.expectedLatencyMilliseconds,
        generationSpeed: definition.measurementConfiguration.expectedGenerationSpeed,
        latencyJitter: definition.measurementConfiguration.expectedLatencyJitter,
        generationSpeedJitter: definition.measurementConfiguration.expectedGenerationSpeedJitter,
      },
    },
  }
}
