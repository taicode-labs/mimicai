#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATA_DIR = join(ROOT, 'data', 'protocols')
const CREATED = 1765660800
const DATASET_VERSION = '1.1.0'

const LEGACY_CASES = [
  {
    key: 'tiny',
    title: '极小请求与响应',
    description: '最小请求体与极短响应，适合确认协议兼容性、链路正确性和最低转发开销。',
    requestChars: 128,
    responseTokens: 8,
    entryCount: 1,
    requestSize: 'small',
    responseSize: 'small',
  },
  {
    key: 'prompt-32k',
    title: '大请求 · 中等响应',
    description: '约 32 KB 上下文配合约 512 输出 tokens，覆盖网关的请求解析、鉴权、限流、请求体转发与持续流式响应。',
    requestChars: 32 * 1024,
    responseTokens: 512,
    entryCount: 3,
    requestSize: 'large',
    responseSize: 'medium',
  },
  {
    key: 'output-1k',
    title: '中等请求 · 大响应',
    description: '约 16 KB 请求配合约 1K 输出 tokens，主要压测网关的流式转发、背压与响应处理。',
    requestChars: 16 * 1024,
    responseTokens: 1024,
    entryCount: 3,
    requestSize: 'medium',
    responseSize: 'large',
  },
  {
    key: 'balanced',
    title: '均衡请求与响应',
    description: '约 64 KB 上下文配合约 1K 输出 tokens，适合综合评估网关在常见业务流量下的表现。',
    requestChars: 64 * 1024,
    responseTokens: 1024,
    entryCount: 3,
    requestSize: 'large',
    responseSize: 'large',
  },
  {
    key: 'heavy',
    title: '大请求 · 大响应',
    description: '约 256 KB 上下文配合约 2K 输出 tokens，覆盖高带宽、长连接与双向流压力。',
    requestChars: 256 * 1024,
    responseTokens: 2048,
    entryCount: 3,
    requestSize: 'xlarge',
    responseSize: 'large',
  },
]

const AGENT_CASES = [
  {
    key: 'agent-cache',
    title: '真实 Agent 会话 · 缓存命中',
    description: '按匿名任务聚合分布构造：约 9.3 万输入 tokens、约 97% 缓存命中，包含多轮工具调用、工具结果与长上下文，约 1K 输出 tokens。',
    inputTokens: 93216,
    cachedInputTokens: 90240,
    responseTokens: 1024,
    entryCount: 2,
    requestSize: 'large',
    responseSize: 'large',
    workload: 'agent-cache',
    percentile: 'p50',
  },
  {
    key: 'agent-heavy',
    title: '长上下文 Agent 会话 · 尾部负载',
    description: '按长上下文任务的高位分位区间构造：约 22.4 万输入 tokens、约 97% 缓存命中，覆盖大量工具调用历史、大请求体与长流式响应。',
    inputTokens: 224409,
    cachedInputTokens: 217024,
    responseTokens: 2861,
    entryCount: 2,
    requestSize: 'xlarge',
    responseSize: 'large',
    workload: 'agent-long',
    percentile: 'p95',
  },
]

const CASES = [...LEGACY_CASES, ...AGENT_CASES]

/**
 * 聚合统计来自真实任务，但所有会话内容都在这里确定性生成。
 * 不同协议按各自常见的消息、工具和历史结构构造，避免只把长字符串塞进单条 user 消息。
 */
const AGENT_WORKLOADS = {
  'agent-cache': {
    'openai-chat-completions': { itemCount: 220, toolCount: 48, contextChars: 320 * 1024 },
    'openai-responses': { itemCount: 280, toolCount: 16, contextChars: 780 * 1024 },
    'anthropic-messages': { itemCount: 210, toolCount: 48, contextChars: 600 * 1024 },
    'google-gemini': { itemCount: 190, toolCount: 42, contextChars: 600 * 1024 },
  },
  'agent-long': {
    'openai-chat-completions': { itemCount: 450, toolCount: 60, contextChars: 640 * 1024 },
    'openai-responses': { itemCount: 560, toolCount: 16, contextChars: 3600 * 1024 },
    'anthropic-messages': { itemCount: 430, toolCount: 60, contextChars: 1600 * 1024 },
    'google-gemini': { itemCount: 400, toolCount: 54, contextChars: 1600 * 1024 },
  },
}

const AGENT_TIMING = {
  'openai-chat-completions': {
    'p50': { latencyMilliseconds: 1671, totalDurationMilliseconds: 3803 },
    'p95': { latencyMilliseconds: 3385, totalDurationMilliseconds: 27230 },
  },
  'openai-responses': {
    'p50': { latencyMilliseconds: 2735, totalDurationMilliseconds: 4646 },
    'p95': { latencyMilliseconds: 10542, totalDurationMilliseconds: 19355 },
  },
  'anthropic-messages': {
    'p50': { latencyMilliseconds: 2752, totalDurationMilliseconds: 5282 },
    'p95': { latencyMilliseconds: 6806, totalDurationMilliseconds: 26722 },
  },
  'google-gemini': {
    'p50': { latencyMilliseconds: 2400, totalDurationMilliseconds: 5000 },
    'p95': { latencyMilliseconds: 8000, totalDurationMilliseconds: 25000 },
  },
}

