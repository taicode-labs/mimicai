import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { formatSseEvents } from '@helpers/sse'
import { executeBaselineRequest, executeFormalRequest } from '@modules/execution'
import { Agent } from 'undici'
import { describe, expect, it } from 'vitest'

import { simulatedLatencyMs } from '../modules/execution'

const VALID_BASELINE_BODY = JSON.stringify({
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

const VALID_BASELINE_STREAM = [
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

async function executeBaselineWithResponse(input: {
  readonly headers: Record<string, string>
  readonly body: string
  readonly streaming?: boolean
}) {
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
    return await executeBaselineRequest({
      target: {
        gatewayId: 'gateway-baseline-test',
        gatewayName: 'Baseline Test Gateway',
        gatewayBaseUrl: `http://127.0.0.1:${port}`,
        apiKey: '',
        protocol: 'openai-chat',
        model: 'baseline-model',
        prompt: null,
        cassetteId: null,
        streaming: input.streaming ?? false,
        timeoutMs: 3000,
        expectedLatencyMs: 10,
        expectedLatencyJitter: 0,
        expectedGenerationSpeed: 100,
        expectedGenerationSpeedJitter: 0,
      },
      entries: [],
      executionId: 'execution-baseline-validation',
      signal: AbortSignal.timeout(3000),
      dispatcher,
    })
  } finally {
    await dispatcher.close()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error === undefined ? resolve() : reject(error))
    })
  }
}

describe('simulatedLatencyMs', () => {
  it('uses only the expected first-token latency for streaming responses', () => {
    expect(simulatedLatencyMs({
      streaming: true,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputUnits: 100,
    })).toBe(40)
  })

  it('includes simulated generation time for non-streaming responses', () => {
    expect(simulatedLatencyMs({
      streaming: false,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputUnits: 100,
    })).toBe(5040)
  })

  it('falls back to the expected latency when usage is unavailable', () => {
    expect(simulatedLatencyMs({
      streaming: false,
      expectedLatencyMs: 40,
      expectedGenerationSpeed: 20,
      outputUnits: null,
    })).toBe(40)
  })

  it('measures the first token event instead of earlier metadata chunks', async () => {
    const server = createServer((request, response) => {
      request.resume()
      response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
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
        target: {
          gatewayId: 'gateway-mock',
          gatewayName: 'Mock Responses Gateway',
          gatewayBaseUrl: `http://127.0.0.1:${port}`,
          apiKey: '',
          protocol: 'openai-responses',
          model: 'timing-model',
          prompt: null,
          cassetteId: null,
          streaming: true,
          timeoutMs: 5000,
          expectedLatencyMs: 90,
          expectedLatencyJitter: 0,
          expectedGenerationSpeed: 100,
          expectedGenerationSpeedJitter: 0,
        },
        entries: [],
        executionId: 'execution-ttft-check',
        index: 0,
        baselineLatencyMs: null,
        signal: AbortSignal.timeout(3000),
        dispatcher,
      })

      expect(result.ok).toBe(true)
      expect(result.latencyMs).not.toBeNull()
      expect(result.latencyMs!).toBeGreaterThanOrEqual(70)
      expect(result.latencyMs!).toBeLessThan(190)
      expect(result.details.latencySource).toBe('first_unit')
      expect(result.outputUnits).toBe(4)
    } finally {
      await dispatcher.close()
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error === undefined ? resolve() : reject(error))
      })
    }
  })
})

describe('executeBaselineRequest response validation', () => {
  it('accepts a response only when the baseline header, content type, and body are valid', async () => {
    const result = await executeBaselineWithResponse({
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-mimicai-baseline': '1',
      },
      body: VALID_BASELINE_BODY,
    })

    expect(result.ok).toBe(true)
    expect(result.errorCode).toBeNull()
    expect(result.responseBytes).toBeGreaterThan(0)
    expect(result.details.baselineValidationIssues).toEqual([])
    expect(result.details.baselineResponseHeader).toBe('1')
  })

  it('validates streaming responses using the SSE content type and protocol body', async () => {
    const result = await executeBaselineWithResponse({
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'x-mimicai-baseline': '1',
      },
      body: VALID_BASELINE_STREAM,
      streaming: true,
    })

    expect(result.ok).toBe(true)
    expect(result.errorCode).toBeNull()
    expect(result.details.baselineValidationIssues).toEqual([])
  })

  it('rejects a successful HTTP response with missing headers and an invalid body', async () => {
    const result = await executeBaselineWithResponse({
      headers: { 'content-type': 'text/plain' },
      body: 'not a protocol response',
    })

    expect(result.ok).toBe(false)
    expect(result.statusCode).toBe(200)
    expect(result.errorCode).toBe('BASELINE_HEADER_INVALID')
    expect(result.details.baselineValidationIssues).toEqual([
      'BASELINE_HEADER_INVALID',
      'BASELINE_CONTENT_TYPE_INVALID',
      'BASELINE_BODY_INVALID',
    ])
  })
})
