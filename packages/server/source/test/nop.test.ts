import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { createTestApp } from './app'

describe('nop probe', () => {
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

  it('returns 204 without writing business state', async () => {
    for (const url of ['/nop', '/v1/nop']) {
      const response = await testApp.app.inject({ method: 'GET', url })
      expect(response.statusCode).toBe(204)
      expect(response.headers['x-mimicai-nop']).toBe('1')
      expect(response.body).toBe('')
    }
  })

  it('offers a JSON ping variant', async () => {
    const response = await testApp.app.inject({ method: 'POST', url: '/nop/ping' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      status: 'SUCCESS',
      data: { nop: true },
    })
  })
})
