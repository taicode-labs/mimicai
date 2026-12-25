import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'

import {
  executeFormalRequest,
  executeProbeRequest,
  type ExecutionPlanCoordinator,
  type ExecutionTarget,
  type ObservationContext,
  type PrepareExecutionPlanInput,
} from '@modules/execution'
import {
  createSimulationPlan,
  type SimulationPlanStatus,
  verifySimulationPlan,
} from '@modules/simulation'
import {
  inferProtocolFromPath,
  MIMICAI_PLAN_ID_HEADER,
  MIMICAI_TASK_ID_HEADER,
  requireProtocolAdapter,
} from '@root/protocols'
import { formatSseEvents } from '@shared/sse'
import { Agent } from 'undici'
import { describe, expect, it } from 'vitest'

const VALID_PROBE_BODY = JSON.stringify({
  id: 'chatcmpl-baseline-test',
  object: 'chat.completion',
  created: 1,
  model: 'baseline-model',
  choices: [{
    index: 0,
    message: { role: 'assistant', content: 'ok' },
    finish_reason: 'stop',
  }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
})

const VALID_PROBE_STREAM = [
  formatSseEvents({
    data: JSON.stringify({
      id: 'chatcmpl-baseline-stream-test',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'baseline-model',
      choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }],
    }),
  }),
  formatSseEvents({ data: '[DONE]' }),
].join('')

const EXECUTION_CONTEXT: ObservationContext = {
  phase: 'formal',
  batchId: 'batch-1',
  stage: 'fixed',
  concurrency: 1,
  connectionMode: 'fresh-connection',
}

interface PlannedRequesterInput {
  readonly outputUnits?: number
  readonly inputUnits?: number
  readonly latencyMilliseconds?: number
  readonly generationSpeed?: number
  readonly claimImmediately?: boolean
  readonly observedProtocol?: string
}

interface TestPlanCoordinator {
  readonly coordinator: ExecutionPlanCoordinator
  readonly prepared: PrepareExecutionPlanInput[]
  readonly statuses: ReadonlyMap<string, SimulationPlanStatus>
}

interface ExecuteBaselineWithResponseInput {
  readonly headers: Record<string, string>
  readonly body: string
  readonly streaming?: boolean
  readonly probeEndpoint?: 'gateway' | 'mimicai'
  readonly gatewayBaseUrl?: string
  readonly mimicaiBaseUrl?: string
  readonly apiKey?: string
}

function targetFor(port: number, overrides: Partial<ExecutionTarget> = {}): ExecutionTarget {
  const target: ExecutionTarget = {
    taskId: 'task-execution',
    gatewayId: 'gateway-mock',
    gatewayName: 'Mock Gateway',
    gatewayBaseUrl: `http://127.0.0.1:${port}`,
    mimicaiBaseUrl: `http://127.0.0.1:${port}`,
    apiKey: '',
    requestProtocol: 'openai-chat-completions',
    model: 'timing-model',
    prompt: null,
    requestDatasetRevisionId: null,
    requestDatasetName: null,
    responseSource: 'generated',
    responseSampleId: null,
    timingPresetId: null,
    streaming: true,
    timeoutMilliseconds: 5000,
    timing: {
      latencyMilliseconds: 90,
      generationSpeed: 100,
      latencyJitter: 0,
      generationSpeedJitter: 0,
    },
  }
  return {
    ...target,
    ...overrides,
    mimicaiBaseUrl: overrides.mimicaiBaseUrl ?? target.mimicaiBaseUrl,
  }
}

