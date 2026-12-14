#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATA_DIR = join(ROOT, 'data', 'protocols')
const CREATED = 1765660800

const CASES = [
  {
    key: 'tiny',
    title: '极小请求与响应',
    description: '最小请求体与极短响应，适合确认协议兼容性、链路正确性和最低转发开销。',
    requestChars: 128,
    responseTokens: 8,
    requestSize: 'small',
    responseSize: 'small',
  },
  {
    key: 'prompt-32k',
    title: '大请求 · 小响应',
    description: '约 32 KB 上下文配合极短响应，主要压测网关的请求解析、鉴权、限流与请求体转发。',
    requestChars: 32 * 1024,
    responseTokens: 16,
    requestSize: 'large',
    responseSize: 'small',
  },
  {
    key: 'output-1k',
    title: '小请求 · 大响应',
    description: '小请求配合约 1K 输出 tokens，主要压测网关的流式转发、背压与响应处理。',
    requestChars: 256,
    responseTokens: 1024,
    requestSize: 'small',
    responseSize: 'large',
  },
  {
    key: 'balanced',
    title: '均衡请求与响应',
    description: '中等上下文配合约 256 输出 tokens，适合综合评估网关在常见业务流量下的表现。',
    requestChars: 8 * 1024,
    responseTokens: 256,
    requestSize: 'medium',
    responseSize: 'medium',
  },
  {
    key: 'heavy',
    title: '大请求 · 大响应',
    description: '约 64 KB 上下文配合约 2K 输出 tokens，覆盖高带宽、长连接与双向流压力。',
    requestChars: 64 * 1024,
    responseTokens: 2048,
    requestSize: 'large',
    responseSize: 'large',
  },
]

const PROTOCOLS = [
  {
    id: 'openai-chat',
    title: 'OpenAI Chat Completions',
    model: 'mimicai-demo',
    path: '/v1/chat/completions',
    build: buildOpenAiChat,
  },
  {
    id: 'openai-responses',
    title: 'OpenAI Responses',
    model: 'gpt-mimicai-demo',
    path: '/v1/responses',
    build: buildOpenAiResponses,
  },
  {
    id: 'anthropic-messages',
    title: 'Anthropic Messages',
    model: 'claude-mimicai',
    path: '/v1/messages',
    build: buildAnthropicMessages,
  },
  {
    id: 'google-gemini',
    title: 'Google Gemini',
    model: 'gemini-mimicai-demo',
    path: '/v1beta/models/gemini-mimicai-demo:generateContent',
    build: buildGoogleGemini,
  },
]

function contextText(name, chars) {
  if (chars <= 256) return `Replay context for ${name}. Reply concisely.`
  const sentences = [
    'A production AI gateway forwards protocol requests while preserving authentication, routing, rate limits and streaming semantics.',
    'Reliable gateway measurements separate fixed transport overhead from model generation time and report both independently.',
    'Request parsing, policy evaluation and queueing costs grow with payload size, while long responses stress streaming backpressure.',
    'Reproducible benchmark traffic uses versioned requests, deterministic usage values and observable timing profiles.',
  ]
  let text = `Context for ${name}.\n`
  let index = 0
  while (text.length < chars) {
    text += `${sentences[index % sentences.length]} Segment ${index + 1}.\n`
    index += 1
  }
  return text.slice(0, chars)
}

function responseText(name, tokens) {
  if (tokens <= 16) return `MimicAI replay case ${name} is ready.`
  const targetChars = tokens * 4
  const units = [
    'Gateway observability records request size, response size, first byte time and sustained output speed.',
    'MimicAI returns deterministic protocol frames so the measured differences come from the tested gateway.',
    'Streaming chunks are distributed across the configured generation window instead of being emitted in one instant.',
    'A baseline probe follows the same protocol path and removes transport overhead before reporting real gateway latency.',
  ]
  let text = `Replay output for ${name}.\n`
  let index = 0
  while (text.length < targetChars) {
    text += `${units[index % units.length]} Chunk ${String(index + 1).padStart(3, '0')}. `
    index += 1
  }
  return text.slice(0, targetChars).trimEnd()
}

