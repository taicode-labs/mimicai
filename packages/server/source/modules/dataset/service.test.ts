import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

import { resolveDataDirectory } from '@modules/dataset/data-directory'
import { createDatasetService } from '@modules/dataset/service'
import { createTestApp } from '@root/server.test-support'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

describe('dataset management', () => {
  let testApp: Awaited<ReturnType<typeof createTestApp>>

  beforeAll(async () => {
    testApp = await createTestApp()
  })

  beforeEach(async () => {
    await testApp.reset()
  })

  afterAll(async () => {
    await testApp.app.close()
  })

  it('lists protocol-aware built-in datasets from the repository index', async () => {
    const response = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    expect(response.statusCode).toBe(200)

    const body = response.json<{
      data: {
        total: number
        list: Array<{
          name: string
          source: string
          installed: boolean
          protocol: string
          version: string
          sha256: string
          requestPath: string | null
          requestBytes: number
          responseBytes: number
          loadShape: {
            entryCount: number
            responseModes: {
              streaming: number
              nonStreaming: number
            }
            requestBytes: {
              sampleCount: number
              min: number | null
              max: number | null
              average: number | null
            }
            inputUnits: {
              sampleCount: number
            }
            outputUnits: {
              sampleCount: number
            }
            streamEvents: {
              sampleCount: number
            }
          } | null
        }>
      }
    }>()
    expect(body.data.total).toBe(body.data.list.length)
    expect(body.data.list).toHaveLength(32)
    expect(body.data.list.map((item) => item.name)).toContain('openai-chat-completions-demo')
    expect(body.data.list.map((item) => item.name)).toEqual(expect.arrayContaining([
      'openai-responses-demo',
      'anthropic-messages-demo',
      'google-gemini-demo',
      'openai-chat-completions-tiny',
      'openai-chat-completions-prompt-32k',
      'openai-chat-completions-output-1k',
      'openai-chat-completions-balanced',
      'openai-chat-completions-heavy',
      'openai-chat-completions-agent-cache',
      'openai-chat-completions-agent-heavy',
      'openai-responses-heavy',
      'openai-responses-agent-cache',
      'openai-responses-agent-heavy',
      'anthropic-messages-heavy',
      'anthropic-messages-agent-cache',
      'anthropic-messages-agent-heavy',
      'google-gemini-heavy',
      'google-gemini-agent-cache',
      'google-gemini-agent-heavy',
    ]))
    const protocols = await testApp.app.inject({ method: 'POST', url: '/protocol/list', payload: {} })
    expect(protocols.statusCode).toBe(200)
    expect(protocols.json<{ data: { total: number; list: Array<{ id: string }> } }>().data).toMatchObject({
      total: 4,
    })
    expect(protocols.json<{ data: { list: Array<{ id: string }> } }>().data.list.map((item) => item.id)).toEqual([
      'openai-chat-completions',
      'openai-responses',
      'anthropic-messages',
      'google-gemini',
    ])

    const source = await testApp.app.inject({ method: 'POST', url: '/dataset/source/get', payload: {} })
    expect(source.statusCode).toBe(200)
    expect(source.json<{ data: { officialConfigured: boolean } }>().data.officialConfigured).toBe(false)

    expect(body.data.list.every((item) => item.source === 'builtin')).toBe(true)
    expect(body.data.list.every((item) => item.protocol !== '')).toBe(true)
    expect(body.data.list.filter((item) => item.name.endsWith('-demo')).every(
      (item) => item.version === '1.0.0',
    )).toBe(true)
    expect(body.data.list.filter((item) => !item.name.endsWith('-demo')).every(
      (item) => item.version === '1.1.0',
    )).toBe(true)
    expect(body.data.list.every((item) => /^[a-f0-9]{64}$/.test(item.sha256))).toBe(true)
    expect(body.data.list.every((item) => item.requestPath !== null)).toBe(true)
    expect(body.data.list.every((item) => item.requestBytes > 0 && item.responseBytes > 0)).toBe(true)
    expect(body.data.list.every((item) => item.loadShape !== null)).toBe(true)
    const streamingLoadShape = body.data.list.find(
      (item) => (item.loadShape?.responseModes.streaming ?? 0) > 0,
    )?.loadShape
    expect(streamingLoadShape).not.toBeNull()
    expect(streamingLoadShape?.entryCount).toBeGreaterThan(0)
    expect(streamingLoadShape?.requestBytes.sampleCount).toBe(streamingLoadShape?.entryCount)
    expect(streamingLoadShape?.requestBytes.average).toBeGreaterThan(0)
    expect(streamingLoadShape?.inputUnits.sampleCount).toBeGreaterThan(0)
    expect(streamingLoadShape?.outputUnits.sampleCount).toBeGreaterThan(0)
    expect(streamingLoadShape?.streamEvents.sampleCount).toBe(
      streamingLoadShape?.responseModes.streaming,
    )

    for (const protocol of ['openai-chat-completions', 'openai-responses', 'anthropic-messages', 'google-gemini']) {
      const tiny = body.data.list.find((item) => item.name === `${protocol}-tiny`)
      const prompt = body.data.list.find((item) => item.name === `${protocol}-prompt-32k`)
      const output = body.data.list.find((item) => item.name === `${protocol}-output-1k`)
      const heavy = body.data.list.find((item) => item.name === `${protocol}-heavy`)
      const agentCache = body.data.list.find((item) => item.name === `${protocol}-agent-cache`)
      const agentHeavy = body.data.list.find((item) => item.name === `${protocol}-agent-heavy`)
      expect(tiny?.requestBytes).toBeLessThan(1024)
      expect(prompt?.requestBytes).toBeGreaterThan(32 * 1024)
      expect(output?.responseBytes).toBeGreaterThan(4000)
      expect(output?.requestBytes).toBeGreaterThan(16 * 1024)
      expect(heavy?.requestBytes).toBeGreaterThan(256 * 1024)
      expect(heavy?.responseBytes).toBeGreaterThan(output?.responseBytes ?? 0)
      expect(agentCache?.requestBytes).toBeGreaterThan(400 * 1024)
      expect(agentCache?.responseBytes).toBeGreaterThan(24 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(750 * 1024)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(90 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(agentCache?.requestBytes ?? 0)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(agentCache?.responseBytes ?? 0)
    }
  })

  it('keeps bundled entries when the official catalog reuses a version with different content', async () => {
    const install = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install/openai-chat-completions-demo',
      payload: { replace: true },
    })
    expect(install.statusCode).toBe(200)

    const dataDir = await resolveDataDirectory('data')
    const localCatalog = JSON.parse(
      await readFile(join(dataDir, 'index.json'), 'utf8'),
    ) as {
      datasets: Array<Record<string, unknown>>
    }
    const oldOfficialCatalog = {
      ...localCatalog,
      datasets: localCatalog.datasets.map((entry) => {
        const withoutLoadShape = { ...entry }
        delete withoutLoadShape.loadShape
        return {
          ...withoutLoadShape,
          sha256: '0'.repeat(64),
        }
      }),
    }
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(oldOfficialCatalog))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

    try {
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('preview server has no TCP address')
      const service = createDatasetService(
        testApp.services.datasetRevision,
        `http://127.0.0.1:${address.port}/index.json`,
      )
      await service.refresh()
      const datasets = await service.list()
      expect(datasets).toHaveLength(32)
      expect(datasets.every((dataset) => dataset.loadShape !== null)).toBe(true)
      expect(datasets.every((dataset) => dataset.source === 'builtin')).toBe(true)
      expect(datasets.every((dataset) => dataset.sha256 !== '0'.repeat(64))).toBe(true)
      expect(datasets.find((dataset) => dataset.name === 'openai-chat-completions-demo')).toMatchObject({
        installed: true,
        updateAvailable: false,
      })
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve()
          else reject(error)
        })
      })
    }
  })

  it('does not block dataset list or source status on an unresponsive official catalog', async () => {
    let resolveFetch: (response: Response) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => {
        resolveFetch = resolve
      })),
    )
    try {
      const service = createDatasetService(
        testApp.services.datasetRevision,
        'https://example.com/index.json',
      )
      const started = performance.now()
      const datasets = await service.list()
      const source = await service.source()
      expect(performance.now() - started).toBeLessThan(500)
      expect(datasets.length).toBeGreaterThan(0)
      expect(datasets.every((dataset) => dataset.source === 'builtin')).toBe(true)
      expect(source).toMatchObject({
        officialConfigured: true,
        remoteFetchedTime: null,
        remoteError: null,
      })
      resolveFetch(new Response('{}', { status: 500 }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports a readable timeout when the official catalog cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(
        Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }),
      ),
    )
    try {
      const service = createDatasetService(
        testApp.services.datasetRevision,
        'https://example.com/index.json',
      )
      await expect(service.refresh()).resolves.toMatchObject({
        officialConfigured: true,
        count: 0,
        fetchedTime: null,
        error: '连接 example.com 超时（15 秒）',
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('retries the official catalog after a transient background refresh failure', async () => {
    vi.useFakeTimers()
    let calls = 0
    const fetchMock = vi.fn(async () => {
      calls += 1
      if (calls === 1) throw new Error('temporary network failure')
      return new Response(JSON.stringify({
        schemaVersion: 1,
        version: '1.0.0',
        datasets: [],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      const service = createDatasetService(
        testApp.services.datasetRevision,
        'https://example.com/index.json',
      )
      const failed = await service.refresh()
      expect(failed.error).toBe('temporary network failure')

      await service.list()
      expect(fetchMock).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(29_999)
      await service.list()
      expect(fetchMock).toHaveBeenCalledTimes(1)

      vi.advanceTimersByTime(1)
      await service.list()
      await service.refresh()
      expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2)
      await expect(service.source()).resolves.toMatchObject({
        officialConfigured: true,
        remoteError: null,
      })
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('installs every protocol dataset and preserves version plus checksum', async () => {
    for (const id of ['openai-chat-completions-demo', 'openai-responses-demo', 'anthropic-messages-demo', 'google-gemini-demo']) {
      const install = await testApp.app.inject({
        method: 'POST',
        url: `/dataset/install/${id}`,
        payload: { replace: true },
      })
      expect(install.statusCode).toBe(200)
    }

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{
      data: {
        list: Array<{
          name: string
          installed: boolean
          installedVersion: string | null
          installedSha256: string | null
          protocol: string
        }>
      }
    }>()
    const demo = body.data.list.find((item) => item.name === 'google-gemini-demo')
    expect(demo?.installed).toBe(true)
    expect(demo?.installedVersion).toBe('1.0.0')
    expect(demo?.protocol).toBe('google-gemini')
    expect(demo?.installedSha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('uploads protocol metadata and lists the installed upload as a dataset', async () => {
    const upload = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: '  custom-responses  ',
        description: '自定义 Responses 数据',
        protocol: 'openai-responses',
        version: '2.1.0',
        entries: [{
          request: {
            method: 'POST',
            path: '/v1/responses',
            body: { model: 'custom-model', input: 'ping' },
          },
          response: {
            status: 200,
            body: { id: 'resp_custom', output_text: 'pong' },
          },
        }],
      },
    })
    expect(upload.statusCode).toBe(200)
    expect(upload.json<{ data: { datasetName: string; entryCount: number } }>().data).toMatchObject({
      datasetName: 'custom-responses',
      entryCount: 1,
    })

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{
      data: {
        list: Array<{
          name: string
          source: string
          installed: boolean
          protocol: string
          version: string
          installedVersion: string | null
          sha256: string
          updateAvailable: boolean
        }>
      }
    }>()
    const custom = body.data.list.find((item) => item.name === 'custom-responses')
    expect(custom).toMatchObject({
      source: 'upload',
      installed: true,
      protocol: 'openai-responses',
      version: '2.1.0',
      installedVersion: '2.1.0',
      updateAvailable: false,
    })
    expect(custom?.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('infers a protocol for an uploaded entry array and rejects invalid versions', async () => {
    const inferred = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'inferred-anthropic',
        entries: [{
          request: { method: 'POST', path: '/v1/messages', body: { model: 'claude-test', messages: [] } },
          response: { status: 200, body: { id: 'msg_test', content: [] } },
        }],
      },
    })
    expect(inferred.statusCode).toBe(200)
    expect(inferred.json<{ data: { protocol: string; version: string } }>().data).toMatchObject({
      protocol: 'anthropic-messages',
      version: '1.0.0',
    })

    const invalid = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'invalid-version',
        version: 'latest',
        entries: [{ request: { path: '/v1/chat/completions', body: {} }, response: { body: {} } }],
      },
    })
    expect(invalid.statusCode).toBe(400)
  })

  it('rejects protocols and paths that are not registered in code', async () => {
    const unsupported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'unsupported-upload',
        protocol: 'acme-completion',
        entries: [{
          request: { method: 'POST', path: '/v2/acme/complete', body: {} },
          response: { status: 200, body: { ok: true } },
        }],
      },
    })
    expect(unsupported.statusCode).toBe(400)
    expect(unsupported.json<{ status: string }>().status).toBe('UNSUPPORTED_PROTOCOL')

    const unknownPath = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: 'unknown-path-upload',
        entries: [{
          request: { method: 'POST', path: '/v2/acme/complete', body: {} },
          response: { status: 200, body: { ok: true } },
        }],
      },
    })
    expect(unknownPath.statusCode).toBe(400)
    expect(unknownPath.json<{ status: string }>().status).toBe('PROTOCOL_REQUIRED')

    const importUnsupported = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        datasetName: 'unsupported-import',
        protocol: 'acme-completion',
        entries: [{
          request: { method: 'POST', path: '/v1/chat/completions', body: {} },
          response: { status: 200, body: {} },
        }],
      },
    })
    expect(importUnsupported.statusCode).toBe(400)
    expect(importUnsupported.json<{ status: string }>().status).toBe('UNSUPPORTED_PROTOCOL')
  })

  it('returns client errors for malformed nested dataset entries', async () => {
    const invalidEntries = [
      [{
        request: {
          method: 'POST',
          path: '/v1/chat/completions',
        },
        response: { status: 200, body: {} },
      }],
      [{
        request: {
          method: 'POST',
          path: '/v1/chat/completions',
          body: { model: 'mimicai-test' },
        },
        response: {
          status: 200,
          stream: [{ data: 123 }],
        },
      }],
    ]

    for (const [index, entries] of invalidEntries.entries()) {
      for (const [url, prefix] of [
        ['/dataset/upload', `invalid-dataset-${index}`],
        ['/dataset/revision/import', `invalid-dataset-revision-${index}`],
      ] as const) {
        const response = await testApp.app.inject({
          method: 'POST',
          url,
          payload: {
            ...(url === '/dataset/upload' ? { name: prefix } : { datasetName: prefix }),
            protocol: 'openai-chat-completions',
            entries,
          },
        })
        expect(response.statusCode).toBe(400)
        expect(response.json<{ status: string }>().status).toBe('INVALID_DATASET_ENTRY')
      }
    }

    const blankName = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/upload',
      payload: {
        name: '   ',
        entries: [{
          request: { method: 'POST', path: '/v1/chat/completions', body: {} },
          response: { status: 200, body: {} },
        }],
      },
    })
    expect(blankName.statusCode).toBe(400)
  })

  it('exposes dataset revision stats and entry detail as independent get resources', async () => {
    const statsBefore = await testApp.app.inject({ method: 'POST', url: '/dataset/revision/stats/get', payload: {} })
    expect(statsBefore.statusCode).toBe(200)
    const before = statsBefore.json<{
      data: { datasets: number; revisions: number; entries: number; sessions: number }
    }>().data

    const save = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: {
        datasetName: 'entry-detail-api',
        protocol: 'openai-chat-completions',
        replace: true,
        entries: [{
          request: {
            method: 'POST',
            path: '/v1/chat/completions',
            body: { model: 'entry-detail-model', messages: [{ role: 'user', content: 'ping' }] },
          },
          response: { status: 200, body: { id: 'chatcmpl-entry-detail' } },
          usage: { inputUnits: 3, outputUnits: 5 },
        }],
      },
    })
    expect(save.statusCode).toBe(200)
    const datasetRevisionId = save.json<{ data: { id: string } }>().data.id

    const stats = await testApp.app.inject({ method: 'POST', url: '/dataset/revision/stats/get', payload: {} })
    expect(stats.statusCode).toBe(200)
    const after = stats.json<{
      data: { datasets: number; revisions: number; entries: number; sessions: number }
    }>().data
    expect(after.datasets).toBe(before.datasets + 1)
    expect(after.revisions).toBe(before.revisions + 1)
    expect(after.entries).toBe(before.entries + 1)
    expect(after.sessions).toBe(before.sessions + 1)

    const entries = await testApp.app.inject({
      method: 'POST',
      url: `/dataset/revision/entry/query/${datasetRevisionId}`,
      payload: { filter: {}, paging: { index: 1, size: 10 } },
    })
    expect(entries.statusCode).toBe(200)
    const entryId = entries.json<{ data: { list: Array<{ id: string }> } }>().data.list[0]?.id
    expect(entryId).toBeTypeOf('string')

    const detail = await testApp.app.inject({
      method: 'POST',
      url: `/dataset/revision/entry/get/${String(entryId)}`,
      payload: {},
    })
    expect(detail.statusCode).toBe(200)
    const data = detail.json<{ data: Record<string, unknown> }>().data
    expect(data).toMatchObject({
      id: entryId,
      datasetRevisionId,
      datasetName: 'entry-detail-api',
      datasetVersion: '1.0.0',
      protocol: 'openai-chat-completions',
      usage: { inputUnits: 3, outputUnits: 5, totalUnits: 8 },
    })
    expect(data.entry).toBeUndefined()
  })

  it('publishes immutable dataset revisions while keeping task references pinned', async () => {
    const payload = (version: string, content: string) => ({
      datasetName: 'versioned-chat',
      description: `version ${version}`,
      protocol: 'openai-chat-completions',
      version,
      entries: [{
        request: {
          method: 'POST',
          path: '/v1/chat/completions',
          body: {
            model: 'versioned-model',
            messages: [{ role: 'user', content: 'ping' }],
          },
        },
        response: {
          status: 200,
          body: {
            id: `chatcmpl-${version}`,
            object: 'chat.completion',
            model: 'versioned-model',
            choices: [{
              index: 0,
              message: { role: 'assistant', content },
              finish_reason: 'stop',
            }],
          },
        },
      }],
    })

    const first = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: payload('1.0.0', 'first-revision'),
    })
    expect(first.statusCode).toBe(200)
    const firstRevisionId = first.json<{ data: { id: string } }>().data.id

    const idempotent = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: payload('1.0.0', 'first-revision'),
    })
    expect(idempotent.statusCode).toBe(200)
    expect(idempotent.json<{ data: { id: string } }>().data.id).toBe(firstRevisionId)

    const conflicting = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: { ...payload('1.0.0', 'changed-without-version'), replace: true },
    })
    expect(conflicting.statusCode).toBe(400)
    expect(conflicting.json<{ status: string }>().status).toBe('DATASET_REVISION_CONFLICT')

    const endpoint = await testApp.stores.database.gatewayEndpoint.findFirstOrThrow({
      where: { gatewayId: 'system-mimicai', protocol: 'openai-chat-completions' },
    })
    const task = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'pinned revision task',
        testSpecification: {
          gatewayEndpointId: endpoint.id,
          requestDatasetRevisionId: firstRevisionId,
          responseSource: 'generated',
          requestConfiguration: { model: 'versioned-model' },
        },
      },
    })
    expect(task.statusCode).toBe(200)

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/import',
      payload: { ...payload('2.0.0', 'second-revision'), replace: true },
    })
    expect(second.statusCode).toBe(200)
    const secondRevisionId = second.json<{ data: { id: string } }>().data.id
    expect(secondRevisionId).not.toBe(firstRevisionId)

    const oldEntry = await testApp.stores.database.datasetEntry.findFirstOrThrow({
      where: { revisionId: firstRevisionId },
      include: { response: true },
    })
    expect(oldEntry.response?.body).toMatchObject({
      id: 'chatcmpl-1.0.0',
      choices: [{ message: { content: 'first-revision' } }],
    })
    const pinned = testApp.services.datasetRevision.entriesOfDatasetRevisionId(firstRevisionId)
    expect(pinned).toHaveLength(1)
    expect(pinned[0]?.response.body).toMatchObject({
      id: 'chatcmpl-1.0.0',
      choices: [{ message: { content: 'first-revision' } }],
    })

    const tasks = await testApp.app.inject({ method: 'POST', url: '/test/task/list', payload: {} })
    const storedTask = tasks.json<{
      data: {
        list: Array<{
          name: string
          testSpecification: {
            requestDatasetRevision: { id: string; datasetName: string } | null
            responseSource: 'generated' | 'sample'
          }
        }>
      }
    }>().data.list.find((item) => item.name === 'pinned revision task')
    expect(storedTask).toMatchObject({
      testSpecification: {
        requestDatasetRevision: {
          id: firstRevisionId,
          datasetName: 'versioned-chat',
        },
        responseSource: 'generated',
      },
    })

    const listed = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/revision/list',
      payload: {},
    })
    const latest = listed.json<{
      data: { list: Array<{ id: string; datasetName: string; version: string }> }
    }>().data.list.find((item) => item.datasetName === 'versioned-chat')
    expect(latest).toMatchObject({
      id: secondRevisionId,
      version: '2.0.0',
    })
  })

  it('uses the clean dataset schema without legacy cassette tables', async () => {
    const db = testApp.stores.database
    const legacyTables = await db.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_name IN ('Cassette', 'CassetteEntry')
    `
    expect(legacyTables).toEqual([])

    const datasetTables = await db.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_name IN ('Dataset', 'DatasetRevision', 'DatasetEntry')
      ORDER BY table_name
    `
    expect(datasetTables.map((row) => row.table_name)).toEqual([
      'Dataset',
      'DatasetEntry',
      'DatasetRevision',
    ])

    const legacyColumns = await db.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name IN ('TestTask', 'Monitor')
        AND column_name = 'cassetteId'
    `
    expect(legacyColumns).toEqual([])
  })
})