const PROTOCOLS = [
  {
    id: 'openai-chat-completions',
    title: 'OpenAI Chat Completions',
    model: 'mimicai-demo',
    path: '/v1/chat/completions',
    build: buildOpenAiChatCompletions,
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
    'Reproducible benchmark traffic uses versioned requests, deterministic usage values and observable timing characteristics.',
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

function splitTextExact(text, pieces) {
  if (text.length === 0) return []
  const count = Math.max(1, Math.min(pieces, text.length))
  const chunks = []
  let start = 0
  for (let index = 0; index < count; index += 1) {
    const end = index === count - 1
      ? text.length
      : Math.round(((index + 1) * text.length) / count)
    if (end > start) chunks.push(text.slice(start, end))
    start = end
  }
  return chunks
}

function chunkCount(tokens) {
  if (tokens <= 16) return 1
  if (tokens <= 512) return 24
  if (tokens <= 1024) return 48
  return 96
}

const TOOL_VERBS = [
  'read',
  'search',
  'inspect',
  'trace',
  'query',
  'compare',
  'validate',
  'measure',
  'summarize',
  'audit',
  'snapshot',
  'render',
  'replay',
  'parse',
  'index',
  'publish',
]

const TOOL_NOUNS = [
  'workspace',
  'repository',
  'gateway',
  'route',
  'trace',
  'request',
  'response',
  'dataset',
  'measurement',
  'percentile',
  'metric',
  'report',
  'stream',
  'payload',
  'session',
  'artifact',
]

const NAMESPACE_NAMES = [
  'workspace',
  'runtime',
  'network',
  'storage',
  'tests',
  'source',
  'telemetry',
]

const EVIDENCE_SENTENCES = [
  'The ingress parser validates the content length before forwarding the buffered request to policy evaluation.',
  'Streaming chunks retain their original event boundaries while the gateway records first-byte and completion timestamps.',
  'The route table resolves the selected protocol and preserves model, trace, and cache hints across retries.',
  'A cache hit removes most repeated context from prefill work, leaving the newest tool result and user instruction to process.',
  'The diagnostic trace keeps request identifiers stable across admission, forwarding, streaming, and usage accounting.',
  'Backpressure appears only when the downstream reader pauses, so the event queue remains bounded until the slow consumer resumes.',
  'The report separates transport latency from the generation window before calculating effective token throughput.',
  'The streaming adapter emits one protocol frame for each incremental delta and reserves the usage frame for the final chunk.',
  'A retry must preserve the idempotency key, request payload, and protocol-specific metadata to remain comparable with the first attempt.',
  'The snapshot includes per-event byte counts, arrival timestamps, and aggregate usage so regressions can be located quickly.',
  'The gateway applies rate limits at the route level and keeps rejected requests out of the successful latency percentile set.',
  'Long tool results dominate the request body while only the latest turn changes, which makes prompt-cache behavior an important signal.',
]

const ACTIONS = [
  'Compare the observed frame sequence with the expected protocol state machine.',
  'Inspect the buffered route decision and confirm that the selected upstream matches the requested protocol.',
  'Check whether queue time is included in the network leg or reported as an independent gateway phase.',
  'Verify that cached input tokens are treated as input volume without being counted twice.',
  'Review the latest tool output for changed symbols, test results, and unresolved tasks.',
  'Re-run the deterministic fixture after adjusting the request boundary and record the difference.',
]

const ARTIFACTS = [
  'route-diagnostics report',
  'streaming trace',
  'tool execution transcript',
  'protocol conformance snapshot',
  'gateway capacity run',
  'dataset replay manifest',
]

const FOLLOW_UPS = [
  'Continue from the tool output and narrow the failure to the first diverging frame.',
  'Check the same path with a cached prefix, then compare latency and byte counts.',
  'Summarize the concrete changes required, but do not modify unrelated modules.',
  'Validate the long-context result against the compact smoke case before finishing.',
  'Inspect one more artifact and confirm whether the issue is deterministic.',
]

const SHORT_NOTES = [
  'The latest evidence points to the streaming boundary, so I am checking the final frame sequence and timing split.',
  'The request has a large cached prefix and only the newest tool result should change the prefill workload.',
  'I verified the route selection and am now comparing payload size, first-byte latency, and completion timing.',
  'The fixture remains deterministic; the next result should distinguish transport overhead from generation time.',
]

function hashSeed(value) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function choose(items, seed, offset = 0) {
  return items[(hashSeed(seed) + offset) % items.length]
}

function syntheticProse(seed, chars, subject) {
  if (chars <= 0) return ''
  const parts = []
  let total = 0
  let index = 0
  while (total < chars) {
    const roundSeed = `${seed}:${index}`
    const sentence = choose(EVIDENCE_SENTENCES, roundSeed, 0)
    const action = choose(ACTIONS, roundSeed, 3)
    const artifact = choose(ARTIFACTS, roundSeed, 7)
    const sequence = 10_000 + (hashSeed(roundSeed) % 80_000)
    const lines = [
      `Round ${index + 1} · ${artifact} · sequence ${sequence}`,
      sentence,
      action,
      `Fixture observation: request-id fixture-${(hashSeed(roundSeed) % 1_000_000).toString(16).padStart(5, '0')}, subject "${subject}".`,
    ]
    if (index % 5 === 0) {
      lines.push(
        `fragment ${String(index + 1).padStart(3, '0')} | status=observed | bytes=${384 + (hashSeed(roundSeed) % 7168)} | cache=warm`,
      )
    }
    if (index % 9 === 0) {
      lines.push(
        'evidence:\n'
        + '  route: fixture-gateway\n'
        + '  protocol: observed-current\n'
        + '  result: deterministic fixture data for replay measurement',
      )
    }
    const block = `${lines.join('\n')}\n\n`
    const remaining = chars - total
    const fragment = block.length > remaining ? block.slice(0, remaining) : block
    parts.push(fragment)
    total += fragment.length
    index += 1
  }
  return parts.join('')
}

function agentConfig(datasetCase, protocolId) {
  const config = AGENT_WORKLOADS[datasetCase.workload]?.[protocolId]
  if (config === undefined) {
    throw new Error(`Missing agent workload config: ${datasetCase.workload}/${protocolId}`)
  }
  return config
}

function toolName(index) {
  const row = Math.min(TOOL_VERBS.length - 1, Math.floor(index / TOOL_NOUNS.length))
  return `${TOOL_VERBS[row]}_${TOOL_NOUNS[index % TOOL_NOUNS.length]}`
}

function toolDescription(name) {
  const [verb, ...rest] = name.split('_')
  const noun = rest.join(' ')
  return `Synthetic fixture tool that helps ${verb} ${noun} metadata for an AI gateway investigation.`
}

function openAiToolSchema(index) {
  return {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        description: `Primary path or identifier for tool ${index + 1}.`,
      },
      query: {
        type: 'string',
        description: 'Optional focused query used to limit returned evidence.',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 200,
        description: 'Maximum number of evidence records to return.',
      },
      includeContent: {
        type: 'boolean',
        description: 'Include surrounding source or trace content in the response.',
      },
      cursor: {
        type: 'string',
        description: 'Opaque pagination cursor returned by a previous call.',
      },
    },
    required: ['target'],
    additionalProperties: false,
  }
}

