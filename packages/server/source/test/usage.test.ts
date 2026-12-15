import { requireProtocolAdapter } from '@root/protocols'
import { describe, expect, it } from 'vitest'

describe('protocol response usage', () => {
  it('counts Anthropic cache creation and cache reads as input tokens', () => {
    const parsed = requireProtocolAdapter('anthropic-messages').parseResponse({
      streaming: false,
      body: {
        usage: {
          input_tokens: 2976,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 90240,
          output_tokens: 312,
        },
      },
    })
    expect(parsed.usage).toMatchObject({
      inputTokens: 93216,
      outputTokens: 312,
    })
  })

  it('does not double-count cached subsets from OpenAI or Gemini', () => {
    expect(requireProtocolAdapter('openai-chat').parseResponse({
      streaming: false,
      body: {
        choices: [],
        usage: {
          prompt_tokens: 93216,
          prompt_tokens_details: { cached_tokens: 90240 },
          completion_tokens: 312,
          total_tokens: 93528,
        },
      },
    }).usage).toEqual({
      inputTokens: 93216,
      outputTokens: 312,
      totalTokens: 93528,
    })

    expect(requireProtocolAdapter('google-gemini').parseResponse({
      streaming: false,
      body: {
        candidates: [],
        usageMetadata: {
          promptTokenCount: 93216,
          cachedContentTokenCount: 90240,
          candidatesTokenCount: 312,
          totalTokenCount: 93528,
        },
      },
    }).usage).toEqual({
      inputTokens: 93216,
      outputTokens: 312,
      totalTokens: 93528,
    })
  })
})