function splitText(text, pieces) {
  if (pieces <= 1) return [text]
  const size = Math.ceil(text.length / pieces)
  const chunks = []
  for (let offset = 0; offset < text.length; offset += size) {
    chunks.push(text.slice(offset, offset + size))
  }
  return chunks
}

function chunkCount(tokens) {
  if (tokens <= 16) return 1
  if (tokens <= 256) return 8
  if (tokens <= 1024) return 32
  return 48
}

function requestMessages(spec, model, protocolName) {
  const context = contextText(`${protocolName}-${spec.key}`, spec.requestChars)
  return {
    context,
    prompt: `Summarize the gateway replay requirements for ${spec.key} in one short paragraph.`,
  }
}

function buildOpenAiChat(spec) {
  const model = 'mimicai-demo'
  const { context, prompt } = requestMessages(spec, model, 'openai-chat')
  const text = responseText(`openai-chat-${spec.key}`, spec.responseTokens)
  const inputTokens = Math.max(4, Math.ceil(JSON.stringify(context).length / 4))
  const usage = {
    prompt_tokens: inputTokens,
    completion_tokens: spec.responseTokens,
    total_tokens: inputTokens + spec.responseTokens,
  }
  const responseBody = {
    id: `chatcmpl-mimicai-${spec.key}`,
    object: 'chat.completion',
    created: CREATED,
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: text },
      finish_reason: 'stop',
    }],
    usage,
  }
  const chunks = splitText(text, chunkCount(spec.responseTokens))
  const stream = [
    ...chunks.map((piece, index) => ({
      data: JSON.stringify({
        id: responseBody.id,
        object: 'chat.completion.chunk',
        created: CREATED,
        model,
        choices: [{
          index: 0,
          delta: index === 0 ? { role: 'assistant', content: piece } : { content: piece },
          finish_reason: null,
        }],
      }),
    })),
    {
      data: JSON.stringify({
        id: responseBody.id,
        object: 'chat.completion.chunk',
        created: CREATED,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      }),
    },
    {
      data: JSON.stringify({
        id: responseBody.id,
        object: 'chat.completion.chunk',
        created: CREATED,
        model,
        choices: [],
        usage,
      }),
    },
    { data: '[DONE]' },
  ]
  return {
    requestBody: {
      model,
      stream: true,
      messages: [
        ...(spec.requestChars > 256 ? [{ role: 'system', content: context }] : []),
        { role: 'user', content: prompt },
      ],
    },
    responseBody,
    stream,
    usage: {
      inputTokens,
      outputTokens: spec.responseTokens,
      totalTokens: inputTokens + spec.responseTokens,
    },
  }
}