function geminiToolSchema(index) {
  return {
    type: 'OBJECT',
    properties: {
      target: {
        type: 'STRING',
        description: `Primary path or identifier for tool ${index + 1}.`,
      },
      query: {
        type: 'STRING',
        description: 'Optional focused query used to limit returned evidence.',
      },
      limit: {
        type: 'INTEGER',
        description: 'Maximum number of evidence records to return.',
      },
    },
    required: ['target'],
  }
}

function openAiFunctionTool(index) {
  const name = toolName(index)
  return {
    type: 'function',
    name,
    description: toolDescription(name),
    parameters: openAiToolSchema(index),
    strict: false,
  }
}

function anthropicTool(index) {
  const name = toolName(index)
  return {
    name,
    description: toolDescription(name),
    input_schema: openAiToolSchema(index),
  }
}

function geminiFunctionDeclaration(index) {
  const name = toolName(index)
  return {
    name,
    description: toolDescription(name),
    parameters: geminiToolSchema(index),
  }
}

function toolArguments(index) {
  return {
    target: `fixtures/workspaces/${choose(
      ['payments', 'search', 'gateway', 'console', 'runtime', 'telemetry'],
      `target:${index}`,
    )}/${choose(
      ['service.ts', 'stream.ts', 'report.ts', 'trace.json', 'runbook.md', 'payload.json'],
      `file:${index}`,
    )}`,
    query: choose(
      ['streaming boundary', 'cache hit accounting', 'retry metadata', 'gateway route', 'usage totals'],
      `query:${index}`,
    ),
    limit: 20 + (index % 5) * 20,
    includeContent: index % 3 !== 0,
    ...(index % 4 === 0 ? { cursor: `fixture-cursor-${index.toString(16)}` } : {}),
  }
}

function syntheticToolResult(seed, name, chars) {
  const preview = syntheticProse(seed, Math.max(0, chars - 320), name)
  return JSON.stringify({
    ok: true,
    tool: name,
    fixture: `mimicai-${hashSeed(seed) % 100_000}`,
    scanned: 18 + (hashSeed(`${seed}:scanned`) % 180),
    latencyBudgetMilliseconds: 800 + (hashSeed(`${seed}:budget`) % 1600),
    warnings: [],
    evidence: preview,
  })
}

function syntheticPatchResult(seed, chars) {
  const prefix = [
    '*** Begin Patch',
    '*** Update File: fixtures/streaming-adapter.ts',
    '@@',
  ].join('\n')
  const suffix = `\n*** End Patch\n`
  return `${prefix}\n${syntheticProse(seed, Math.max(0, chars - prefix.length - suffix.length), 'synthetic patch evidence')}${suffix}`
}

function finalAgentPrompt(datasetCase, protocolTitle) {
  return [
    `Complete the ${protocolTitle} investigation for the ${datasetCase.key} workload.`,
    'Use the accumulated tool results to identify the main performance risk, confirm that the latest request shape is realistic, and return a concise final assessment.',
  ].join(' ')
}

function buildAgentChatRequest(datasetCase, protocolId, model) {
  const config = agentConfig(datasetCase, protocolId)
  const iterations = Math.max(12, Math.floor((config.itemCount - 4) / 3.2))
  const resultChars = Math.max(768, Math.floor(config.contextChars / (iterations * 2)))
  const toolCount = Math.min(config.toolCount, TOOL_VERBS.length * TOOL_NOUNS.length)
  const tools = Array.from({ length: toolCount }, (_, index) => ({
    type: 'function',
    function: {
      name: toolName(index),
      description: toolDescription(toolName(index)),
      parameters: openAiToolSchema(index),
      strict: false,
    },
  }))
  const messages = [
    {
      role: 'system',
      content: [
        'You are a repository investigation agent working on a deterministic AI gateway fixture.',
        'Use tools to inspect traces, requests, and streaming responses. Preserve evidence identifiers and avoid making up conclusions.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: 'Investigate the slow streaming path and compare cached long-context work with the short baseline.',
    },
  ]
  for (let index = 0; index < iterations; index += 1) {
    const firstTool = toolName((index * 2) % toolCount)
    const secondTool = toolName((index * 2 + 1) % toolCount)
    const firstCallId = `call_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_a`
    const secondCallId = `call_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_b`
    messages.push({
      role: 'assistant',
      content: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:assistant:${index}`),
      tool_calls: [
        {
          id: firstCallId,
          type: 'function',
          function: {
            name: firstTool,
            arguments: JSON.stringify(toolArguments(index * 2)),
          },
        },
        {
          id: secondCallId,
          type: 'function',
          function: {
            name: secondTool,
            arguments: JSON.stringify(toolArguments(index * 2 + 1)),
          },
        },
      ],
    })
    messages.push({
      role: 'tool',
      tool_call_id: firstCallId,
      content: syntheticToolResult(`${protocolId}:${datasetCase.key}:tool:${index}:a`, firstTool, resultChars),
    })
    messages.push({
      role: 'tool',
      tool_call_id: secondCallId,
      content: syntheticToolResult(`${protocolId}:${datasetCase.key}:tool:${index}:b`, secondTool, resultChars),
    })
    if (index % 9 === 8) {
      messages.push({
        role: 'assistant',
        content: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:assistant-follow:${index}`),
      })
      messages.push({
        role: 'user',
        content: choose(FOLLOW_UPS, `${protocolId}:${datasetCase.key}:follow:${index}`),
      })
    }
  }
  messages.push({
    role: 'assistant',
    content: 'I have reviewed the collected evidence and will provide the final assessment after your last instruction.',
  })
  messages.push({
    role: 'user',
    content: finalAgentPrompt(datasetCase, 'OpenAI Chat Completions'),
  })
  return {
    model,
    stream: true,
    stream_options: { include_usage: true },
    n: 1,
    temperature: 0.2,
    top_p: 0.95,
    parallel_tool_calls: true,
    tool_choice: 'auto',
    prompt_cache_key: `mimicai-${protocolId}-${datasetCase.key}-fixture-01`,
    max_completion_tokens: datasetCase.responseTokens,
    messages,
    tools,
  }
}

