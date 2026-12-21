import { UserError } from '@errors'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import { resolveExecutionPath } from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { TimingPresetService } from '@modules/timing-preset/service'
import { timingPresetService } from '@modules/timing-preset/service'
import { validateProtocolResponse } from '@root/protocols'
import type { Database } from '@root/stores/database'
import { databaseStore } from '@root/stores/database'
import { defineService } from '@taicode/common-server'

import type { EnsureExperimentSpecificationOptions } from './persistence'
import {
  ensureExperimentSpecification,
  experimentSpecificationDefinitionOf,
  type ExperimentSpecificationExecutor,
  pruneExperimentSpecificationLineage,
} from './persistence'
import type {
  ExperimentExecutionConfiguration,
  ExperimentMeasurementConfiguration,
  ExperimentRequestConfiguration,
  ExperimentSpecificationDefinition,
  ExperimentSpecificationInput,
  ExperimentSpecificationPatch,
  ResponseSource,
} from './schema'
import { DEFAULT_STARTUP_COMPARISON_GROUP_COUNT } from './schema'

export type ExperimentSpecificationService = ReturnType<typeof createExperimentSpecificationService>

const DEFAULT_EXECUTION_CONFIGURATION: ExperimentExecutionConfiguration = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 10,
  timeoutMilliseconds: 120_000,
  connectionMode: 'fresh-connection',
}

const DEFAULT_MEASUREMENT_CONFIGURATION: ExperimentMeasurementConfiguration = {
  timingPresetId: null,
  timingPresetName: null,
  expectedLatencyMilliseconds: 10_000,
  expectedLatencyJitter: 0,
  expectedGenerationSpeed: 150,
  expectedGenerationSpeedJitter: 0,
  startupComparisonGroupCount: DEFAULT_STARTUP_COMPARISON_GROUP_COUNT,
}

type ExperimentSpecificationResolutionInput =
  | ExperimentSpecificationInput
  | ExperimentSpecificationPatch

interface ResolveExperimentSpecificationOptions {
  readonly executionConfiguration?: Partial<ExperimentExecutionConfiguration>
}

