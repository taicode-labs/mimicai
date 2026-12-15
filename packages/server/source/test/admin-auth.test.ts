import { isPublicRequestPath } from '@root/plugins/admin-auth'
import { describe, expect, it } from 'vitest'

describe('admin auth public routes', () => {
  it('keeps both OpenAI and Gemini upstream data planes public', () => {
    expect(isPublicRequestPath('/v1/chat/completions?trace=1')).toBe(true)
    expect(isPublicRequestPath('/v1beta/models/gemini:streamGenerateContent')).toBe(true)
    expect(isPublicRequestPath('/health')).toBe(true)
  })

  it('keeps management endpoints behind the optional admin token', () => {
    expect(isPublicRequestPath('/gateway/list')).toBe(false)
    expect(isPublicRequestPath('/test/monitor/list')).toBe(false)
    expect(isPublicRequestPath('/v1beta-admin')).toBe(false)
  })
})
