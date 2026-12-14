import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

function startTargetServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer((request, response) => {
    if (request.url === '/nop' || request.url === '/v1/nop') {
      response.writeHead(204, { 'x-mimicai-nop': '1' })
      response.end()
      return
    }

    setTimeout(() => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify({ id: 'chatcmpl-target', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'hello' } }] })}\n\n`)
      response.write(`data: ${JSON.stringify({ id: 'chatcmpl-target', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 2, completion_tokens: 4, total_tokens: 6 } })}\n\n`)
      response.end('data: [DONE]\n\n')
    }, 20)
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

describe('test task baseline', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>
  let target: Awaited<ReturnType<typeof startTargetServer>>

  beforeAll(async () => {
    testApp = await createTestApp()
    target = await startTargetServer()
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await target.close()
    await testApp.app.close()
  })

  it('stores nop baseline and gateway overhead in the report', async () => {
    const created = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'baseline-check',
        targetBaseUrl: target.url,
        model: 'mimicai-test',
        expectedTtftMs: 30,
        expectedTps: 40,
        concurrency: 1,
        totalRequests: 3,
        warmupRequests: 0,
        baselineRequests: 2,
        nopPath: '/nop',
      },
    })
    expect(created.statusCode).toBe(200)
    const task = created.json<{ data: { id: string; nopPath: string; baselineRequests: number } }>().data
    expect(task.nopPath).toBe('/nop')
    expect(task.baselineRequests).toBe(2)

    const run = await testApp.app.inject({ method: 'POST', url: '/test/task/run', payload: { taskId: task.id } })
    const runId = run.json<{ data: { runId: string } }>().data.runId

    let detail: { data: { status: string; summary: Record<string, unknown> | null } } | null = null
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await testApp.app.inject({ method: 'POST', url: '/test/run/get', payload: { runId } })
      const current = response.json<{ data: { status: string; summary: Record<string, unknown> | null } }>()
      detail = current
      if (current.data.status !== 'Pending' && current.data.status !== 'Running') break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    expect(detail).not.toBeNull()
    if (detail === null) throw new Error('run detail missing')
    expect(detail.data.status).toBe('Success')
    expect(detail.data.summary?.baselineP50Ms).not.toBeNull()
    expect(detail.data.summary?.baselineErrorRate).toBe(0)
    expect(detail.data.summary?.gatewayOverheadP50Ms).not.toBeNull()
  })
})