export function createExperimentSpecificationService(db: Database, datasets: DatasetRevisionService, timingPresets: TimingPresetService, gateways: GatewayService) {
  function definitionOf(row: Parameters<typeof experimentSpecificationDefinitionOf>[0]): ExperimentSpecificationDefinition {
    return experimentSpecificationDefinitionOf(row)
  }

  async function resolve(input: ExperimentSpecificationResolutionInput, current?: ExperimentSpecificationDefinition, options: ResolveExperimentSpecificationOptions = {}): Promise<ExperimentSpecificationDefinition> {
    const gatewayEndpointId = input.gatewayEndpointId ?? current?.gatewayEndpointId
    if (gatewayEndpointId === undefined) {
      throw new UserError(
        'INVALID_EXPERIMENT_SPECIFICATION',
        { field: 'gatewayEndpointId' },
        '实验规格缺少网关协议入口',
      )
    }
    const endpoint = await gateways.requireEndpointById(gatewayEndpointId)

    const requestDatasetRevisionId = input.requestDatasetRevisionId === undefined
      ? current?.requestDatasetRevisionId ?? null
      : input.requestDatasetRevisionId
    const requestDatasetRevision = requestDatasetRevisionId === null
      ? null
      : await datasets.getById(requestDatasetRevisionId)
    if (
      requestDatasetRevision !== null
      && requestDatasetRevision.protocol !== endpoint.protocol
    ) {
      throw new UserError(
        'PROTOCOL_DATASET_REVISION_MISMATCH',
        {
          protocol: endpoint.protocol,
          datasetRevisionProtocol: requestDatasetRevision.protocol,
        },
        '网关协议入口与请求数据版本协议不一致',
      )
    }

    const responseSource: ResponseSource = input.responseSource
      ?? current?.responseSource
      ?? 'generated'
    let responseSampleId = input.responseSampleId === undefined
      ? current?.responseSampleId ?? null
      : input.responseSampleId
    if (responseSource === 'generated') {
      if (input.responseSampleId !== undefined && input.responseSampleId !== null) {
        throw new UserError(
          'INVALID_EXPERIMENT_SPECIFICATION',
          { field: 'responseSampleId' },
          '自动生成响应时不能指定响应样本',
        )
      }
      responseSampleId = null
    }
    if (responseSource === 'sample' && responseSampleId === null) {
      throw new UserError(
        'INVALID_EXPERIMENT_SPECIFICATION',
        { field: 'responseSampleId' },
        '指定响应样本时必须选择样本',
      )
    }
    if (responseSource === 'sample' && responseSampleId !== null) {
      const sample = datasets.getResponseSample(responseSampleId)
      if (sample === null) {
        throw new UserError(
          'DATASET_RESPONSE_SAMPLE_NOT_FOUND',
          { responseSampleId },
          '指定的响应样本不存在',
        )
      }
      try {
        validateProtocolResponse(sample.protocol, sample.response.stream !== undefined
          ? { streaming: true, stream: sample.response.stream }
          : { streaming: false, ...(sample.response.body === undefined ? {} : { body: sample.response.body }) })
      } catch (cause) {
        throw new UserError(
          'RESPONSE_SAMPLE_PROTOCOL_INVALID',
          {
            responseSampleId,
            protocol: sample.protocol,
            reason: cause instanceof Error ? cause.message : String(cause),
          },
          '响应样本声明的协议与响应体不匹配',
        )
      }
    }

    const requestConfiguration: ExperimentRequestConfiguration = {
      model: input.requestConfiguration?.model
        ?? current?.requestConfiguration.model
        ?? '',
      prompt: input.requestConfiguration?.prompt !== undefined
        ? input.requestConfiguration.prompt
        : current?.requestConfiguration.prompt ?? null,
    }
    if (requestConfiguration.model.trim() === '') {
      throw new UserError(
        'INVALID_EXPERIMENT_SPECIFICATION',
        { field: 'requestConfiguration.model' },
        '实验规格缺少模型名称',
      )
    }
    resolveExecutionPath(endpoint.protocol, {
      model: requestConfiguration.model,
      streaming: true,
      recordedPath: requestDatasetRevision?.requestPath ?? null,
    })

    const executionConfiguration = {
      ...DEFAULT_EXECUTION_CONFIGURATION,
      ...(current?.executionConfiguration ?? {}),
      ...(input.executionConfiguration ?? {}),
      ...(options.executionConfiguration ?? {}),
    }

    const requestedTimingPresetId = input.measurementConfiguration?.timingPresetId
    const timingPresetId = requestedTimingPresetId === undefined
      ? current?.measurementConfiguration.timingPresetId ?? null
      : requestedTimingPresetId
    const timingPreset = timingPresetId === null
      ? null
      : await timingPresets.requireById(timingPresetId)
    const timingPresetChanged = timingPresetId
      !== (current?.measurementConfiguration.timingPresetId ?? null)
    const timingPresetDefaults = current === undefined || timingPresetChanged
      ? timingPreset
      : null
    const measurementInput = input.measurementConfiguration
    const measurementConfiguration: ExperimentMeasurementConfiguration = {
      timingPresetId,
      timingPresetName: timingPresetId === null
        ? null
        : timingPreset?.name ?? current?.measurementConfiguration.timingPresetName ?? null,
      expectedLatencyMilliseconds: measurementInput?.expectedLatencyMilliseconds
        ?? timingPresetDefaults?.latencyMilliseconds
        ?? current?.measurementConfiguration.expectedLatencyMilliseconds
        ?? timingPreset?.latencyMilliseconds
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.expectedLatencyMilliseconds,
      expectedLatencyJitter: measurementInput?.expectedLatencyJitter
        ?? timingPresetDefaults?.latencyJitter
        ?? current?.measurementConfiguration.expectedLatencyJitter
        ?? timingPreset?.latencyJitter
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.expectedLatencyJitter,
      expectedGenerationSpeed: measurementInput?.expectedGenerationSpeed
        ?? timingPresetDefaults?.generationSpeed
        ?? current?.measurementConfiguration.expectedGenerationSpeed
        ?? timingPreset?.generationSpeed
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.expectedGenerationSpeed,
      expectedGenerationSpeedJitter: measurementInput?.expectedGenerationSpeedJitter
        ?? timingPresetDefaults?.generationSpeedJitter
        ?? current?.measurementConfiguration.expectedGenerationSpeedJitter
        ?? timingPreset?.generationSpeedJitter
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.expectedGenerationSpeedJitter,
      startupComparisonGroupCount: measurementInput?.startupComparisonGroupCount
        ?? current?.measurementConfiguration.startupComparisonGroupCount
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.startupComparisonGroupCount,
    }

    return {
      gatewayEndpointId: endpoint.gatewayEndpointId,
      requestDatasetRevisionId,
      responseSource,
      responseSampleId,
      requestConfiguration,
      executionConfiguration,
      measurementConfiguration,
    }
  }

  async function ensure(definition: ExperimentSpecificationDefinition, options: EnsureExperimentSpecificationOptions = {}, executor: ExperimentSpecificationExecutor = db) {
    return ensureExperimentSpecification(executor, definition, options)
  }

  return {
    definitionOf,
    resolve,
    ensure,
    pruneLineage: (lineageId: string, executor: ExperimentSpecificationExecutor = db) => pruneExperimentSpecificationLineage(executor, lineageId),
    async dispose() {},
  }
}

export const experimentSpecificationService = defineService({
  name: 'experimentSpecification',
  uses: [
    databaseStore,
    datasetRevisionService,
    timingPresetService,
    gatewayService,
  ] as const,
  create: (ctx) => createExperimentSpecificationService(
    ctx.stores.database,
    ctx.services.datasetRevision,
    ctx.services.timingPreset,
    ctx.services.gateway,
  ),
})
