import { SystemError as BaseSystemError, UserError as BaseUserError } from '@taicode/common-base'

/**
 * 业务错误目录。
 *
 * 与 account 一致：错误码和 context 在编译期收口，避免字符串散落在各模块里漂移。
 */
export const UserError = BaseUserError.define({
  // 协议与回放
  'UNSUPPORTED_PROTOCOL': {} as { protocol?: string; protocols?: string[] },
  'PROTOCOL_REQUIRED': {} as { paths: string[] },
  'PROTOCOL_DATASET_REVISION_MISMATCH': {} as { protocol: string; datasetRevisionProtocol: string },
  'RESPONSE_SAMPLE_PROTOCOL_INVALID': {} as { responseSampleId: string; protocol: string; reason: string },
  'STREAM_RECORDING_ONLY': {} as { source: string; entryId: string | null },

  // 数据集版本
  'DATASET_REVISION_NOT_FOUND': {} as { datasetRevisionId?: string; name?: string },
  'DATASET_ENTRY_NOT_FOUND': {} as { entryId: string },
  'DATASET_RESPONSE_SAMPLE_NOT_FOUND': {} as { responseSampleId: string },
  'DATASET_REVISION_NAME_EXISTS': {} as { name: string },
  'DATASET_REVISION_IN_USE': {} as {
    datasetId: string
    taskCount: number
    monitorCount: number
    experimentSpecificationCount: number
  },
  'INVALID_DATASET_ENTRY': {} as { index?: string; requestId?: string; issues?: string[] },

  // 数据集
  'DATASET_NOT_FOUND': {} as { id: string },
  'DATASET_CATALOG_INVALID': {} as { path: string; issues?: string[] },
  'DATASET_FILE_INVALID': {} as { id: string; issues?: string[] },
  'DATASET_METADATA_MISMATCH': {} as { id: string; reason?: string },
  'DATASET_CHECKSUM_MISMATCH': {} as { id: string; expected: string; actual: string },
  'DATASET_REVISION_CONFLICT': {} as { datasetName: string; version: string; sha256: string },
  'OFFICIAL_SOURCE_NOT_CONFIGURED': {} as Record<string, never>,

  // 实验规格
  'INVALID_EXPERIMENT_SPECIFICATION': {} as { field: string },

  // 目标网关
  'GATEWAY_NOT_FOUND': {} as { gatewayId: string },
  'GATEWAY_ENDPOINT_NOT_FOUND': {} as { gatewayEndpointId: string },
  'GATEWAY_MIMICAI_BASE_URL_REQUIRED': {} as { gatewayId: string },
  'GATEWAY_PROTOCOL_DUPLICATE': {} as { protocol: string },
  'GATEWAY_NAME_EXISTS': {} as { name: string },
  'GATEWAY_ENDPOINT_IN_USE': {} as { gatewayId: string; protocols: string[] },
  'GATEWAY_IN_USE': {} as {
    gatewayId: string
    taskCount: number
    monitorCount: number
    experimentSpecificationCount: number
  },
  'GATEWAY_SECRET_UNAVAILABLE': {} as { gatewayId: string },
  'BUILT_IN_GATEWAY_READ_ONLY': {} as { gatewayId: string },

  // 实时监控
  'MONITOR_NOT_FOUND': {} as { monitorId: string },
  'MONITOR_SAMPLE_NOT_FOUND': {} as { observationId: string },
  'BUILT_IN_MONITOR_READ_ONLY': {} as { monitorId: string },
  'MONITOR_NAME_EXISTS': {} as { name: string },

  // 时延预设
  'TIMING_PRESET_NOT_FOUND': {} as { id?: string; name?: string },

  // 压测任务与运行
  'TEST_TASK_NOT_FOUND': {} as { taskId: string },
  'TEST_TASK_NAME_EXISTS': {} as { name: string },
  'TEST_TASK_BUSY': {} as { taskId: string },
  'BUILT_IN_TASK_READ_ONLY': {} as { taskId: string },
  'INVALID_CRON': {} as { cron: string },
  'TEST_RUN_NOT_FOUND': {} as { runId: string },
  'TEST_RUN_REQUEST_NOT_FOUND': {} as { observationId: string },
})

export const SystemError = BaseSystemError.define({
  'DATABASE_ERROR': {} as { operation?: string; table?: string; cause?: unknown },
  'CONFIGURATION_ERROR': {} as {
    configKey?: string
    key?: string
    reason?: string
    cause?: unknown
  },
  'EXTERNAL_SERVICE_ERROR': {} as {
    service?: string
    operation?: string
    url?: string
    statusCode?: number
    cause?: unknown
  },
  'UNKNOWN_ERROR': {} as { operation?: string; module?: string; issues?: unknown; cause?: unknown },
})