function plannedCoordinator(input: PlannedRequesterInput = {}): TestPlanCoordinator {
  const outputUnits = input.outputUnits ?? 4
  const inputUnits = input.inputUnits ?? 2
  const prepared: PrepareExecutionPlanInput[] = []
  const statuses = new Map<string, SimulationPlanStatus>()
  const coordinator: ExecutionPlanCoordinator = {
    async prepare(request) {
      prepared.push(request)
      const streaming = request.headers.accept === 'text/event-stream'
      const latencyMilliseconds = input.latencyMilliseconds ?? request.timing.latencyMilliseconds
      const generationSpeed = input.generationSpeed ?? request.timing.generationSpeed
      const generationDurationMilliseconds = outputUnits / generationSpeed * 1000
      const expectedResponseProtocol = request.responseSource === 'sample'
        ? 'openai-chat-completions'
        : null
      const createdTime = new Date().toISOString()
      const plan = createSimulationPlan({
        id: request.planId,
        taskId: request.taskId,
        requestProtocol: request.requestProtocol,
        responseSource: request.responseSource,
        expectedResponseProtocol,
        requestDatasetEntryId: request.requestDatasetEntryId ?? null,
        responseSampleId: request.responseSampleId,
        timingPresetId: request.timingPresetId,
        specificationDigest: request.specificationDigest,
        timing: {
          latencyMilliseconds,
          generationSpeed,
          generationDurationMilliseconds,
          totalDurationMilliseconds: latencyMilliseconds + generationDurationMilliseconds,
          inputUnits,
          outputUnits,
        },
        payload: {
          source: request.responseSource,
          requestProtocol: request.requestProtocol,
          streaming,
        },
        seed: request.seed,
        createdTime,
        expireTime: new Date(Date.parse(createdTime) + 60_000).toISOString(),
      })
      const claimedImmediately = input.claimImmediately ?? true
      statuses.set(request.planId, {
        state: claimedImmediately ? 'claimed' : 'prepared',
        observedProtocol: claimedImmediately
          ? input.observedProtocol ?? request.requestProtocol
          : null,
        claimedTime: claimedImmediately ? createdTime : null,
        completedTime: null,
        failureCode: null,
      })
      return {
        succeeded: true,
        plan,
        planId: request.planId,
        requestProtocol: request.requestProtocol,
        responseSource: request.responseSource,
        expectedResponseProtocol,
        timing: {
          latencyMilliseconds,
          generationSpeed,
          generationDurationMilliseconds,
          totalDurationMilliseconds: latencyMilliseconds + generationDurationMilliseconds,
          inputUnits,
          outputUnits,
        },
        expireTime: plan.expireTime,
      }
    },
    planStatus(planId) {
      return statuses.get(planId) ?? null
    },
  }
  return { coordinator, prepared, statuses }
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function xMimicaiHeaderNames(headers: Record<string, string | string[] | undefined>): string[] {
  return Object.keys(headers).filter((name) => name.toLowerCase().startsWith('x-mimicai-'))
}

interface ExpectedMimicaiControl {
  readonly taskId: string
  readonly planId: string
}

function expectMimicaiControlHeaders(headers: Record<string, string | string[] | undefined>, expected: ExpectedMimicaiControl): void {
  expect(headers[MIMICAI_TASK_ID_HEADER]).toBe(expected.taskId)
  expect(headers[MIMICAI_PLAN_ID_HEADER]).toBe(expected.planId)
  expect(
    Object.keys(headers)
      .filter((name) => name.toLowerCase().startsWith('mimicai-'))
      .sort(),
  ).toEqual([MIMICAI_PLAN_ID_HEADER, MIMICAI_TASK_ID_HEADER].sort())
}

function expectMimicaiMessageControl(path: string, body: Record<string, unknown>, expected: ExpectedMimicaiControl): void {
  const protocol = inferProtocolFromPath(path)
  if (protocol === null) throw new Error(`Unsupported test protocol path: ${path}`)
  expect(requireProtocolAdapter(protocol.id).inspectRequestControl({
    path,
    body,
    headers: {},
  })).toEqual({
    state: 'resolved',
    control: expected,
    channels: ['message'],
  })
}

async function executeBaselineWithResponse(input: ExecuteBaselineWithResponseInput) {
  const server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      response.writeHead(200, input.headers)
      response.end(input.body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const dispatcher = new Agent()

  try {
    return await executeProbeRequest({
      target: {
        taskId: 'task-execution-baseline',
        gatewayId: 'gateway-baseline-test',
        gatewayName: 'Baseline Test Gateway',
        gatewayBaseUrl: input.gatewayBaseUrl ?? `http://127.0.0.1:${port}`,
        mimicaiBaseUrl: input.mimicaiBaseUrl ?? `http://127.0.0.1:${port}`,
        apiKey: input.apiKey ?? '',
        requestProtocol: 'openai-chat-completions',
        model: 'baseline-model',
        prompt: null,
        requestDatasetRevisionId: null,
        requestDatasetName: null,
        responseSource: 'generated',
        responseSampleId: null,
        timingPresetId: null,
        streaming: input.streaming ?? false,
        timeoutMilliseconds: 3000,
        timing: {
          latencyMilliseconds: 10,
          generationSpeed: 100,
          latencyJitter: 0,
          generationSpeedJitter: 0,
        },
      },
      entries: [],
      executionId: 'execution-baseline-validation',
      requestIndex: 0,
      sampleIndex: 0,
      sampleCount: 1,
      context: EXECUTION_CONTEXT,
      probeEndpoint: input.probeEndpoint ?? 'gateway',
      signal: AbortSignal.timeout(3000),
      dispatcher,
      planCoordinator: plannedCoordinator().coordinator,
    })
  } finally {
    await dispatcher.close()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error === undefined ? resolve() : reject(error))
    })
  }
}

