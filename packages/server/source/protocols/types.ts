import type { SseEvent, Usage } from '@helpers/types'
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

export type SyntheticResponseInput = EmptyTaskInput

export interface SyntheticResponse {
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

export type MimicaiRequestKind = 'empty-task' | 'formal' | 'synthetic'

export interface MimicaiRequestControl {
  readonly taskId: string
  readonly planId: string | null
  readonly requestKind: MimicaiRequestKind
}

export interface ProtocolRequestControlRequest {
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string>
}

/**
 * 协议决定 MimicAI 的最小请求控制信息如何通过合法请求体穿过目标网关。
 * 执行器只注入任务、计划与请求种类，数据集、时延和速度均由内部计划承载。
 */
export interface ProtocolRequestControlCarrier {
  readonly carrier: string
  apply(
    input: ProtocolRequestControlRequest,
    control: MimicaiRequestControl,
  ): ProtocolRequestControlRequest
  extract(input: ProtocolRequestInput): MimicaiRequestControl | null
  strip(input: ProtocolRequestInput): ProtocolRequestInput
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
  prepareSseResponse(input: ProtocolSseResponseInput): SseEvent[]
  collapseStream(events: readonly SseEvent[]): unknown
  sseEventWeight(event: SseEvent): number
  buildTaskRequest(input: TaskRequestInput): TaskRequest
  buildEmptyTaskRequest(input: EmptyTaskRequestInput): EmptyTaskRequest
  buildEmptyTaskResponse(input: EmptyTaskInput): EmptyTaskResponse
  buildSyntheticResponse(input: SyntheticResponseInput): SyntheticResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
  readonly requestControl: ProtocolRequestControlCarrier
}
