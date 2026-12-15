import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SystemError, UserError } from '@errors'
import { resolveDataDirectory } from '@helpers/data-directory'
import { DEFAULT_DATASET_VERSION, sha256Buffer } from '@helpers/dataset'
import type { CassetteSummary } from '@modules/cassette/schema'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import { runtimeConfig } from '@root/configs'
import { getBuiltinProtocol, listBuiltinProtocols } from '@root/protocols'
import { defineService } from '@taicode/common-server'

import type {
  DatasetCassetteFile,
  DatasetCatalogFile,
  DatasetInstallBody,
  DatasetSource,
  DatasetUploadBody,
  DatasetView,
} from './schema'
import {
  DatasetCassetteFileSchema,
  DatasetCatalogFileSchema,
  DatasetUploadBodySchema,
} from './schema'

export type DatasetService = ReturnType<typeof createDatasetService>

type Origin = 'builtin' | 'official' | 'upload'

interface CatalogEntry {
  id: string
  name: string
  title: string
  description: string | null
  file: string
  protocol: string
  version: string
  sha256: string
  requestPath: string | null
  requestBytes: number
  responseBytes: number
  tags: string[]
  models: string[]
  entryCount: number | null
  origin: Exclude<Origin, 'upload'>
}

interface CatalogState {
  entries: CatalogEntry[]
}

interface RemoteState {
  entries: CatalogEntry[]
  fetchedAt: Date | null
  error: string | null
}

function toEntries(
  rawDatasets: DatasetCatalogFile['datasets'],
  origin: CatalogEntry['origin'],
): CatalogEntry[] {
  return rawDatasets.map((raw) => ({
    id: raw.id,
    name: raw.name,
    title: raw.title,
    description: raw.description ?? null,
    file: raw.file,
    protocol: raw.protocol,
    version: raw.version,
    sha256: raw.sha256,
    requestPath: raw.requestPath ?? null,
    requestBytes: raw.requestBytes ?? 0,
    responseBytes: raw.responseBytes ?? 0,
    tags: raw.tags ?? [],
    models: raw.models ?? [],
    entryCount: raw.entryCount ?? null,
    origin,
  }))
}

function parseCatalog(payload: unknown, origin: CatalogEntry['origin'], path?: string): CatalogState {
  const parsed = DatasetCatalogFileSchema.safeParse(payload)
  if (!parsed.success) {
    throw new UserError(
      'DATASET_CATALOG_INVALID',
      { path: path ?? origin, issues: parsed.error.issues.map((issue) => issue.message) },
      `${origin === 'builtin' ? '内置' : '官方'} index.json 格式不正确`,
    )
  }
  const registered = new Set(listBuiltinProtocols().map((protocol) => protocol.id))
  const unsupported = [...new Set(
    parsed.data.datasets
      .map((dataset) => dataset.protocol)
      .filter((protocol) => !registered.has(protocol)),
  )]
  if (unsupported.length > 0) {
    throw new UserError(
      'UNSUPPORTED_PROTOCOL',
      { protocols: unsupported },
      `index.json 包含未在代码注册表中登记的协议：${unsupported.join('、')}`,
    )
  }
  return {
    entries: toEntries(parsed.data.datasets, origin),
  }
}

function versionParts(version: string): { core: number[]; prerelease: string | null } {
  const withoutBuild = version.split('+')[0]
  const separator = withoutBuild.indexOf('-')
  const core = (separator < 0 ? withoutBuild : withoutBuild.slice(0, separator))
    .split('.')
    .map((part) => Number(part) || 0)
  const prerelease = separator < 0 ? null : withoutBuild.slice(separator + 1)
  return { core, prerelease }
}

/** 仅用于比较已通过 SemVer 校验的数据集版本。 */
export function compareDatasetVersions(left: string, right: string): number {
  const a = versionParts(left)
  const b = versionParts(right)
  const length = Math.max(a.core.length, b.core.length)
  for (let index = 0; index < length; index += 1) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0)
    if (difference !== 0) return difference
  }
  if (a.prerelease === b.prerelease) return 0
  if (a.prerelease === null) return 1
  if (b.prerelease === null) return -1
  return a.prerelease.localeCompare(b.prerelease)
}