describe('formal request execution against immutable plans', () => {
  it('pins formal requests to the revision of the selected recorded entry', async () => {
    const receivedHeaders: Array<Record<string, string | string[] | undefined>> = []
    const receivedBodies: Array<Record<string, unknown>> = []
    const server = createServer(async (request, response) => {
      receivedHeaders.push({ ...request.headers })
      receivedBodies.push(JSON.parse((await readRequestBody(request)).toString('utf8')) as Record<string, unknown>)
      response.writeHead(200, {
        'content-type': 'application/json',
      })
      response.end(JSON.stringify({
        id: 'chatcmpl-pinned',
        object: 'chat.completion',
        model: 'timing-model',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'pong' },
          finish_reason: 'stop',
        }],
      }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()
    const plans = plannedCoordinator()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, {
          requestDatasetRevisionId: 'revision-pinned',
          requestDatasetName: 'dataset-pinned',
          streaming: false,
        }),
        entries: [{
          id: 'entry-pinned',
          datasetRevisionId: 'revision-pinned',
          datasetName: 'dataset-pinned',
          protocol: 'openai-chat-completions',
          datasetVersion: '1.0.0',
          sequence: 0,
          sessionId: null,
          request: {
            method: 'POST',
            path: '/v1/chat/completions',
            body: {
              model: 'timing-model',
              messages: [{ role: 'user', content: 'ping' }],
            },
          },
          response: { status: 200, body: {} },
          usage: null,
          timing: null,
          tags: [],
        }],
        executionId: 'execution-revision-pin',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plans.coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(receivedHeaders).toHaveLength(1)
      expectMimicaiControlHeaders(receivedHeaders[0] ?? {}, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expectMimicaiMessageControl('/v1/chat/completions', receivedBodies[0]!, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expect(xMimicaiHeaderNames(receivedHeaders[0] ?? {})).toEqual([])
      expect(receivedBodies[0]).not.toHaveProperty('metadata')
      expect(plans.prepared).toHaveLength(1)
      expect(plans.prepared[0]).toMatchObject({
        requestProtocol: 'openai-chat-completions',
        responseSource: 'generated',
        responseSampleId: null,
        requestDatasetEntryId: 'entry-pinned',
      })
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('records first content latency and the actual plan while carrying only minimal control fields', async () => {
    const receivedHeaders: Array<Record<string, string | string[] | undefined>> = []
    const receivedBodies: Array<Record<string, unknown>> = []
    const server = createServer(async (request, response) => {
      receivedHeaders.push({ ...request.headers })
      receivedBodies.push(JSON.parse((await readRequestBody(request)).toString('utf8')) as Record<string, unknown>)
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.flushHeaders()
      setTimeout(() => {
        response.write(formatSseEvents({
          event: 'response.created',
          data: JSON.stringify({
            type: 'response.created',
            response: { id: 'resp_mock', status: 'in_progress', output: [] },
          }),
        }))
      }, 20)
      setTimeout(() => {
        response.write(formatSseEvents({
          event: 'response.output_text.delta',
          data: JSON.stringify({ type: 'response.output_text.delta', delta: 'pong' }),
        }))
      }, 90)
      setTimeout(() => {
        response.write(formatSseEvents({
          event: 'response.completed',
          data: JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'resp_mock',
              status: 'completed',
              output_text: 'pong',
              output: [],
              usage: { input_tokens: 2, output_tokens: 4, total_tokens: 6 },
            },
          }),
        }))
        response.end()
      }, 120)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, {
          requestProtocol: 'openai-responses',
          timing: {
            latencyMilliseconds: 90,
            generationSpeed: 100,
            latencyJitter: 0,
            generationSpeedJitter: 0,
          },
        }),
        entries: [],
        executionId: 'execution-stream-check',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator().coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.latencyMilliseconds).not.toBeNull()
      expect(result.latencyMilliseconds!).toBeGreaterThanOrEqual(70)
      expect(result.latencyMilliseconds!).toBeLessThan(190)
      expect(result.latencySource).toBe('first_content')
      expect(result.rawUsage).toEqual({
        input_tokens: 2,
        output_tokens: 4,
        total_tokens: 6,
      })
      expect(result.outputUnits).toBe(4)
      expect(result.inputUnitsSource).toBe('reported')
      expect(result.outputUnitsSource).toBe('reported')
      expect(result.generationSpeed).toBeCloseTo(
        result.outputUnits! / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.throughputSpeed).toBeCloseTo(
        (result.inputUnits! + result.outputUnits!) / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.plan).toMatchObject({
        requestProtocol: 'openai-responses',
        source: 'generated',
        expectedResponseProtocol: null,
        responseProtocol: 'openai-responses',
        streaming: true,
        associationValid: true,
        timing: {
          latencyMilliseconds: 90,
          generationSpeed: 100,
          generationDurationMilliseconds: 40,
          totalDurationMilliseconds: 130,
          inputUnits: 2,
          outputUnits: 4,
        },
      })
      expect(result.plan?.immutablePlan.id).toBe(result.plan?.id)
      expect(verifySimulationPlan(result.plan!.immutablePlan)).toBe(true)
      expect(Object.isFrozen(result.plan?.immutablePlan)).toBe(true)
      expect(result.plan?.immutablePlan).toMatchObject({
        requestProtocol: 'openai-responses',
        responseSource: 'generated',
        expectedResponseProtocol: null,
        requestDatasetEntryId: null,
        timingPresetId: null,
      })
      expect(result.issues).toEqual([])
      expect(receivedHeaders).toHaveLength(1)
      expectMimicaiControlHeaders(receivedHeaders[0] ?? {}, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expectMimicaiMessageControl('/v1/responses', receivedBodies[0]!, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expect(xMimicaiHeaderNames(receivedHeaders[0] ?? {})).toEqual([])
      expect(receivedBodies[0]).not.toHaveProperty('metadata')
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('uses full response time as latency for non-streaming requests', async () => {
    const server = createServer((request, response) => {
      request.resume()
      setTimeout(() => {
        response.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
        })
        response.end(JSON.stringify({
          id: 'chatcmpl-mock',
          object: 'chat.completion',
          created: 1,
          model: 'timing-model',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'pong' },
            finish_reason: 'stop',
          }],
          usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 },
        }))
      }, 80)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, { streaming: false }),
        entries: [],
        executionId: 'execution-non-stream-check',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator().coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.latencySource).toBe('response_complete')
      expect(result.latencyMilliseconds).toBe(result.totalDurationMilliseconds)
      expect(result.totalDurationMilliseconds).toBeGreaterThanOrEqual(70)
      expect(result.generationDurationMilliseconds).toBeNull()
      expect(result.generationSpeed).toBeCloseTo(
        result.outputUnits! / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.throughputSpeed).toBeCloseTo(
        (result.inputUnits! + result.outputUnits!) / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.plan?.associationValid).toBe(true)
      expect(result.outputUnits).toBe(4)
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('falls back to response content estimates when a gateway zeroes usage metadata', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.write(formatSseEvents({
        data: JSON.stringify({
          candidates: [{ content: { role: 'model', parts: [{ text: 'hello' }] } }],
        }),
      }))
      setTimeout(() => {
        response.end(formatSseEvents({
          data: JSON.stringify({
            usageMetadata: {
              promptTokenCount: 0,
              candidatesTokenCount: 0,
              totalTokenCount: 0,
            },
          }),
        }))
      }, 20)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, {
          requestProtocol: 'google-gemini',
          responseSource: 'generated',
        }),
        entries: [],
        executionId: 'execution-zero-usage-check',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator().coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.inputUnits).toBeGreaterThan(0)
      expect(result.outputUnits).toBeGreaterThan(0)
      expect(result.inputUnitsSource).toBe('estimated')
      expect(result.outputUnitsSource).toBe('estimated')
      expect(result.rawUsage).toEqual({
        promptTokenCount: 0,
        candidatesTokenCount: 0,
        totalTokenCount: 0,
      })
      expect(result.generationDurationMilliseconds).toBeGreaterThanOrEqual(0)
      expect(result.generationSpeed).toBeGreaterThan(0)
      expect(result.throughputSpeed).toBeGreaterThan(0)
      expect(result.issues).toEqual([])
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('parses the client-facing response with the requested protocol after upstream protocol conversion', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.write(formatSseEvents({
        data: JSON.stringify({
          candidates: [{
            content: { role: 'model', parts: [{ text: 'converted response' }] },
          }],
        }),
      }))
      response.end(formatSseEvents({
        data: JSON.stringify({
          candidates: [{
            content: { role: 'model', parts: [] },
            finishReason: 'STOP',
          }],
          usageMetadata: {
            promptTokenCount: 25,
            candidatesTokenCount: 1_172,
            totalTokenCount: 1_197,
          },
        }),
      }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, {
          requestProtocol: 'google-gemini',
          model: 'conversion-model',
          responseSource: 'sample',
          responseSampleId: 'openai-sample',
        }),
        entries: [],
        executionId: 'execution-upstream-protocol-conversion',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator({
          inputUnits: 16_503,
          outputUnits: 1_024,
          generationSpeed: 150,
          observedProtocol: 'openai-chat-completions',
        }).coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.protocol).toBe('google-gemini')
      expect(result.plan?.responseProtocol).toBe('openai-chat-completions')
      expect(result.inputUnits).toBe(25)
      expect(result.outputUnits).toBe(1_172)
      expect(result.generationSpeed).toBeCloseTo(
        1_024 / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.throughputSpeed).toBeCloseTo(
        (16_503 + 1_024) / (result.totalDurationMilliseconds / 1000),
        10,
      )
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('does not reinterpret a non-standard downstream response as the upstream observed protocol', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.end(formatSseEvents({
        data: JSON.stringify({
          id: 'chatcmpl-wrong-downstream-protocol',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: 'wrong protocol' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 16_503, completion_tokens: 1_024, total_tokens: 17_527 },
        }),
      }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, {
          requestProtocol: 'google-gemini',
          model: 'conversion-model',
          responseSource: 'sample',
          responseSampleId: 'openai-sample',
        }),
        entries: [],
        executionId: 'execution-wrong-downstream-protocol',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator({
          inputUnits: 16_503,
          outputUnits: 1_024,
          observedProtocol: 'openai-chat-completions',
        }).coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.protocol).toBe('google-gemini')
      expect(result.plan?.responseProtocol).toBe('openai-chat-completions')
      expect(result.inputUnits).not.toBe(16_503)
      expect(result.outputUnits).not.toBe(1_024)
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: 'STREAM_CONTENT_LATENCY_FALLBACK',
          severity: 'warning',
        }),
      )
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('does not send a formal request when plan preparation fails', async () => {
    let requestCount = 0
    const server = createServer((request, response) => {
      requestCount += 1
      request.resume()
      response.writeHead(500)
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()
    const failingCoordinator: ExecutionPlanCoordinator = {
      async prepare() {
        return {
          succeeded: false,
          status: 404,
          code: 'NO_MATCHING_ENTRY',
          message: '没有匹配的录制条目',
        }
      },
      planStatus() {
        return null
      },
    }

    try {
      const result = await executeFormalRequest({
        target: targetFor(port),
        entries: [],
        executionId: 'execution-plan-failure',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: failingCoordinator,
      })

      expect(requestCount).toBe(0)
      expect(result).toMatchObject({
        succeeded: false,
        latencyMilliseconds: null,
        plan: null,
        errorCode: 'PLAN_PREPARE_FAILED',
      })
      expect(result.issues).toEqual([
        expect.objectContaining({ code: 'PLAN_PREPARE_FAILED', severity: 'error' }),
      ])
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('does not send a formal request when the prepared plan fails integrity verification', async () => {
    let requestCount = 0
    const server = createServer((request, response) => {
      requestCount += 1
      request.resume()
      response.writeHead(500)
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()
    const validCoordinator = plannedCoordinator().coordinator
    const tamperedCoordinator: ExecutionPlanCoordinator = {
      async prepare(request) {
        const result = await validCoordinator.prepare(request)
        if (!result.succeeded) return result
        return {
          ...result,
          plan: {
            ...result.plan,
            timing: {
              ...result.plan.timing,
              latencyMilliseconds: result.plan.timing.latencyMilliseconds + 1,
            },
          },
        }
      },
      planStatus(planId) {
        return validCoordinator.planStatus(planId)
      },
    }

    try {
      const result = await executeFormalRequest({
        target: targetFor(port),
        entries: [],
        executionId: 'execution-plan-integrity',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: tamperedCoordinator,
      })

      expect(requestCount).toBe(0)
      expect(result).toMatchObject({
        succeeded: false,
        latencyMilliseconds: null,
        plan: null,
        errorCode: 'PLAN_INTEGRITY_INVALID',
      })
      expect(result.issues).toEqual([
        expect.objectContaining({ code: 'PLAN_INTEGRITY_INVALID', severity: 'error' }),
      ])
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('calculates speed from total duration even when a single streaming chunk is returned', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.end(formatSseEvents({
        data: JSON.stringify({
          id: 'chatcmpl-diagnostic-headers',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: 'pong' }, finish_reason: 'stop' }],
        }),
      }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port),
        entries: [],
        executionId: 'execution-plan-diagnostic-headers',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator({ outputUnits: 1 }).coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.plan?.associationValid).toBe(true)
      expect(result.issues).toEqual([])
      expect(result.generationDurationMilliseconds).toBeGreaterThanOrEqual(0)
      expect(result.generationSpeed).toBeCloseTo(
        result.outputUnits! / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.throughputSpeed).toBeCloseTo(
        (result.inputUnits! + result.outputUnits!) / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.details).toMatchObject({
        planAssociationValid: true,
        planRegistryState: 'claimed',
        chunkCount: 1,
      })
      expect(result.details).not.toHaveProperty('planDiagnosticResponseHeader')
      expect(result.details).not.toHaveProperty('planDiagnosticResponseId')
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('calculates speed from total duration across a very short multi-chunk generation phase', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
      })
      response.write(formatSseEvents({
        event: 'response.output_text.delta',
        data: JSON.stringify({ type: 'response.output_text.delta', delta: 'pong' }),
      }))
      setTimeout(() => {
        response.end(formatSseEvents({
          event: 'response.completed',
          data: JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'resp_buffered',
              status: 'completed',
              output_text: 'pong',
              output: [],
              usage: { input_tokens: 100, output_tokens: 1024, total_tokens: 1124 },
            },
          }),
        }))
      }, 5)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port, { requestProtocol: 'openai-responses' }),
        entries: [],
        executionId: 'execution-multi-chunk-buffered',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator({
          inputUnits: 100,
          outputUnits: 1024,
          generationSpeed: 150,
        }).coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.issues).toEqual([])
      expect(result.generationDurationMilliseconds).toBeGreaterThanOrEqual(0)
      expect(result.generationSpeed).toBeCloseTo(
        result.outputUnits! / (result.totalDurationMilliseconds / 1000),
        10,
      )
      expect(result.throughputSpeed).toBeCloseTo(
        (result.inputUnits! + result.outputUnits!) / (result.totalDurationMilliseconds / 1000),
        10,
      )
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('rejects a prepared plan even when the target response claims that it was planned', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'x-mimicai-planned': '1',
        'x-mimicai-plan-id': 'forged-by-target',
      })
      response.end(formatSseEvents({
        data: JSON.stringify({
          id: 'chatcmpl-unclaimed',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: 'pong' }, finish_reason: 'stop' }],
        }),
      }))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeFormalRequest({
        target: targetFor(port),
        entries: [],
        executionId: 'execution-plan-unclaimed',
        index: 0,
        requestKey: 'formal:0',
        context: EXECUTION_CONTEXT,
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator({
          outputUnits: 1,
          claimImmediately: false,
        }).coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(result.plan?.associationValid).toBe(false)
      expect(result.issues).toEqual([
        expect.objectContaining({ code: 'PLAN_ASSOCIATION_INVALID', severity: 'error' }),
      ])
      expect(result.details).toMatchObject({
        planAssociationValid: false,
        planRegistryState: 'prepared',
        planRegistryClaimedTime: null,
      })
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })
})

