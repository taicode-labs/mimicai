#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { summarizeDatasetLoadShape } from '../packages/server/source/modules/dataset-revision/load-shape.ts'
import { getProtocolAdapter, listBuiltinProtocols } from '../packages/server/source/protocols/index.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DATA_DIR = join(ROOT, 'data')
const INDEX_PATH = join(DATA_DIR, 'index.json')
const DATASET_ROOT = join(DATA_DIR, 'protocols')
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const PROTOCOL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const REGISTERED_PROTOCOLS = new Set(listBuiltinProtocols().map((protocol) => protocol.id))

function fail(message) {
  throw new Error(`[dataset-index] ${message}`)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareVersion(left, right) {
  const parse = (version) => {
    const withoutBuild = version.split('+')[0]
    const separator = withoutBuild.indexOf('-')
    return {
      core: (separator < 0 ? withoutBuild : withoutBuild.slice(0, separator)).split('.').map(Number),
      prerelease: separator < 0 ? null : withoutBuild.slice(separator + 1),
    }
  }
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < 3; index += 1) {
    const difference = a.core[index] - b.core[index]
    if (difference !== 0) return difference
  }
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease === null) return 1
  if (b.prerelease === null) return -1
  return a.prerelease.localeCompare(b.prerelease)
}

async function findDatasetFiles(directory) {
  const found = []
  const entries = await readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      found.push(...await findDatasetFiles(path))
    } else if (entry.isFile() && entry.name === 'dataset.json') {
      found.push(path)
    }
  }
  return found
}

function modelsOf(entries) {
  const models = new Set()
  for (const raw of entries) {
    if (!isRecord(raw)) continue
    const request = isRecord(raw.request) ? raw.request : raw
    const body = isRecord(request.body) ? request.body : null
    if (body !== null && typeof body.model === 'string' && body.model.trim() !== '') {
      models.add(body.model.trim())
      continue
    }
    if (typeof request.path === 'string') {
      const matched = request.path.match(/\/models\/([^/:?]+)/)
      if (matched !== null) models.add(decodeURIComponent(matched[1]))
    }
  }
  return [...models].sort()
}

function serializedBytes(value) {
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8')
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
}

function sseBytes(event) {
  if (!isRecord(event)) return 0
  const lines = []
  if (typeof event.event === 'string') lines.push(`event: ${event.event}`)
  if (typeof event.id === 'string') lines.push(`id: ${event.id}`)
  if (typeof event.retry === 'number') lines.push(`retry: ${event.retry}`)
  if (typeof event.data === 'string') {
    for (const line of event.data.split('\n')) lines.push(`data: ${line}`)
  }
  return Buffer.byteLength(`${lines.join('\n')}\n\n`, 'utf8')
}

function trafficOf(entries) {
  let requestBytes = 0
  let responseBytes = 0
  let requestPath = null
  for (const raw of entries) {
    if (!isRecord(raw)) continue
    const request = isRecord(raw.request) ? raw.request : {}
    const response = isRecord(raw.response) ? raw.response : {}
    if (requestPath === null && typeof request.path === 'string') requestPath = request.path
    requestBytes = Math.max(requestBytes, serializedBytes(request.body))
    if (Array.isArray(response.stream)) {
      responseBytes = Math.max(responseBytes, response.stream.reduce((sum, event) => sum + sseBytes(event), 0))
    } else if (typeof response.stream === 'string') {
      responseBytes = Math.max(responseBytes, Buffer.byteLength(response.stream, 'utf8'))
    } else {
      responseBytes = Math.max(responseBytes, serializedBytes(response.body))
    }
  }
  return { requestPath, requestBytes, responseBytes }
}

