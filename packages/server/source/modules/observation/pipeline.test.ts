import { describe, expect, it } from 'vitest'

import { observationQueueCanAdmit } from './pipeline'

describe('observation queue admission', () => {
  it('allows a batch while capacity plus reservation stays below the high watermark', () => {
    expect(observationQueueCanAdmit(7_872, 10_000, 128, 0.8)).toBe(true)
  })

  it('blocks a batch when its reservation would cross the high watermark', () => {
    expect(observationQueueCanAdmit(7_873, 10_000, 128, 0.8)).toBe(false)
  })
})
