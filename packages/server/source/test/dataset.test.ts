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

  it('lists built-in datasets from the repository catalog', async () => {
    const response = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    expect(response.statusCode).toBe(200)

    const body = response.json<{ data: { list: Array<{ name: string; origin: string; installed: boolean }> } }>()
    expect(body.data.list.map((item) => item.name)).toContain('openai-chat-demo')
    expect(body.data.list.every((item) => item.origin === 'builtin')).toBe(true)
  })

  it('installs a built-in cassette and reports it as installed', async () => {
    const install = await testApp.app.inject({
      method: 'POST',
      url: '/dataset/install',
      payload: { id: 'openai-chat-demo', replace: true },
    })
    expect(install.statusCode).toBe(200)

    const list = await testApp.app.inject({ method: 'POST', url: '/dataset/list', payload: {} })
    const body = list.json<{ data: { list: Array<{ name: string; installed: boolean }> } }>()
    const demo = body.data.list.find((item) => item.name === 'openai-chat-demo')
    expect(demo?.installed).toBe(true)
  })
})