function buildResponseTools(config) {
  const functions = Array.from({ length: 7 }, (_, index) => openAiFunctionTool(index))
  const callable = functions.map((tool) => ({ name: tool.name, namespace: null }))
  const namespaces = NAMESPACE_NAMES.slice(0, 7).map((namespace, groupIndex) => {
    const nested = Array.from({ length: 2 }, (_, nestedIndex) => {
      const tool = openAiFunctionTool(7 + groupIndex * 2 + nestedIndex)
      callable.push({ name: tool.name, namespace })
      return tool
    })
    return {
      type: 'namespace',
      name: namespace,
      description: `Synthetic ${namespace} tool group used by the long-running fixture agent.`,
      tools: nested,
    }
  })
  const customTool = {
    type: 'custom',
    name: 'apply_patch',
    description: 'Apply a deterministic patch to a fixture workspace file.',
    format: { type: 'text' },
  }
  callable.push({ name: customTool.name, namespace: null })
  const webSearch = {
    type: 'web_search',
    external_web_access: true,
    search_content_types: ['text'],
  }
  return {
    callable,
    tools: [...functions, ...namespaces, customTool, webSearch].slice(0, config.toolCount),
  }
}

function buildAgentResponsesRequest(datasetCase, protocolId, model) {
  const config = agentConfig(datasetCase, protocolId)
  const { tools, callable } = buildResponseTools(config)
  const iterations = Math.max(12, Math.floor((config.itemCount - 4) / 5.3))
  const outputChars = Math.max(900, Math.floor(config.contextChars / (iterations * 2.1)))
  const input = [
    {
      type: 'message',
      id: `msg_fixture_dev_${datasetCase.key}`,
      role: 'developer',
      status: 'completed',
      content: [{
        type: 'input_text',
        text: 'Investigate the supplied gateway fixtures. Use tools, retain exact identifiers, and finish with a concise technical assessment.',
      }],
    },
    {
      type: 'message',
      id: `msg_fixture_user_${datasetCase.key}`,
      role: 'user',
      status: 'completed',
      content: [{
        type: 'input_text',
        text: 'Analyze this long agent session, including its tool calls, streaming evidence, and cache-heavy context.',
      }],
    },
  ]
  for (let index = 0; index < iterations; index += 1) {
    const first = callable[(index * 2) % callable.length]
    const second = callable[(index * 2 + 1) % callable.length]
    const firstCallId = `call_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_function`
    const secondCallId = `call_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_custom`
    const reasoning = syntheticProse(
      `${protocolId}:${datasetCase.key}:reasoning:${index}`,
      Math.max(320, Math.floor(outputChars * 0.35)),
      'streaming investigation',
    )
    input.push({
      type: 'reasoning',
      id: `rs_fixture_${index}`,
      content: [{ type: 'reasoning_text', text: reasoning }],
      encrypted_content: 'c3ludGhldGljLWxvbmctY29udGV4dC1yZWFzb25pbmc',
      summary: [{
        type: 'summary_text',
        text: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:summary:${index}`),
      }],
    })
    input.push({
      type: 'function_call',
      id: `fc_fixture_${index}`,
      call_id: firstCallId,
      name: first.name,
      ...(first.namespace === null ? {} : { namespace: first.namespace }),
      arguments: JSON.stringify(toolArguments(index * 2)),
      status: 'completed',
    })
    input.push({
      type: 'function_call_output',
      id: `fco_fixture_${index}`,
      call_id: firstCallId,
      ...(first.namespace === null ? {} : { name: first.name, namespace: first.namespace }),
      output: syntheticToolResult(`${protocolId}:${datasetCase.key}:response-tool:${index}`, first.name, outputChars),
    })
    input.push({
      type: 'custom_tool_call',
      id: `ctc_fixture_${index}`,
      call_id: secondCallId,
      name: 'apply_patch',
      input: syntheticPatchResult(`${protocolId}:${datasetCase.key}:patch:${index}`, Math.max(512, Math.floor(outputChars * 0.45))),
      status: 'completed',
    })
    input.push({
      type: 'custom_tool_call_output',
      id: `ctco_fixture_${index}`,
      call_id: secondCallId,
      output: syntheticToolResult(`${protocolId}:${datasetCase.key}:patch-output:${index}`, 'patch verification', Math.max(320, Math.floor(outputChars * 0.2))),
    })
    if (index % 10 === 9) {
      input.push({
        type: 'message',
        id: `msg_fixture_assistant_${index}`,
        role: 'assistant',
        status: 'completed',
        content: [{
          type: 'output_text',
          text: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:message:${index}`),
          annotations: [],
        }],
      })
      input.push({
        type: 'message',
        id: `msg_fixture_follow_${index}`,
        role: 'user',
        status: 'completed',
        content: [{
          type: 'input_text',
          text: choose(FOLLOW_UPS, `${protocolId}:${datasetCase.key}:input:${index}`),
        }],
      })
    }
  }
  input.push({
    type: 'message',
    id: `msg_fixture_handoff_${datasetCase.key}`,
    role: 'assistant',
    status: 'completed',
    content: [{
      type: 'output_text',
      text: 'I have reviewed the collected evidence and am ready for the final instruction.',
      annotations: [],
    }],
  })
  input.push({
    type: 'message',
    role: 'user',
    content: [{
      type: 'input_text',
      text: finalAgentPrompt(datasetCase, 'OpenAI Responses'),
    }],
  })
  return {
    model,
    stream: true,
    store: false,
    parallel_tool_calls: true,
    tool_choice: 'auto',
    prompt_cache_key: `mimicai-${protocolId}-${datasetCase.key}-fixture-01`,
    reasoning: {
      effort: datasetCase.workload === 'agent-long' ? 'high' : 'medium',
      summary: 'auto',
    },
    text: {
      verbosity: datasetCase.workload === 'agent-long' ? 'high' : 'medium',
    },
    include: ['reasoning.encrypted_content'],
    client_metadata: {
      application: 'mimicai-agent-fixture',
      environment: 'replay',
      percentile: datasetCase.percentile,
    },
    input,
    tools,
  }
}