function buildOpenAiResponses(spec) {
  const model = 'gpt-mimicai-demo'
  const { context, prompt } = requestMessages(spec, model, 'openai-responses')
  const text = responseText(`openai-responses-${spec.key}`, spec.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usage = {
    input_tokens: inputTokens,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: spec.responseTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: inputTokens + spec.responseTokens,
  }
  const responseBody = {
    id: `resp_mimicai_${spec.key}`,
    object: 'response',
    created_at: CREATED,
    status: 'completed',
    model,
    output_text: text,
    output: [{
      id: `msg_mimicai_${spec.key}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text, annotations: [] }],
    }],
    usage,
  }
  const stream = [
    {
      event: 'response.created',
      data: JSON.stringify({ type: 'response.created', response: { ...responseBody, status: 'in_progress', output: [] } }),
    },
    ...splitText(text, chunkCount(spec.responseTokens)).map((piece) => ({
      event: 'response.output_text.delta',
      data: JSON.stringify({ type: 'response.output_text.delta', delta: piece }),
    })),
    {
      event: 'response.completed',
      data: JSON.stringify({ type: 'response.completed', response: responseBody }),
    },
  ]
  return {
    requestBody: {
      model,
      stream: true,
      input: spec.requestChars > 256 ? `${context}\n\nQuestion: ${prompt}` : prompt,
    },
    responseBody,
    stream,
    usage: {
      inputTokens,
      outputTokens: spec.responseTokens,
      totalTokens: inputTokens + spec.responseTokens,
    },
  }
}

function buildAnthropicMessages(spec) {
  const model = 'claude-mimicai'
  const { context, prompt } = requestMessages(spec, model, 'anthropic-messages')
  const text = responseText(`anthropic-messages-${spec.key}`, spec.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usage = { input_tokens: inputTokens, output_tokens: spec.responseTokens }
  const responseBody = {
    id: `msg_mimicai_${spec.key}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage,
  }
  const stream = [
    {
      event: 'message_start',
      data: JSON.stringify({
        type: 'message_start',
        message: {
          ...responseBody,
          content: [],
          stop_reason: null,
          usage: { input_tokens: inputTokens, output_tokens: 0 },
        },
      }),
    },
    {
      event: 'content_block_start',
      data: JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    },
    ...splitText(text, chunkCount(spec.responseTokens)).map((piece) => ({
      event: 'content_block_delta',
      data: JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }),
    })),
    {
      event: 'content_block_stop',
      data: JSON.stringify({ type: 'content_block_stop', index: 0 }),
    },
    {
      event: 'message_delta',
      data: JSON.stringify({
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: spec.responseTokens },
      }),
    },
    { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
  ]
  return {
    requestBody: {
      model,
      max_tokens: Math.max(16, spec.responseTokens),
      stream: true,
      ...(spec.requestChars > 256 ? { system: context } : {}),
      messages: [{ role: 'user', content: prompt }],
    },
    responseBody,
    stream,
    usage: {
      inputTokens,
      outputTokens: spec.responseTokens,
      totalTokens: inputTokens + spec.responseTokens,
    },
  }
}

function buildGoogleGemini(spec) {
  const model = 'gemini-mimicai-demo'
  const { context, prompt } = requestMessages(spec, model, 'google-gemini')
  const text = responseText(`google-gemini-${spec.key}`, spec.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usageMetadata = {
    promptTokenCount: inputTokens,
    candidatesTokenCount: spec.responseTokens,
    totalTokenCount: inputTokens + spec.responseTokens,
  }
  const responseBody = {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text }] },
      finishReason: 'STOP',
    }],
    usageMetadata,
  }
  const chunks = splitText(text, chunkCount(spec.responseTokens))
  const stream = chunks.map((piece, index) => ({
    data: JSON.stringify({
      modelVersion: model,
      candidates: [{
        content: { role: 'model', parts: [{ text: piece }] },
        ...(index === chunks.length - 1 ? { finishReason: 'STOP' } : {}),
      }],
      ...(index === chunks.length - 1 ? { usageMetadata } : {}),
    }),
  }))
  return {
    requestBody: {
      ...(spec.requestChars > 256
        ? { systemInstruction: { parts: [{ text: context }] } }
        : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: Math.max(16, spec.responseTokens) },
    },
    responseBody,
    stream,
    usage: {
      inputTokens,
      outputTokens: spec.responseTokens,
      totalTokens: inputTokens + spec.responseTokens,
    },
  }
}

async function main() {
  for (const protocol of PROTOCOLS) {
    for (const spec of CASES) {
      const name = `${protocol.id}-${spec.key}`
      const built = protocol.build(spec)
      const cassette = {
        schemaVersion: 1,
        name,
        title: `${protocol.title} · ${spec.title}`,
        description: spec.description,
        protocol: protocol.id,
        version: '1.0.0',
        tags: [
          'official',
          'case',
          `request-${spec.requestSize}`,
          `response-${spec.responseSize}`,
        ],
        entries: [{
          request: {
            method: 'POST',
            path: protocol.path,
            body: built.requestBody,
          },
          response: {
            status: 200,
            body: built.responseBody,
            stream: built.stream,
          },
          usage: built.usage,
          timing: {
            latencyMs: 300,
            totalMs: Math.round(300 + (spec.responseTokens / 40) * 1000),
          },
          tags: ['official', spec.key, `request-${spec.requestSize}`, `response-${spec.responseSize}`],
        }],
      }
      const target = join(DATA_DIR, protocol.id, name, '1.0.0', 'cassette.json')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, `${JSON.stringify(cassette, null, 2)}\n`, 'utf8')
    }
  }
  console.log(`[official-datasets] wrote ${PROTOCOLS.length * CASES.length} protocol cases`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
