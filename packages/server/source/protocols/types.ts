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
})

export interface ProtocolDescriptor {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly requestPaths: readonly string[]
}

export type ProtocolView = z.infer<typeof ProtocolDescriptorSchema>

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
  readonly path: string
  readonly model: string
  readonly streaming: boolean
}

export interface BaselineRequest {
  readonly path: string
  readonly body: Record<string, unknown>
}

export interface TaskRequestInput {
  readonly path: string
  readonly model: string
  readonly streaming: boolean
  readonly prompt: string | null
  readonly index: number
  readonly sourceBody: Record<string, unknown> | null
  readonly protocolConfig: Record<string, unknown>
}

export interface TaskRequest {
  readonly path: string
  readonly body: Record<string, unknown>
}

export interface ProtocolHeaderInput {
  readonly apiKey: string
  readonly streaming: boolean
  readonly protocolConfig: Record<string, unknown>
}

/**
 * 一个协议适配器承载协议相关的全部行为。新增协议时只需实现该接口并登记，
 * 任务执行、基础探测和数据面不再出现按协议分叉的业务代码。
 */
export interface ProtocolAdapter {
  readonly descriptor: ProtocolDescriptor
  normalizePath(path: string, streaming: boolean): string
  buildTaskRequest(input: TaskRequestInput): TaskRequest
  buildBaselineRequest(input: BaselineRequestInput): BaselineRequest
  buildBaselineResponse(input: BaselineInput): BaselineResponse
  buildSyntheticResponse(input: SyntheticResponseInput): SyntheticResponse
  buildRequestHeaders(input: ProtocolHeaderInput): Record<string, string>
}