function buildAgentAnthropicRequest(datasetCase, protocolId, model) {
  const config = agentConfig(datasetCase, protocolId)
  const iterations = Math.max(12, Math.floor((config.itemCount - 4) / 2))
  const resultChars = Math.max(768, Math.floor(config.contextChars / (iterations * 2)))
  const toolCount = Math.min(config.toolCount, TOOL_VERBS.length * TOOL_NOUNS.length)
  const tools = Array.from({ length: toolCount }, (_, index) => anthropicTool(index))
  if (tools.length > 0) {
    tools[tools.length - 1] = {
      ...tools[tools.length - 1],
      cache_control: { type: 'ephemeral' },
    }
  }
  const messages = []
  for (let index = 0; index < iterations; index += 1) {
    const firstTool = toolName((index * 2) % toolCount)
    const secondTool = toolName((index * 2 + 1) % toolCount)
    const firstCallId = `toolu_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_a`
    const secondCallId = `toolu_fixture_${datasetCase.key.replaceAll('-', '_')}_${index}_b`
    messages.push({
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:anthropic:${index}`),
        },
        {
          type: 'tool_use',
          id: firstCallId,
          name: firstTool,
          input: toolArguments(index * 2),
        },
        {
          type: 'tool_use',
          id: secondCallId,
          name: secondTool,
          input: toolArguments(index * 2 + 1),
        },
      ],
    })
    const resultBlocks = [
      {
        type: 'tool_result',
        tool_use_id: firstCallId,
        content: [{
          type: 'text',
          text: syntheticToolResult(`${protocolId}:${datasetCase.key}:anthropic-tool:${index}:a`, firstTool, resultChars),
        }],
      },
      {
        type: 'tool_result',
        tool_use_id: secondCallId,
        content: [{
          type: 'text',
          text: syntheticToolResult(`${protocolId}:${datasetCase.key}:anthropic-tool:${index}:b`, secondTool, resultChars),
        }],
      },
    ]
    if (index % 6 === 5) {
      resultBlocks[resultBlocks.length - 1].cache_control = { type: 'ephemeral' }
    }
    messages.push({
      role: 'user',
      content: resultBlocks,
    })
    if (index % 12 === 11) {
      messages.push({
        role: 'assistant',
        content: [{
          type: 'text',
          text: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:anthropic-turn:${index}`),
        }],
      })
      messages.push({
        role: 'user',
        content: [{
          type: 'text',
          text: choose(FOLLOW_UPS, `${protocolId}:${datasetCase.key}:anthropic-follow:${index}`),
        }],
      })
    }
  }
  messages.push({
    role: 'assistant',
    content: [{
      type: 'text',
      text: 'I have reviewed the collected evidence and am ready for the final instruction.',
    }],
  })
  messages.push({
    role: 'user',
    content: [{
      type: 'text',
      text: finalAgentPrompt(datasetCase, 'Anthropic Messages'),
    }],
  })
  return {
    model,
    max_tokens: datasetCase.responseTokens,
    stream: true,
    temperature: 0.2,
    system: [{
      type: 'text',
      text: 'You are a repository investigation agent. Inspect the provided fixtures, preserve identifiers, and answer from evidence.',
      cache_control: { type: 'ephemeral' },
    }],
    tools,
    messages,
  }
}

function buildAgentGeminiRequest(datasetCase, protocolId, model) {
  const config = agentConfig(datasetCase, protocolId)
  const iterations = Math.max(12, Math.floor((config.itemCount - 4) / 2))
  const resultChars = Math.max(768, Math.floor(config.contextChars / (iterations * 2)))
  const toolCount = Math.min(config.toolCount, TOOL_VERBS.length * TOOL_NOUNS.length)
  const functionDeclarations = Array.from({ length: toolCount }, (_, index) => geminiFunctionDeclaration(index))
  const contents = [{
    role: 'user',
    parts: [{
      text: 'Investigate the streaming and cache behavior in this deterministic gateway workspace.',
    }],
  }]
  for (let index = 0; index < iterations; index += 1) {
    const firstTool = toolName((index * 2) % toolCount)
    const secondTool = toolName((index * 2 + 1) % toolCount)
    contents.push({
      role: 'model',
      parts: [
        {
          text: choose(SHORT_NOTES, `${protocolId}:${datasetCase.key}:gemini:${index}`),
        },
        {
          functionCall: {
            name: firstTool,
            args: toolArguments(index * 2),
          },
        },
        {
          functionCall: {
            name: secondTool,
            args: toolArguments(index * 2 + 1),
          },
        },
      ],
    })
    contents.push({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: firstTool,
            response: {
              result: syntheticToolResult(`${protocolId}:${datasetCase.key}:gemini-tool:${index}:a`, firstTool, resultChars),
            },
          },
        },
        {
          functionResponse: {
            name: secondTool,
            response: {
              result: syntheticToolResult(`${protocolId}:${datasetCase.key}:gemini-tool:${index}:b`, secondTool, resultChars),
            },
          },
        },
      ],
    })
  }
  contents.push({
    role: 'model',
    parts: [{
      text: 'I have collected the fixture evidence and am ready to produce the final assessment.',
    }],
  })
  contents.push({
    role: 'user',
    parts: [{
      text: finalAgentPrompt(datasetCase, 'Google Gemini'),
    }],
  })
  return {
    systemInstruction: {
      parts: [{
        text: 'You are a repository investigation agent. Use the supplied synthetic workspace evidence and avoid unsupported conclusions.',
      }],
    },
    contents,
    tools: [{ functionDeclarations }],
    generationConfig: {
      maxOutputTokens: datasetCase.responseTokens,
      temperature: 0.2,
      topP: 0.95,
    },
  }
}