describe('executeProbeRequest response validation', () => {
  it('accepts a response only when content type and protocol body are valid', async () => {
    const result = await executeBaselineWithResponse({
      headers: {
        'content-type': 'application/json; charset=utf-8',
      },
      body: VALID_PROBE_BODY,
    })

    expect(result.succeeded).toBe(true)
    expect(result.errorCode).toBeNull()
    expect(result.responseBytes).toBeGreaterThan(0)
    expect(result.details.probeValidationIssues).toEqual([])
    expect(result.details).not.toHaveProperty('probeResponseHeader')
  })

  it('validates streaming responses using the SSE content type and protocol body', async () => {
    const result = await executeBaselineWithResponse({
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
      },
      body: VALID_PROBE_STREAM,
      streaming: true,
    })

    expect(result.succeeded).toBe(true)
    expect(result.errorCode).toBeNull()
    expect(result.details.probeValidationIssues).toEqual([])
  })

  it('rejects a successful HTTP response with an invalid content type and body', async () => {
    const result = await executeBaselineWithResponse({
      headers: { 'content-type': 'text/plain' },
      body: 'not a protocol response',
    })

    expect(result.succeeded).toBe(false)
    expect(result.statusCode).toBe(200)
    expect(result.errorCode).toBe('PROBE_CONTENT_TYPE_INVALID')
    expect(result.details.probeValidationIssues).toEqual([
      'PROBE_CONTENT_TYPE_INVALID',
      'PROBE_BODY_INVALID',
    ])
  })

  it('sends the gateway comparison probe through the gateway credential and normalized path', async () => {
    const received: Array<{
      readonly url: string
      readonly authorization: string | string[] | undefined
      readonly headers: Record<string, string | string[] | undefined>
      readonly body: Record<string, unknown>
    }> = []
    const server = createServer(async (request, response) => {
      received.push({
        url: request.url ?? '',
        authorization: request.headers.authorization,
        headers: { ...request.headers },
        body: JSON.parse((await readRequestBody(request)).toString('utf8')) as Record<string, unknown>,
      })
      response.writeHead(200, {
        'content-type': 'application/json',
      })
      response.end(VALID_PROBE_BODY)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeProbeRequest({
        target: targetFor(port, {
          gatewayBaseUrl: `http://127.0.0.1:${port}/v1`,
          mimicaiBaseUrl: 'http://127.0.0.1:9',
          apiKey: 'sk-gateway-only',
          streaming: false,
        }),
        entries: [],
        executionId: 'execution-gateway-probe',
        requestIndex: 0,
        sampleIndex: 0,
        sampleCount: 1,
        context: EXECUTION_CONTEXT,
        probeEndpoint: 'gateway',
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator().coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(received).toHaveLength(1)
      expect(received[0]).toMatchObject({
        url: '/v1/chat/completions',
        authorization: 'Bearer sk-gateway-only',
      })
      expectMimicaiControlHeaders(received[0]?.headers ?? {}, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expectMimicaiMessageControl(received[0]!.url, received[0]!.body, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expect(xMimicaiHeaderNames(received[0]?.headers ?? {})).toEqual([])
      expect(received[0]?.body).not.toHaveProperty('metadata')
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })

  it('sends the direct comparison probe to MimicAI without the gateway credential', async () => {
    const received: Array<{
      readonly url: string
      readonly authorization: string | string[] | undefined
      readonly headers: Record<string, string | string[] | undefined>
      readonly body: Record<string, unknown>
    }> = []
    const server = createServer(async (request, response) => {
      received.push({
        url: request.url ?? '',
        authorization: request.headers.authorization,
        headers: { ...request.headers },
        body: JSON.parse((await readRequestBody(request)).toString('utf8')) as Record<string, unknown>,
      })
      response.writeHead(200, {
        'content-type': 'application/json',
      })
      response.end(VALID_PROBE_BODY)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    const dispatcher = new Agent()

    try {
      const result = await executeProbeRequest({
        target: targetFor(port, {
          gatewayBaseUrl: 'http://127.0.0.1:9',
          mimicaiBaseUrl: `http://127.0.0.1:${port}/v1`,
          apiKey: 'sk-gateway-only',
          streaming: false,
        }),
        entries: [],
        executionId: 'execution-mimicai-probe',
        requestIndex: 0,
        sampleIndex: 0,
        sampleCount: 1,
        context: EXECUTION_CONTEXT,
        probeEndpoint: 'mimicai',
        signal: AbortSignal.timeout(3000),
        dispatcher,
        planCoordinator: plannedCoordinator().coordinator,
      })

      expect(result.succeeded).toBe(true)
      expect(received).toHaveLength(1)
      expect(received[0]).toMatchObject({
        url: '/v1/chat/completions',
        authorization: undefined,
      })
      expectMimicaiControlHeaders(received[0]?.headers ?? {}, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expectMimicaiMessageControl(received[0]!.url, received[0]!.body, {
        taskId: 'task-execution',
        planId: result.plan!.id,
      })
      expect(xMimicaiHeaderNames(received[0]?.headers ?? {})).toEqual([])
      expect(received[0]?.body).not.toHaveProperty('metadata')
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })
})
