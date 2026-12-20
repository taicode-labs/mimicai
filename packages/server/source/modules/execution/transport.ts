import {
  Agent,
  type Dispatcher,
  request,
} from 'undici'

type UndiciRequestOptions = NonNullable<Parameters<typeof request>[1]>

export type FreshConnectionRequestOptions = Omit<UndiciRequestOptions, 'reset'>

export function createFreshConnectionDispatcher(): Dispatcher {
  return new Agent({
    pipelining: 0,
    maxRequestsPerClient: 1,
    connect: { timeout: 10_000 },
  })
}

export function freshConnectionRequest(url: string, options: FreshConnectionRequestOptions) {
  return request(url, {
    ...options,
    reset: true,
  })
}
