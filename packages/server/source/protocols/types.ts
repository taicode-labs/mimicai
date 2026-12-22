import type { SseEvent, Usage } from '@shared/types'
import { z } from 'zod'

export const ProtocolIdSchema = z.string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '协议 ID 只能包含小写字母、数字和连字符')

export const GENERIC_PROTOCOL_ICON_KEY = 'generic'

export const ProtocolDescriptorSchema = z.object({
  id: ProtocolIdSchema,
  title: z.string().min(1).max(120),
  iconKey: z.string().trim().min(1).max(40),
  description: z.string().max(500).default(''),
  requestPaths: z.array(z.string().min(1).max(300)).default([]),
  endpointPathTemplate: z.string().min(1).max(300),
  measurement: z.object({
    /// 数据层中立的计量单位标识，供导出与机器消费。
    usageUnit: z.string().min(1).max(40),
    /// 面向用户的计量单位名称，例如 Token。
    usageLabel: z.string().min(1).max(40),
    /// 非流式请求的延迟语义。
    latencyLabel: z.string().min(1).max(40),
    /// 流式请求的延迟语义。
    streamingLatencyLabel: z.string().min(1).max(40),
  }),
})

export interface ProtocolDescriptor {
  readonly id: string
  readonly title: string
  /** 控制台可稳定解析的品牌图标键；未知品牌使用通用回退。 */
  readonly iconKey: string
  readonly description: string
  readonly requestPaths: readonly string[]
  /** 单个请求的规范路径模板；动态协议可使用 `{model}` 占位符。 */
  readonly endpointPathTemplate: string
  /** 该协议的计量单位与延迟语义；数据库只保存中立数值。 */
  readonly measurement: {
    readonly usageUnit: string
    readonly usageLabel: string
    readonly latencyLabel: string
    readonly streamingLatencyLabel: string
  }
}

export type ProtocolView = z.infer<typeof ProtocolDescriptorSchema>

export interface ProtocolPathInput {
  readonly model: string
  readonly streaming: boolean
  readonly recordedPath?: string | null
}

export interface ProtocolRequestInput {
  readonly path: string
  readonly body: unknown
  readonly headers?: Record<string, string | string[] | undefined>
}

export interface ProtocolRequestObservation {
  readonly model: string | null
  readonly streaming: boolean
  readonly text: string
  readonly lastUserText: string
  readonly sessionId: string | null
}

export interface ProtocolResponseInput {
  readonly streaming: boolean
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
}

export interface ProtocolResponseObservation {
  readonly usage: Usage | null
  readonly rawUsage: Record<string, unknown> | null
  readonly text: string
}

export interface ProtocolSseResponseInput {
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
  readonly usage: Usage | null
}

export interface EmptyTaskInput {
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string | string[] | undefined>
}

export interface EmptyTaskResponse {
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: string
}

export type DefaultResponseInput = EmptyTaskInput

export interface DefaultResponse {
  readonly status: number
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
  readonly usage: Usage
}

export interface EmptyTaskRequestInput {
  readonly model: string
  readonly streaming: boolean
  readonly recordedPath?: string | null
}

export interface EmptyTaskRequest {
  readonly path: string
  readonly body: Record<string, unknown>
}

export interface TaskRequestInput {
  readonly model: string
  readonly streaming: boolean
  readonly prompt: string | null
  readonly sourceBody: Record<string, unknown> | null
  readonly recordedPath?: string | null
}

export interface TaskRequest {
  readonly path: string
  readonly body: Record<string, unknown>
}

export interface ProtocolHeaderInput {
  readonly apiKey: string
  readonly streaming: boolean
}

export type ProtocolRequestHeaders = Record<string, string | string[] | undefined>

/**
 * MimicAI 模拟请求的唯一关联信息。任务与计划都保存于服务端，控制信息只负责定位；
 * 数据集、响应来源、时延、抖动和生成速度不接受请求端覆盖。
 */
export interface MimicaiRequestControl {
  readonly taskId: string
  readonly planId: string
}

export type MimicaiRequestControlChannel = 'header' | 'message'

export type MimicaiRequestControlIssueReason = 'partial' | 'conflict' | 'malformed'

export type MimicaiRequestControlInspection =
  | { readonly state: 'none' }
  | {
      readonly state: 'resolved'
      readonly control: MimicaiRequestControl
      readonly channels: readonly MimicaiRequestControlChannel[]
    }
  | {
      readonly state: 'invalid'
      readonly reason: MimicaiRequestControlIssueReason
      readonly message: string
    }

export interface ProtocolRequestControlInput {
  readonly path: string
  readonly body: unknown
  readonly headers: ProtocolRequestHeaders
}

/**
 * 一个协议适配器承载某个模型接口协议的全部知识。新增协议只需要实现并登记
 * ProtocolAdapter；数据库中的任务、监控定义不保存协议请求参数或路径。
 */
export interface ProtocolAdapter {
  readonly descriptor: ProtocolDescriptor
  resolvePath(input: ProtocolPathInput): string
  matchPathVariants(path: string): readonly string[]
  inspectRequest(input: ProtocolRequestInput): ProtocolRequestObservation
  parseResponse(input: ProtocolResponseInput): ProtocolResponseObservation
  validateResponse(input: ProtocolResponseInput): void
  prepareSseResponse(input: ProtocolSseResponseInput): SseEvent[]
  collapseStream(events: readonly SseEvent[]): unknown
  sseEventWeight(event: SseEvent): number
  buildTaskRequest(input: TaskRequestInput): TaskRequest
  buildEmptyTaskRequest(input: EmptyTaskRequestInput): EmptyTaskRequest
  applyRequestControl<T extends ProtocolRequestControlInput>(
    input: T,
    control: MimicaiRequestControl,
  ): T
  inspectRequestControl(input: ProtocolRequestControlInput): MimicaiRequestControlInspection
  stripRequestControl<T extends ProtocolRequestControlInput>(input: T): T
  buildEmptyTaskResponse(input: EmptyTaskInput): EmptyTaskResponse
  buildDefaultResponse(input: DefaultResponseInput): DefaultResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
}