function agentResponseParts(datasetCase, protocolId, includeReasoning = true) {
  const reasoningTokens = includeReasoning ? Math.max(24, Math.round(datasetCase.responseTokens * 0.32)) : 0
  const answerTokens = Math.max(24, datasetCase.responseTokens - reasoningTokens)
  const reasoning = syntheticProse(
    `${protocolId}:${datasetCase.key}:answer-reasoning`,
    reasoningTokens * 4,
    'final assessment',
  )
  const title = `${protocolId} ${datasetCase.key} replay fixture`
  const answerPrefix = [
    `Assessment for ${title}:`,
    'The observed request shape is dominated by cached tool history. The latest turn is small, while protocol framing and streaming event density remain the main gateway-side costs.',
    '',
  ].join('\n')
  const answerBody = syntheticProse(
    `${protocolId}:${datasetCase.key}:answer`,
    Math.max(0, answerTokens * 4 - answerPrefix.length),
    'gateway capacity assessment',
  )
  return {
    reasoning,
    answer: `${answerPrefix}${answerBody}`,
    reasoningTokens,
  }
}

function agentUsage(datasetCase) {
  return {
    inputUnits: datasetCase.inputTokens,
    outputUnits: datasetCase.responseTokens,
    totalUnits: datasetCase.inputTokens + datasetCase.responseTokens,
  }
}

