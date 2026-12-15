import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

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
          origin: string
          installed: boolean
          protocol: string
          version: string
          sha256: string
          requestPath: string | null
          requestBytes: number
          responseBytes: number
        }>
      }
    }>()
    expect(body.data.total).toBe(body.data.list.length)
    expect(body.data.list).toHaveLength(32)
    expect(body.data.list.map((item) => item.name)).toContain('openai-chat-demo')
    expect(body.data.list.map((item) => item.name)).toEqual(expect.arrayContaining([
      'openai-responses-demo',
      'anthropic-messages-demo',
      'google-gemini-demo',
      'openai-chat-tiny',
      'openai-chat-prompt-32k',
      'openai-chat-output-1k',
      'openai-chat-balanced',
      'openai-chat-heavy',
      'openai-chat-agent-cache',
      'openai-chat-agent-heavy',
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
      'openai-chat',
      'openai-responses',
      'anthropic-messages',
      'google-gemini',
    ])

    const source = await testApp.app.inject({ method: 'POST', url: '/dataset/source/get', payload: {} })
    expect(source.statusCode).toBe(200)
    expect(source.json<{ data: { officialConfigured: boolean } }>().data.officialConfigured).toBe(false)

    expect(body.data.list.every((item) => item.origin === 'builtin')).toBe(true)
    expect(body.data.list.every((item) => item.protocol !== '' && item.version === '1.0.0')).toBe(true)
    expect(body.data.list.every((item) => /^[a-f0-9]{64}$/.test(item.sha256))).toBe(true)
    expect(body.data.list.every((item) => item.requestPath !== null)).toBe(true)
    expect(body.data.list.every((item) => item.requestBytes > 0 && item.responseBytes > 0)).toBe(true)

    for (const protocol of ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-gemini']) {
      const tiny = body.data.list.find((item) => item.name === `${protocol}-tiny`)
      const prompt = body.data.list.find((item) => item.name === `${protocol}-prompt-32k`)
      const output = body.data.list.find((item) => item.name === `${protocol}-output-1k`)
      const heavy = body.data.list.find((item) => item.name === `${protocol}-heavy`)
      const agentCache = body.data.list.find((item) => item.name === `${protocol}-agent-cache`)
      const agentHeavy = body.data.list.find((item) => item.name === `${protocol}-agent-heavy`)
      expect(tiny?.requestBytes).toBeLessThan(1024)
      expect(prompt?.requestBytes).toBeGreaterThan(32 * 1024)
      expect(output?.responseBytes).toBeGreaterThan(4000)
      expect(heavy?.requestBytes).toBeGreaterThan(64 * 1024)
      expect(heavy?.responseBytes).toBeGreaterThan(output?.responseBytes ?? 0)
      expect(agentCache?.requestBytes).toBeGreaterThan(400 * 1024)
      expect(agentCache?.responseBytes).toBeGreaterThan(24 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(750 * 1024)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(90 * 1024)
      expect(agentHeavy?.requestBytes).toBeGreaterThan(agentCache?.requestBytes ?? 0)
      expect(agentHeavy?.responseBytes).toBeGreaterThan(agentCache?.responseBytes ?? 0)
    }
  })

  it('installs every protocol dataset and preserves version plus checksum', async () => {
    for (const id of ['openai-chat-demo', 'openai-responses-demo', 'anthropic-messages-demo', 'google-gemini-demo']) {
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
    expect(upload.json<{ data: { name: string; entryCount: number } }>().data).toMatchObject({
      name: 'custom-responses',
      entryCount: 1,
    })

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{
      data: {
        list: Array<{
          name: string
          origin: string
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
      origin: 'upload',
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
      url: '/cassette/import',
      payload: {
        name: 'unsupported-import',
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

  it('returns client errors for malformed nested cassette entries', async () => {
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
        ['/cassette/import', `invalid-cassette-${index}`],
      ] as const) {
        const response = await testApp.app.inject({
          method: 'POST',
          url,
          payload: {
            name: prefix,
            protocol: 'openai-chat',
            entries,
          },
        })
        expect(response.statusCode).toBe(400)
        expect(response.json<{ status: string }>().status).toBe('INVALID_CASSETTE_ENTRY')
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

  it('exposes cassette stats and entry detail as independent get resources', async () => {
    const statsBefore = await testApp.app.inject({ method: 'POST', url: '/cassette/stats/get', payload: {} })
    expect(statsBefore.statusCode).toBe(200)
    const before = statsBefore.json<{ data: { cassettes: number; entries: number; sessions: number } }>().data

    const save = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: {
        name: 'entry-detail-api',
        protocol: 'openai-chat',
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

    const stats = await testApp.app.inject({ method: 'POST', url: '/cassette/stats/get', payload: {} })
    expect(stats.statusCode).toBe(200)
    const after = stats.json<{ data: { cassettes: number; entries: number; sessions: number } }>().data
    expect(after.cassettes).toBe(before.cassettes + 1)
    expect(after.entries).toBe(before.entries + 1)
    expect(after.sessions).toBe(before.sessions + 1)

    const entries = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/entry/query/entry-detail-api',
      payload: { filter: {}, paging: { index: 1, size: 10 } },
    })
    expect(entries.statusCode).toBe(200)
    const entryId = entries.json<{ data: { list: Array<{ id: string }> } }>().data.list[0]?.id
    expect(entryId).toBeTypeOf('string')

    const detail = await testApp.app.inject({
      method: 'POST',
      url: `/cassette/entry/get/${String(entryId)}`,
      payload: {},
    })
    expect(detail.statusCode).toBe(200)
    const data = detail.json<{ data: Record<string, unknown> }>().data
    expect(data).toMatchObject({
      id: entryId,
      cassetteName: 'entry-detail-api',
      protocol: 'openai-chat',
      usage: { inputUnits: 3, outputUnits: 5, totalUnits: 8 },
    })
    expect(data.entry).toBeUndefined()
  })

  it('publishes immutable dataset revisions while keeping task references pinned', async () => {
    const payload = (version: string, content: string) => ({
      name: 'versioned-chat',
      description: `version ${version}`,
      protocol: 'openai-chat',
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
      url: '/cassette/import',
      payload: payload('1.0.0', 'first-revision'),
    })
    expect(first.statusCode).toBe(200)
    const firstRevisionId = first.json<{ data: { id: string } }>().data.id

    const idempotent = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: payload('1.0.0', 'first-revision'),
    })
    expect(idempotent.statusCode).toBe(200)
    expect(idempotent.json<{ data: { id: string } }>().data.id).toBe(firstRevisionId)

    const conflicting = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: { ...payload('1.0.0', 'changed-without-version'), replace: true },
    })
    expect(conflicting.statusCode).toBe(400)
    expect(conflicting.json<{ status: string }>().status).toBe('DATASET_REVISION_CONFLICT')

    const endpoint = await testApp.stores.database.gatewayEndpoint.findFirstOrThrow({
      where: { gatewayId: 'system-mimicai', protocol: 'openai-chat' },
    })
    const task = await testApp.app.inject({
      method: 'POST',
      url: '/test/task/create',
      payload: {
        name: 'pinned revision task',
        gatewayEndpointId: endpoint.id,
        model: 'versioned-model',
        cassetteId: firstRevisionId,
      },
    })
    expect(task.statusCode).toBe(200)

    const second = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/import',
      payload: { ...payload('2.0.0', 'second-revision'), replace: true },
    })
    expect(second.statusCode).toBe(200)
    const secondRevisionId = second.json<{ data: { id: string } }>().data.id
    expect(secondRevisionId).not.toBe(firstRevisionId)

    const oldEntry = await testApp.stores.database.datasetEntry.findFirstOrThrow({
      where: { revisionId: firstRevisionId },
    })
    expect(oldEntry.responseBody).toMatchObject({
      id: 'chatcmpl-1.0.0',
      choices: [{ message: { content: 'first-revision' } }],
    })
    const pinned = testApp.services.cassette.entriesOfCassetteId(firstRevisionId)
    expect(pinned).toHaveLength(1)
    expect(pinned[0]?.response.body).toMatchObject({
      id: 'chatcmpl-1.0.0',
      choices: [{ message: { content: 'first-revision' } }],
    })

    const tasks = await testApp.app.inject({ method: 'POST', url: '/test/task/list', payload: {} })
    const storedTask = tasks.json<{
      data: { list: Array<{ name: string; cassetteId: string | null; cassetteName: string | null }> }
    }>().data.list.find((item) => item.name === 'pinned revision task')
    expect(storedTask).toMatchObject({
      cassetteId: firstRevisionId,
      cassetteName: 'versioned-chat',
    })

    const latest = await testApp.app.inject({
      method: 'POST',
      url: '/cassette/get/versioned-chat',
      payload: {},
    })
    expect(latest.json<{ data: { id: string; version: string } }>().data).toMatchObject({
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
