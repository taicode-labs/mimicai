import { UserError } from '@errors'
import type { DatasetRevisionService } from '@modules/dataset-revision/service'
import { datasetRevisionService } from '@modules/dataset-revision/service'
import { resolveExecutionPath } from '@modules/execution'
import type { GatewayService } from '@modules/gateway/service'
import { gatewayService } from '@modules/gateway/service'
import type { TimingPresetService } from '@modules/timing-preset/service'
import { timingPresetService } from '@modules/timing-preset/service'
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
} from './schema'

export type ExperimentSpecificationService = ReturnType<typeof createExperimentSpecificationService>

const DEFAULT_EXECUTION_CONFIGURATION: ExperimentExecutionConfiguration = {
  concurrency: 1,
  turbo: false,
  requestsPerStage: 10,
  warmupRequests: 0,
  timeoutMilliseconds: 120_000,
  connectionMode: 'shared-agent',
}

const DEFAULT_MEASUREMENT_CONFIGURATION: ExperimentMeasurementConfiguration = {
  timingPresetId: null,
  timingPresetName: null,
  expectedLatencyMilliseconds: 800,
  expectedLatencyJitter: 0,
  expectedGenerationSpeed: 40,
  expectedGenerationSpeedJitter: 0,
  baselineRequests: 100,
  probeRequestsPerBatch: 1,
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

    const datasetRevisionId = input.datasetRevisionId === undefined
      ? current?.datasetRevisionId ?? null
      : input.datasetRevisionId
    const datasetRevision = datasetRevisionId === null
      ? null
      : await datasets.getById(datasetRevisionId)
    if (datasetRevision !== null && datasetRevision.protocol !== endpoint.protocol) {
      throw new UserError(
        'PROTOCOL_DATASET_REVISION_MISMATCH',
        {
          protocol: endpoint.protocol,
          datasetRevisionProtocol: datasetRevision.protocol,
        },
        '网关协议入口与数据集版本协议不一致',
      )
    }

    const requestConfiguration: ExperimentRequestConfiguration = {
      model: input.requestConfiguration?.model
        ?? current?.requestConfiguration.model
        ?? '',
      prompt: input.requestConfiguration?.prompt !== undefined
        ? input.requestConfiguration.prompt
        : current?.requestConfiguration.prompt ?? null,
      streaming: input.requestConfiguration?.streaming
        ?? current?.requestConfiguration.streaming
        ?? true,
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
      streaming: requestConfiguration.streaming,
      recordedPath: datasetRevision?.requestPath ?? null,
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
      baselineRequests: measurementInput?.baselineRequests
        ?? current?.measurementConfiguration.baselineRequests
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.baselineRequests,
      probeRequestsPerBatch: measurementInput?.probeRequestsPerBatch
        ?? current?.measurementConfiguration.probeRequestsPerBatch
        ?? DEFAULT_MEASUREMENT_CONFIGURATION.probeRequestsPerBatch,
    }

    return {
      gatewayEndpointId: endpoint.gatewayEndpointId,
      datasetRevisionId,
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
