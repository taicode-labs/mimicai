import { UserError } from '@errors'
import {
  type ExecutionTarget,
  resolveExecutionPath,
} from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import type {
  TestSpecificationDefinition,
  TestSpecificationService,
} from '@modules/specification'
import type { TaskRow } from '@modules/task/service'

import {
  type TestExecutionEnvironment,
  TestExecutionEnvironmentSchema,
} from './schema'

export interface RunnerTaskSnapshot {
  readonly id: string
  readonly name: string
  readonly testSpecificationId: string
  readonly definition: TestSpecificationDefinition
  readonly environment: TestExecutionEnvironment
  readonly target: ExecutionTarget
}

export async function snapshotOf(task: TaskRow, gateways: GatewayService, specifications: TestSpecificationService): Promise<RunnerTaskSnapshot> {
  const testSpecification = task.testSpecification
  const definition = specifications.definitionOf(testSpecification)
  const connection = await gateways.resolveEndpointConnection(testSpecification.gatewayEndpointId)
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
    recordedPath: testSpecification.requestDatasetRevision?.requestPath ?? null,
  })
  if (path.trim() === '') {
    throw new UserError(
      'INVALID_TEST_SPECIFICATION',
      { field: 'requestConfiguration.model' },
      '测试规格无法解析请求路径',
    )
  }
  const datasetName = testSpecification.requestDatasetRevision?.dataset.name ?? null
  const environment = TestExecutionEnvironmentSchema.parse({
    gatewayId: connection.gatewayId,
    gatewayName: connection.gatewayName,
    gatewayEndpointId: connection.gatewayEndpointId,
    gatewayBaseUrl: connection.baseUrl,
    mimicaiBaseUrl: connection.mimicaiBaseUrl,
    requestProtocol: connection.protocol,
    requestDatasetRevisionId: testSpecification.requestDatasetRevisionId,
    requestDatasetName: datasetName,
    responseSource: definition.responseSource,
    responseSampleId: definition.responseSampleId,
  })
  return {
    id: task.id,
    name: task.name,
    testSpecificationId: task.testSpecificationId,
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
      requestDatasetRevisionId: testSpecification.requestDatasetRevisionId,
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