function requireHttpUrl(value: string, base?: string): URL {
  let url: URL
  try {
    url = base === undefined ? new URL(value) : new URL(value, base)
  } catch (cause) {
    throw new SystemError(
      'CONFIGURATION_ERROR',
      { configKey: base === undefined ? 'MIMICAI_OFFICIAL_DATASET_URL' : 'dataset.file', reason: `无效 URL：${value}`, cause },
      `无效 URL：${value}`,
    )
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SystemError(
      'CONFIGURATION_ERROR',
      { configKey: base === undefined ? 'MIMICAI_OFFICIAL_DATASET_URL' : 'dataset.file', reason: `仅支持 HTTP(S) 地址：${url}` },
      `仅支持 HTTP(S) 地址：${url}`,
    )
  }
  return url
}

async function fetchBytes(url: URL): Promise<Buffer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } })
    if (!response.ok) {
      throw new SystemError(
        'EXTERNAL_SERVICE_ERROR',
        { service: 'dataset', operation: 'fetch', url: url.toString(), statusCode: response.status },
        `HTTP ${response.status}`,
      )
    }
    return Buffer.from(await response.arrayBuffer())
  } catch (error) {
    if (SystemError.is(error)) throw error
    throw new SystemError(
      'EXTERNAL_SERVICE_ERROR',
      { service: 'dataset', operation: 'fetch', url: url.toString(), cause: error },
      error instanceof Error ? error.message : String(error),
    )
  } finally {
    clearTimeout(timer)
  }
}

async function fetchJson(url: URL): Promise<unknown> {
  const buffer = await fetchBytes(url)
  return JSON.parse(buffer.toString('utf8')) as unknown
}