async function readDataset(path) {
  const pathParts = relative(DATA_DIR, path).split(sep).join('/').split('/')
  if (pathParts.length !== 5 || pathParts[0] !== 'protocols' || pathParts[4] !== 'dataset.json') {
    fail(`数据集路径必须为 protocols/<protocol>/<name>/<version>/dataset.json：${path}`)
  }
  const [, protocol, name, version] = pathParts
  if (!PROTOCOL_ID.test(protocol)) fail(`协议 ID 不合法：${protocol}`)
  if (!REGISTERED_PROTOCOLS.has(protocol)) {
    fail(`协议未在代码 ProtocolAdapter 注册表中登记：${protocol}`)
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) fail(`数据集目录名不合法：${name}`)
  if (!SEMVER.test(version)) fail(`版本目录不是 SemVer：${version}`)

  const bytes = await readFile(path)
  let payload
  try {
    payload = JSON.parse(bytes.toString('utf8'))
  } catch {
    fail(`不是有效 JSON：${relative(ROOT, path)}`)
  }
  if (!isRecord(payload)) fail(`数据集必须是对象：${relative(ROOT, path)}`)
  if (payload.schemaVersion !== 1) fail(`schemaVersion 必须为 1：${relative(ROOT, path)}`)
  if (payload.protocol !== protocol) fail(`dataset.protocol 与目录不一致：${relative(ROOT, path)}`)
  if (payload.name !== name) fail(`dataset.name 与目录不一致：${relative(ROOT, path)}`)
  if (payload.version !== version) fail(`dataset.version 与目录不一致：${relative(ROOT, path)}`)
  if (typeof payload.title !== 'string' || payload.title.trim() === '') {
    fail(`dataset.title 不能为空：${relative(ROOT, path)}`)
  }
  if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
    fail(`dataset.entries 至少需要 1 条：${relative(ROOT, path)}`)
  }
  const tags = Array.isArray(payload.tags)
    ? payload.tags.filter((tag) => typeof tag === 'string' && tag.trim() !== '')
    : []
  const traffic = trafficOf(payload.entries)
  const loadShape = summarizeDatasetLoadShape(payload.entries, getProtocolAdapter(protocol))

  return {
    id: name,
    name,
    title: payload.title.trim(),
    ...(typeof payload.description === 'string' ? { description: payload.description } : {}),
    protocol,
    version,
    file: relative(DATA_DIR, path).split(sep).join('/'),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    tags,
    models: modelsOf(payload.entries),
    entryCount: payload.entries.length,
    loadShape,
    ...traffic,
  }
}

async function main() {
  const write = process.argv.includes('--write')
  const check = process.argv.includes('--check') || !write
  const index = JSON.parse(await readFile(INDEX_PATH, 'utf8'))
  if (!isRecord(index) || index.schemaVersion !== 1 || !Array.isArray(index.datasets)) {
    fail('data/index.json 必须包含 schemaVersion=1 与 datasets')
  }
  if ('protocols' in index) fail('data/index.json 不应声明 protocols；协议只由代码 ProtocolAdapter 注册表提供')
  if (!SEMVER.test(index.version)) fail('data/index.json 的 version 必须是 SemVer')

  const files = await findDatasetFiles(DATASET_ROOT)
  const scanned = await Promise.all(files.map((path) => readDataset(path)))
  const latest = new Map()
  for (const item of scanned) {
    const existing = latest.get(item.id)
    if (existing === undefined) {
      latest.set(item.id, item)
      continue
    }
    if (existing.protocol !== item.protocol) {
      fail(`同名数据集声明了不同协议：${item.id}`)
    }
    const order = compareVersion(item.version, existing.version)
    if (order > 0) latest.set(item.id, item)
    if (order === 0) fail(`同一版本存在重复数据集：${item.id}@${item.version}`)
  }
  const datasets = [...latest.values()].sort((left, right) => {
    const protocolOrder = left.protocol.localeCompare(right.protocol)
    return protocolOrder !== 0 ? protocolOrder : left.id.localeCompare(right.id)
  })

  const current = JSON.stringify(index.datasets ?? [])
  const next = JSON.stringify(datasets)
  if (current === next) {
    if (check) console.log(`[dataset-index] ok (${datasets.length} datasets)`)
    return
  }
  if (check) fail('data/index.json 已过期，请执行 pnpm run data:build 并提交更新')

  const nextIndex = {
    schemaVersion: index.schemaVersion,
    version: index.version,
    updatedTime: new Date().toISOString(),
    datasets,
  }
  await writeFile(INDEX_PATH, `${JSON.stringify(nextIndex, null, 2)}\n`, 'utf8')
  console.log(`[dataset-index] updated data/index.json (${datasets.length} datasets)`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
