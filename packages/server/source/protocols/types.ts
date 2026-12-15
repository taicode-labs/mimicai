import type { SseEvent, Usage } from '@helpers/types'
import { z } from 'zod'

export const ProtocolIdSchema = z.string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, '协议 ID 只能包含小写字母、数字和连字符')

export const ProtocolDescriptorSchema = z.object({
  id: ProtocolIdSchema,
  title: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  requestPaths: z.array(z.string().min(1).max(300)).default([]),
  endpointPathTemplate: z.string().min(1).max(300),
})

export interface ProtocolDescriptor {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly requestPaths: readonly string[]
  /** 单个请求的规范路径模板；动态协议可使用 `{model}` 占位符。 */
  readonly endpointPathTemplate: string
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

export interface BaselineInput {
  readonly path: string
  readonly body: unknown
  readonly headers: Record<string, string | string[] | undefined>
}

export interface BaselineResponse {
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: string
}

export type SyntheticResponseInput = BaselineInput

export interface SyntheticResponse {
  readonly status: number
  readonly body?: unknown
  readonly stream?: readonly SseEvent[]
  readonly usage: Usage
}

export interface BaselineRequestInput {
  readonly model: string
  readonly streaming: boolean
  readonly recordedPath?: string | null
}

export interface BaselineRequest {
  readonly path: string
  readonly body: Record<string, unknown>
}

export interface TaskRequestInput {
  readonly model: string
  readonly streaming: boolean
  readonly prompt: string | null
  readonly index: number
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
  buildBaselineRequest(input: BaselineRequestInput): BaselineRequest
  buildBaselineResponse(input: BaselineInput): BaselineResponse
  buildSyntheticResponse(input: SyntheticResponseInput): SyntheticResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
}