function buildAgentOpenAiChatCompletions(datasetCase) {
  const model = 'mimicai-demo'
  const protocolId = 'openai-chat-completions'
  const requestBody = buildAgentChatRequest(datasetCase, protocolId, model)
  const { reasoning, answer, reasoningTokens } = agentResponseParts(datasetCase, protocolId)
  const usage = {
    prompt_tokens: datasetCase.inputTokens,
    completion_tokens: datasetCase.responseTokens,
    total_tokens: datasetCase.inputTokens + datasetCase.responseTokens,
    prompt_tokens_details: { cached_tokens: datasetCase.cachedInputTokens },
    completion_tokens_details: { reasoning_tokens: reasoningTokens },
  }
  const responseBody = {
    id: `chatcmpl-mimicai-agent-${datasetCase.key}`,
    object: 'chat.completion',
    created: CREATED,
    model,
    choices: [{
      index: 0,
      message: {
        role: 'assistant',
        content: answer,
        reasoning_content: reasoning,
      },
      finish_reason: 'stop',
    }],
    usage,
  }
  const totalPieces = Math.min(480, Math.max(72, Math.ceil(datasetCase.responseTokens * 0.45)))
  const reasoningPieces = Math.max(24, Math.floor(totalPieces * 0.32))
  const answerPieces = Math.max(32, totalPieces - reasoningPieces)
  const stream = [
    ...splitTextExact(reasoning, reasoningPieces).map((piece, index) => ({
      data: JSON.stringify({
        id: responseBody.id,
        object: 'chat.completion.chunk',
        created: CREATED,
        model,
        choices: [{
          index: 0,
          delta: index === 0
            ? { role: 'assistant', reasoning_content: piece }
            : { reasoning_content: piece },
          finish_reason: null,
        }],
      }),
    })),
    ...splitTextExact(answer, answerPieces).map((piece) => ({
      data: JSON.stringify({
        id: responseBody.id,
        object: 'chat.completion.chunk',
        created: CREATED,
        model,
        choices: [{
          index: 0,
          delta: { content: piece },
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
    requestBody,
    responseBody,
    stream,
    usage: agentUsage(datasetCase),
  }
}

function buildAgentOpenAiResponses(datasetCase) {
  const model = 'gpt-mimicai-demo'
  const protocolId = 'openai-responses'
  const requestBody = buildAgentResponsesRequest(datasetCase, protocolId, model)
  const { reasoning, answer, reasoningTokens } = agentResponseParts(datasetCase, protocolId)
  const responseId = `resp_mimicai_agent_${datasetCase.key}`
  const reasoningItem = {
    id: `rs_mimicai_${datasetCase.key}`,
    type: 'reasoning',
    summary: [{
      type: 'summary_text',
      text: 'Confirmed cache-heavy context and inspected the streaming frame density.',
    }],
    content: [{ type: 'reasoning_text', text: reasoning }],
    encrypted_content: 'c3ludGhldGljLXN0cmVhbWluZy1yZWFzb25pbmc',
  }
  const messageItem = {
    id: `msg_mimicai_agent_${datasetCase.key}`,
    type: 'message',
    status: 'completed',
    role: 'assistant',
    content: [{
      type: 'output_text',
      text: answer,
      annotations: [],
    }],
  }
  const usage = {
    input_tokens: datasetCase.inputTokens,
    input_tokens_details: { cached_tokens: datasetCase.cachedInputTokens },
    output_tokens: datasetCase.responseTokens,
    output_tokens_details: { reasoning_tokens: reasoningTokens },
    total_tokens: datasetCase.inputTokens + datasetCase.responseTokens,
  }
  const responseBody = {
    id: responseId,
    object: 'response',
    created_at: CREATED,
    status: 'completed',
    model,
    output_text: answer,
    output: [reasoningItem, messageItem],
    parallel_tool_calls: true,
    reasoning: { effort: datasetCase.workload === 'agent-long' ? 'high' : 'medium', summary: 'auto' },
    store: false,
    text: { verbosity: datasetCase.workload === 'agent-long' ? 'high' : 'medium' },
    usage,
  }
  const deltaPieces = Math.min(2000, Math.max(180, Math.ceil(datasetCase.responseTokens * 3.8)))
  const totalResponseChars = reasoning.length + answer.length
  const reasoningPieces = Math.max(
    80,
    Math.floor(deltaPieces * (reasoning.length / Math.max(1, totalResponseChars))),
  )
  const answerPieces = Math.max(80, deltaPieces - reasoningPieces)
  let sequence = 0
  const event = (type, payload) => {
    const data = { type, sequence_number: sequence, ...payload }
    sequence += 1
    return { event: type, data: JSON.stringify(data) }
  }
  const inProgress = { ...responseBody, status: 'in_progress', output: [], output_text: '' }
  const stream = [
    event('response.created', { response: inProgress }),
    event('response.in_progress', { response: inProgress }),
    event('response.output_item.added', {
      output_index: 0,
      item: { ...reasoningItem, content: [], summary: [] },
    }),
    ...splitTextExact(reasoning, reasoningPieces).map((piece) => event('response.reasoning_text.delta', {
      item_id: reasoningItem.id,
      output_index: 0,
      content_index: 0,
      delta: piece,
    })),
    event('response.reasoning_text.done', {
      item_id: reasoningItem.id,
      output_index: 0,
      content_index: 0,
      text: reasoning,
    }),
    event('response.output_item.done', {
      output_index: 0,
      item: reasoningItem,
    }),
    event('response.output_item.added', {
      output_index: 1,
      item: { ...messageItem, content: [] },
    }),
    event('response.content_part.added', {
      item_id: messageItem.id,
      output_index: 1,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] },
    }),
    ...splitTextExact(answer, answerPieces).map((piece) => event('response.output_text.delta', {
      item_id: messageItem.id,
      output_index: 1,
      content_index: 0,
      delta: piece,
      logprobs: [],
    })),
    event('response.output_text.done', {
      item_id: messageItem.id,
      output_index: 1,
      content_index: 0,
      text: answer,
      logprobs: [],
    }),
    event('response.content_part.done', {
      item_id: messageItem.id,
      output_index: 1,
      content_index: 0,
      part: { type: 'output_text', text: answer, annotations: [] },
    }),
    event('response.output_item.done', {
      output_index: 1,
      item: messageItem,
    }),
    event('response.completed', { response: responseBody }),
  ]
  return {
    requestBody,
    responseBody,
    stream,
    usage: agentUsage(datasetCase),
  }
}

function buildAgentAnthropicMessages(datasetCase) {
  const model = 'claude-mimicai'
  const protocolId = 'anthropic-messages'
  const requestBody = buildAgentAnthropicRequest(datasetCase, protocolId, model)
  const { answer } = agentResponseParts(datasetCase, protocolId, false)
  const uncachedInput = Math.max(0, datasetCase.inputTokens - datasetCase.cachedInputTokens)
  const nativeUsage = {
    input_tokens: uncachedInput,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: datasetCase.cachedInputTokens,
    output_tokens: datasetCase.responseTokens,
  }
  const responseBody = {
    id: `msg_mimicai_agent_${datasetCase.key}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [{ type: 'text', text: answer }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: nativeUsage,
  }
  const pieces = Math.min(800, Math.max(64, Math.ceil(datasetCase.responseTokens)))
  const stream = [
    {
      event: 'message_start',
      data: JSON.stringify({
        type: 'message_start',
        message: {
          ...responseBody,
          content: [],
          stop_reason: null,
          usage: {
            ...nativeUsage,
            output_tokens: 0,
          },
        },
      }),
    },
    {
      event: 'content_block_start',
      data: JSON.stringify({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'text', text: '' },
      }),
    },
    ...splitTextExact(answer, pieces).map((piece) => ({
      event: 'content_block_delta',
      data: JSON.stringify({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: piece },
      }),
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
        usage: { output_tokens: datasetCase.responseTokens },
      }),
    },
    { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
  ]
  return {
    requestBody,
    responseBody,
    stream,
    usage: agentUsage(datasetCase),
  }
}

function buildAgentGoogleGemini(datasetCase) {
  const model = 'gemini-mimicai-demo'
  const protocolId = 'google-gemini'
  const requestBody = buildAgentGeminiRequest(datasetCase, protocolId, model)
  const { answer } = agentResponseParts(datasetCase, protocolId, false)
  const usageMetadata = {
    promptTokenCount: datasetCase.inputTokens,
    cachedContentTokenCount: datasetCase.cachedInputTokens,
    candidatesTokenCount: datasetCase.responseTokens,
    totalTokenCount: datasetCase.inputTokens + datasetCase.responseTokens,
  }
  const responseBody = {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text: answer }] },
      finishReason: 'STOP',
    }],
    usageMetadata,
  }
  const pieces = Math.min(800, Math.max(64, Math.ceil(datasetCase.responseTokens * 1.2)))
  const answerPieces = splitTextExact(answer, pieces)
  const stream = [
    ...answerPieces.map((piece, index) => ({
      data: JSON.stringify({
        modelVersion: model,
        candidates: [{
          content: { role: 'model', parts: [{ text: piece }] },
          ...(index === answerPieces.length - 1 ? { finishReason: 'STOP' } : {}),
        }],
        ...(index === answerPieces.length - 1 ? { usageMetadata } : {}),
      }),
    })),
  ]
  return {
    requestBody,
    responseBody,
    stream,
    usage: agentUsage(datasetCase),
  }
}

function requestMessages(datasetCase, model, protocolName) {
  const context = contextText(`${protocolName}-${datasetCase.key}`, datasetCase.requestChars)
  return {
    context,
    prompt: `Summarize the gateway replay requirements for ${datasetCase.key} in one short paragraph.`,
  }
}

function buildOpenAiChatCompletions(datasetCase) {
  if (datasetCase.workload !== undefined) return buildAgentOpenAiChatCompletions(datasetCase)
  const model = 'mimicai-demo'
  const { context, prompt } = requestMessages(datasetCase, model, 'openai-chat-completions')
  const text = responseText(`openai-chat-completions-${datasetCase.key}`, datasetCase.responseTokens)
  const inputTokens = Math.max(4, Math.ceil(JSON.stringify(context).length / 4))
  const usage = {
    prompt_tokens: inputTokens,
    completion_tokens: datasetCase.responseTokens,
    total_tokens: inputTokens + datasetCase.responseTokens,
  }
  const responseBody = {
    id: `chatcmpl-mimicai-${datasetCase.key}`,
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
  const chunks = splitText(text, chunkCount(datasetCase.responseTokens))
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
        ...(datasetCase.requestChars > 256 ? [{ role: 'system', content: context }] : []),
        { role: 'user', content: prompt },
      ],
    },
    responseBody,
    stream,
    usage: {
      inputUnits: inputTokens,
      outputUnits: datasetCase.responseTokens,
      totalUnits: inputTokens + datasetCase.responseTokens,
    },
  }
}

function buildOpenAiResponses(datasetCase) {
  if (datasetCase.workload !== undefined) return buildAgentOpenAiResponses(datasetCase)
  const model = 'gpt-mimicai-demo'
  const { context, prompt } = requestMessages(datasetCase, model, 'openai-responses')
  const text = responseText(`openai-responses-${datasetCase.key}`, datasetCase.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usage = {
    input_tokens: inputTokens,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: datasetCase.responseTokens,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: inputTokens + datasetCase.responseTokens,
  }
  const responseBody = {
    id: `resp_mimicai_${datasetCase.key}`,
    object: 'response',
    created_at: CREATED,
    status: 'completed',
    model,
    output_text: text,
    output: [{
      id: `msg_mimicai_${datasetCase.key}`,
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
    ...splitText(text, chunkCount(datasetCase.responseTokens)).map((piece) => ({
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
      input: datasetCase.requestChars > 256 ? `${context}\n\nQuestion: ${prompt}` : prompt,
    },
    responseBody,
    stream,
    usage: {
      inputUnits: inputTokens,
      outputUnits: datasetCase.responseTokens,
      totalUnits: inputTokens + datasetCase.responseTokens,
    },
  }
}

function buildAnthropicMessages(datasetCase) {
  if (datasetCase.workload !== undefined) return buildAgentAnthropicMessages(datasetCase)
  const model = 'claude-mimicai'
  const { context, prompt } = requestMessages(datasetCase, model, 'anthropic-messages')
  const text = responseText(`anthropic-messages-${datasetCase.key}`, datasetCase.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usage = { input_tokens: inputTokens, output_tokens: datasetCase.responseTokens }
  const responseBody = {
    id: `msg_mimicai_${datasetCase.key}`,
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
    ...splitText(text, chunkCount(datasetCase.responseTokens)).map((piece) => ({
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
        usage: { output_tokens: datasetCase.responseTokens },
      }),
    },
    { event: 'message_stop', data: JSON.stringify({ type: 'message_stop' }) },
  ]
  return {
    requestBody: {
      model,
      max_tokens: Math.max(16, datasetCase.responseTokens),
      stream: true,
      ...(datasetCase.requestChars > 256 ? { system: context } : {}),
      messages: [{ role: 'user', content: prompt }],
    },
    responseBody,
    stream,
    usage: {
      inputUnits: inputTokens,
      outputUnits: datasetCase.responseTokens,
      totalUnits: inputTokens + datasetCase.responseTokens,
    },
  }
}

function buildGoogleGemini(datasetCase) {
  if (datasetCase.workload !== undefined) return buildAgentGoogleGemini(datasetCase)
  const model = 'gemini-mimicai-demo'
  const { context, prompt } = requestMessages(datasetCase, model, 'google-gemini')
  const text = responseText(`google-gemini-${datasetCase.key}`, datasetCase.responseTokens)
  const inputTokens = Math.max(4, Math.ceil((context.length + prompt.length) / 4))
  const usageMetadata = {
    promptTokenCount: inputTokens,
    candidatesTokenCount: datasetCase.responseTokens,
    totalTokenCount: inputTokens + datasetCase.responseTokens,
  }
  const responseBody = {
    modelVersion: model,
    candidates: [{
      content: { role: 'model', parts: [{ text }] },
      finishReason: 'STOP',
    }],
    usageMetadata,
  }
  const chunks = splitText(text, chunkCount(datasetCase.responseTokens))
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
      ...(datasetCase.requestChars > 256
        ? { systemInstruction: { parts: [{ text: context }] } }
        : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: Math.max(16, datasetCase.responseTokens) },
    },
    responseBody,
    stream,
    usage: {
      inputUnits: inputTokens,
      outputUnits: datasetCase.responseTokens,
      totalUnits: inputTokens + datasetCase.responseTokens,
    },
  }
}

function caseTags(datasetCase) {
  const base = [
    'official',
    'case',
    `request-${datasetCase.requestSize}`,
    `response-${datasetCase.responseSize}`,
  ]
  if (datasetCase.workload === undefined) return base
  return [
    ...base,
    datasetCase.workload,
    `percentile-${datasetCase.percentile}`,
    'cache-heavy',
    'tool-session',
  ]
}

function caseTiming(protocolId, datasetCase) {
  if (datasetCase.workload === undefined) {
    return {
      latencyMilliseconds: 300,
      totalDurationMilliseconds: Math.round(300 + (datasetCase.responseTokens / 40) * 1000),
    }
  }
  return AGENT_TIMING[protocolId][datasetCase.percentile]
}

async function main() {
  for (const protocol of PROTOCOLS) {
    for (const datasetCase of CASES) {
      const name = `${protocol.id}-${datasetCase.key}`
      const tags = caseTags(datasetCase)
      const entryCount = datasetCase.entryCount ?? 1
      const entries = Array.from({ length: entryCount }, (_, variant) => {
        const variantCase = variant === 0
          ? datasetCase
          : {
              ...datasetCase,
              key: `${datasetCase.key}-${String(variant + 1).padStart(2, '0')}`,
            }
        const built = protocol.build(variantCase)
        return {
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
          timing: caseTiming(protocol.id, variantCase),
          tags: ['official', variantCase.key, ...tags.slice(2)],
        }
      })
      const dataset = {
        schemaVersion: 1,
        name,
        title: `${protocol.title} · ${datasetCase.title}`,
        description: datasetCase.description,
        protocol: protocol.id,
        version: DATASET_VERSION,
        tags,
        entries,
      }
      const target = join(DATA_DIR, protocol.id, name, DATASET_VERSION, 'dataset.json')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8')
    }
  }
  console.log(`[official-datasets] wrote ${PROTOCOLS.length * CASES.length} protocol cases`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