export function createDatasetService(
  dataDir: string,
  officialDatasetUrl: string | null,
  cassettes: CassetteService,
) {
  let resolvedDir: Promise<string> | null = null
  let remote: RemoteState = { entries: [], fetchedAt: null, error: null }
  let refreshInFlight: Promise<RemoteState> | null = null

  function directory(): Promise<string> {
    if (resolvedDir === null) resolvedDir = resolveDataDirectory(dataDir)
    return resolvedDir
  }

  async function loadBuiltinCatalog(): Promise<CatalogState> {
    const dir = await directory()
    const indexPath = join(dir, 'index.json')
    const text = await readFile(indexPath, 'utf8').catch(() => null)
    if (text === null) return { entries: [] }
    let payload: unknown
    try {
      payload = JSON.parse(text) as unknown
    } catch {
      throw new UserError('DATASET_CATALOG_INVALID', { path: indexPath }, '内置 index.json 不是有效 JSON')
    }
    return parseCatalog(payload, 'builtin', indexPath)
  }

  async function performRefresh(): Promise<RemoteState> {
    if (officialDatasetUrl === null) {
      remote = { entries: [], fetchedAt: null, error: null }
      return remote
    }
    try {
      const payload = await fetchJson(requireHttpUrl(officialDatasetUrl))
      const catalog = parseCatalog(payload, 'official')
      remote = {
        entries: catalog.entries,
        fetchedAt: new Date(),
        error: null,
      }
    } catch (error) {
      remote = {
        ...remote,
        error: error instanceof Error ? error.message : String(error),
      }
    }
    return remote
  }

  function refresh(): Promise<RemoteState> {
    if (refreshInFlight !== null) return refreshInFlight
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null
    })
    return refreshInFlight
  }

  async function ensureRemoteLoaded(): Promise<void> {
    if (officialDatasetUrl !== null && remote.fetchedAt === null && remote.error === null) {
      await refresh()
    }
  }

  async function catalogState(): Promise<CatalogState> {
    const builtin = await loadBuiltinCatalog()
    await ensureRemoteLoaded()
    const byId = new Map(builtin.entries.map((entry) => [entry.id, entry]))
    for (const candidate of remote.entries) {
      const existing = byId.get(candidate.id)
      if (
        existing === undefined
        || compareDatasetVersions(candidate.version, existing.version) > 0
        || (candidate.version === existing.version && candidate.sha256 !== existing.sha256)
      ) {
        byId.set(candidate.id, candidate)
      }
    }
    return {
      entries: [...byId.values()],
    }
  }

  async function installedMap(): Promise<Map<string, CassetteSummary>> {
    const list = await cassettes.list()
    return new Map(list.map((item) => [item.name, item]))
  }

  function updateAvailable(entry: CatalogEntry, installed: CassetteSummary | null): boolean {
    if (installed === null) return false
    const versionOrder = compareDatasetVersions(entry.version, installed.version)
    if (versionOrder > 0) return true
    return versionOrder === 0
      && installed.sha256 !== null
      && installed.sha256.toLowerCase() !== entry.sha256.toLowerCase()
  }

  async function list(): Promise<DatasetView[]> {
    const [catalog, installed] = await Promise.all([catalogState(), installedMap()])
    const protocols = listBuiltinProtocols()
    const protocolMap = new Map(protocols.map((protocol) => [protocol.id, protocol]))
    const catalogNames = new Set(catalog.entries.map((entry) => entry.name))

    const datasets = catalog.entries.map((entry): DatasetView => {
      const summary = installed.get(entry.name) ?? null
      const protocol = protocolMap.get(entry.protocol)
      if (protocol === undefined) {
        throw new UserError(
          'UNSUPPORTED_PROTOCOL',
          { protocol: entry.protocol },
          `协议「${entry.protocol}」未在代码注册表中登记`,
        )
      }
      return {
        id: entry.id,
        name: entry.name,
        title: entry.title,
        description: entry.description,
        file: entry.file,
        protocol: entry.protocol,
        protocolTitle: protocol.title,
        version: entry.version,
        sha256: entry.sha256,
        requestPath: entry.requestPath,
        requestBytes: entry.requestBytes,
        responseBytes: entry.responseBytes,
        tags: entry.tags,
        models: entry.models,
        entryCount: entry.entryCount,
        origin: entry.origin,
        installed: summary !== null,
        installedVersion: summary?.version ?? null,
        installedSha256: summary?.sha256 ?? null,
        updateAvailable: updateAvailable(entry, summary),
        installedEntryCount: summary?.entryCount ?? null,
        installedUpdatedTime: summary?.updatedTime ?? null,
      }
    })

    for (const summary of installed.values()) {
      if (catalogNames.has(summary.name)) continue
      const protocol = protocolMap.get(summary.protocol)
      if (protocol === undefined) continue
      const origin: Origin = summary.source === 'builtin' || summary.source === 'official'
        ? summary.source
        : 'upload'
      datasets.push({
        id: summary.name,
        name: summary.name,
        title: summary.name,
        description: summary.description,
        file: '',
        protocol: summary.protocol,
        protocolTitle: protocol.title,
        version: summary.version,
        sha256: summary.sha256 ?? '',
        requestPath: summary.requestPath,
        requestBytes: summary.requestBytes,
        responseBytes: summary.responseBytes,
        tags: [],
        models: summary.models,
        entryCount: summary.entryCount,
        origin,
        installed: true,
        installedVersion: summary.version,
        installedSha256: summary.sha256,
        updateAvailable: false,
        installedEntryCount: summary.entryCount,
        installedUpdatedTime: summary.updatedTime,
      })
    }

    return datasets
  }

  async function source(): Promise<DatasetSource> {
    await ensureRemoteLoaded()
    return {
      officialConfigured: officialDatasetUrl !== null,
      officialUrl: officialDatasetUrl,
      remoteError: remote.error,
      remoteFetchedAt: remote.fetchedAt?.toISOString() ?? null,
    }
  }

  async function readCassetteFile(entry: CatalogEntry): Promise<DatasetCassetteFile> {
    let bytes: Buffer
    if (entry.origin === 'official') {
      if (officialDatasetUrl === null) {
        throw new UserError('OFFICIAL_SOURCE_NOT_CONFIGURED', {}, '未配置 MIMICAI_OFFICIAL_DATASET_URL')
      }
      bytes = await fetchBytes(requireHttpUrl(entry.file, officialDatasetUrl))
    } else {
      const dir = await directory()
      const path = join(dir, entry.file)
      try {
        bytes = await readFile(path)
      } catch (cause) {
        throw new SystemError(
          'UNKNOWN_ERROR',
          { module: 'dataset', operation: 'readFile', cause },
          `无法读取数据集文件：${path}`,
        )
      }
    }

    const checksum = sha256Buffer(bytes)
    if (checksum !== entry.sha256.toLowerCase()) {
      throw new UserError(
        'DATASET_CHECKSUM_MISMATCH',
        { id: entry.id, expected: entry.sha256, actual: checksum },
        `数据集「${entry.id}」SHA-256 校验失败`,
      )
    }

    let payload: unknown
    try {
      payload = JSON.parse(bytes.toString('utf8')) as unknown
    } catch {
      throw new UserError('DATASET_FILE_INVALID', { id: entry.id }, '数据集文件不是有效 JSON')
    }
    const parsed = DatasetCassetteFileSchema.safeParse(payload)
    if (!parsed.success) {
      throw new UserError(
        'DATASET_FILE_INVALID',
        { id: entry.id, issues: parsed.error.issues.map((issue) => issue.message) },
        '数据集文件缺少协议、版本或 entries',
      )
    }
    if (parsed.data.name !== entry.name) {
      throw new UserError('DATASET_METADATA_MISMATCH', { id: entry.id }, '数据集文件中的 name 与索引不一致')
    }
    if (parsed.data.protocol !== entry.protocol) {
      throw new UserError('DATASET_METADATA_MISMATCH', { id: entry.id }, '数据集文件中的 protocol 与索引不一致')
    }
    if (parsed.data.version !== entry.version) {
      throw new UserError('DATASET_METADATA_MISMATCH', { id: entry.id }, '数据集文件中的 version 与索引不一致')
    }
    return parsed.data
  }

  async function install(datasetId: string, body: DatasetInstallBody): Promise<CassetteSummary> {
    const catalog = await catalogState()
    const entry = catalog.entries.find((candidate) => candidate.id === datasetId || candidate.name === datasetId)
    if (entry === undefined) throw new UserError('DATASET_NOT_FOUND', { id: datasetId })

    const file = await readCassetteFile(entry)
    if (getBuiltinProtocol(entry.protocol) === null) {
      throw new UserError(
        'UNSUPPORTED_PROTOCOL',
        { protocol: entry.protocol },
        `协议「${entry.protocol}」未在代码注册表中登记`,
      )
    }
    return cassettes.importCassette({
      name: entry.name,
      description: file.description ?? entry.description ?? entry.title,
      source: entry.origin,
      protocol: entry.protocol,
      version: entry.version,
      sha256: entry.sha256,
      replace: body.replace,
      entries: file.entries,
    })
  }

  async function upload(body: DatasetUploadBody): Promise<CassetteSummary> {
    const parsed = DatasetUploadBodySchema.parse(body)
    return cassettes.importCassette({
      name: parsed.name,
      description: parsed.description,
      source: 'upload',
      ...(parsed.protocol === undefined ? {} : { protocol: parsed.protocol }),
      version: parsed.version ?? DEFAULT_DATASET_VERSION,
      replace: parsed.replace,
      entries: parsed.entries,
    })
  }

  async function remove(name: string): Promise<boolean> {
    return cassettes.remove(name)
  }

  return {
    list,
    source,
    refresh: async () => {
      const state = await refresh()
      return {
        officialConfigured: officialDatasetUrl !== null,
        count: state.entries.length,
        fetchedAt: state.fetchedAt?.toISOString() ?? null,
        error: state.error,
      }
    },
    install,
    upload,
    remove,
    async dispose() {},
  }
}

export const datasetService = defineService({
  name: 'dataset',
  uses: [runtimeConfig, cassetteService] as const,
  create: (ctx) => createDatasetService(
    ctx.configs.runtime.dataDir,
    ctx.configs.runtime.officialDatasetUrl,
    ctx.services.cassette,
  ),
})
