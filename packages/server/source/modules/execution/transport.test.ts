import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  createFreshConnectionDispatcher,
  freshConnectionRequest,
} from './transport'

describe('fresh connection transport', () => {
  const remotePorts: number[] = []
  const dispatcher = createFreshConnectionDispatcher()
  const server = createServer((_request, response) => {
    response.end('ok')
  })
  let baseUrl = ''

  beforeAll(async () => {
    server.on('connection', (socket) => {
      if (socket.remotePort !== undefined) remotePorts.push(socket.remotePort)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as AddressInfo
    baseUrl = `http://127.0.0.1:${address.port}`
  })

  afterAll(async () => {
    await dispatcher.close()
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
    })
  })

  it('opens a new underlying socket for every request', async () => {
    const first = await freshConnectionRequest(baseUrl, {
      method: 'GET',
      dispatcher,
    })
    expect(await first.body.text()).toBe('ok')

    const second = await freshConnectionRequest(baseUrl, {
      method: 'GET',
      dispatcher,
    })
    expect(await second.body.text()).toBe('ok')

    expect(remotePorts).toHaveLength(2)
    expect(new Set(remotePorts).size).toBe(2)
  })
})
