import { normalizeUsage } from '@helpers/usage'
import { UsageSchema } from '@modules/dataset-revision/schema'
import { requireProtocolAdapter } from '@root/protocols'
import { describe, expect, it } from 'vitest'

describe('protocol response usage', () => {
  it('normalizes protocol-neutral unit fields without exposing token fields', () => {
    expect(UsageSchema.parse({
      inputUnits: 2,
      outputUnits: 3,
      totalUnits: 5,
    })).toEqual({
      inputUnits: 2,
      outputUnits: 3,
      totalUnits: 5,
    })

    expect(normalizeUsage({
      inputUnits: 4,
      outputUnits: 6,
    })).toEqual({
      inputUnits: 4,
      outputUnits: 6,
      totalUnits: 10,
    })

    expect(UsageSchema.parse({
      inputUnits: 7,
      outputUnits: 8,
    })).toEqual({
      inputUnits: 7,
      outputUnits: 8,
      totalUnits: 15,
    })

    expect(normalizeUsage({
      inputTokens: 2,
      outputTokens: 3,
      totalTokens: 5,
    })).toBeNull()
  })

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
      inputUnits: 93216,
      outputUnits: 312,
    })
  })

  it('does not double-count cached subsets from OpenAI or Gemini', () => {
    expect(requireProtocolAdapter('openai-chat-completions').parseResponse({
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
      inputUnits: 93216,
      outputUnits: 312,
      totalUnits: 93528,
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
      inputUnits: 93216,
      outputUnits: 312,
      totalUnits: 93528,
    })
  })
})
