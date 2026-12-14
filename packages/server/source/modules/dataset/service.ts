import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { UserError } from '@errors'
import type { CassetteSummary } from '@modules/cassette/schema'
import type { CassetteService } from '@modules/cassette/service'
import { cassetteService } from '@modules/cassette/service'
import { runtimeConfig } from '@root/configs'
import { defineService } from '@taicode/common-server'

import type { DatasetCatalogFile, DatasetInstallBody, DatasetUploadBody, DatasetView } from './schema'
import {
  DatasetCatalogFileSchema,
  DatasetUploadBodySchema,
} from './schema'

export type DatasetService = ReturnType<typeof createDatasetService>

type Origin = 'builtin' | 'official'

interface CatalogEntry {
  id: string
  name: string
  title: string
  description: string | null
  file: string
  tags: string[]
  models: string[]
  entryCount: number | null
  origin: Origin
}

interface RemoteState {
  entries: CatalogEntry[]
  fetchedAt: Date | null
  error: string | null
}

const HERE = dirname(fileURLToPath(import.meta.url))

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** dataDir 允许相对路径；从 cwd 逐级向上找带 catalog.json 的目录，兼容 dev / build / Docker。 */
async function resolveDataDir(configured: string): Promise<string> {
  if (isAbsolute(configured)) return configured
  const bases = [
    process.cwd(),
    resolve(process.cwd(), '../..'),
    resolve(process.cwd(), '../../..'),
    resolve(HERE, '../../../..'),
  ]
  for (const base of bases) {
    const candidate = resolve(base, configured)
    try {
      await readFile(join(candidate, 'catalog.json'), 'utf8')
      return candidate
    } catch {
      // 继续尝试下一个候选目录
    }
  }
  return resolve(process.cwd(), configured)
}

function toEntry(raw: DatasetCatalogFile['datasets'][number], origin: Origin): CatalogEntry {
  return {
    id: raw.id,
    name: raw.name,
    title: raw.title,
    description: raw.description ?? null,
    file: raw.file,
    tags: raw.tags ?? [],
    models: raw.models ?? [],
    entryCount: raw.entryCount ?? null,
    origin,
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export function createDatasetService(
  dataDir: string,
  officialDatasetUrl: string | null,
  cassettes: CassetteService,
) {
  let resolvedDir: Promise<string> | null = null
  let remote: RemoteState = { entries: [], fetchedAt: null, error: null }

  function directory(): Promise<string> {
    if (resolvedDir === null) resolvedDir = resolveDataDir(dataDir)
    return resolvedDir
  }

  async function loadBuiltinCatalog(): Promise<CatalogEntry[]> {
    const dir = await directory()
    const text = await readFile(join(dir, 'catalog.json'), 'utf8').catch(() => null)
    if (text === null) return []
    const parsed = DatasetCatalogFileSchema.safeParse(JSON.parse(text))
    if (!parsed.success) {
      throw new UserError('DATASET_CATALOG_INVALID', { path: join(dir, 'catalog.json') }, '内置 catalog.json 格式不正确')
    }
    return parsed.data.datasets.map((entry) => toEntry(entry, 'builtin'))
  }

  async function refresh(): Promise<RemoteState> {
    if (officialDatasetUrl === null) {
      remote = { entries: [], fetchedAt: null, error: null }
      return remote
    }
    try {
      const payload = await fetchJson(officialDatasetUrl)
      const parsed = DatasetCatalogFileSchema.safeParse(payload)
      if (!parsed.success) throw new Error('catalog.json 格式不正确')
      remote = {
        entries: parsed.data.datasets.map((entry) => toEntry(entry, 'official')),
        fetchedAt: new Date(),
        error: null,
      }
    } catch (error) {
      remote = {
        entries: remote.entries,
        fetchedAt: remote.fetchedAt,
        error: error instanceof Error ? error.message : String(error),
      }
    }
    return remote
  }

  async function catalog(): Promise<CatalogEntry[]> {
    const builtin = await loadBuiltinCatalog()
    if (officialDatasetUrl !== null && remote.fetchedAt === null && remote.error === null) {
      await refresh()
    }
    const seen = new Set(builtin.map((entry) => entry.id))
    return [...builtin, ...remote.entries.filter((entry) => !seen.has(entry.id))]
  }

  async function installedMap(): Promise<Map<string, CassetteSummary>> {
    const list = await cassettes.list()
    return new Map(list.map((item) => [item.name, item]))
  }

  async function list(): Promise<{ datasets: DatasetView[], officialConfigured: boolean, remoteError: string | null, remoteFetchedAt: string | null }> {
    const [entries, installed] = await Promise.all([catalog(), installedMap()])
    const datasets = entries.map((entry): DatasetView => {
      const summary = installed.get(entry.name) ?? null
      return {
        id: entry.id,
        name: entry.name,
        title: entry.title,
        description: entry.description,
        file: entry.file,
        tags: entry.tags,
        models: entry.models,
        entryCount: entry.entryCount,
        origin: entry.origin,
        installed: summary !== null,
        installedEntryCount: summary?.entryCount ?? null,
        installedUpdatedTime: summary?.updatedTime ?? null,
      }
    })
    return {
      datasets,
      officialConfigured: officialDatasetUrl !== null,
      remoteError: remote.error,
      remoteFetchedAt: remote.fetchedAt?.toISOString() ?? null,
    }
  }

  async function readCassetteFile(entry: CatalogEntry): Promise<unknown> {
    if (entry.origin === 'official') {
      if (officialDatasetUrl === null) throw new UserError('OFFICIAL_SOURCE_NOT_CONFIGURED', {}, '未配置 MIMICAI_OFFICIAL_DATASET_URL')
      const fileUrl = new URL(entry.file, officialDatasetUrl).toString()
      return fetchJson(fileUrl)
    }
    const dir = await directory()
    const text = await readFile(join(dir, entry.file), 'utf8')
    return JSON.parse(text) as unknown
  }

  function entriesOf(payload: unknown): unknown[] {
    if (Array.isArray(payload)) return payload
    if (isRecord(payload) && Array.isArray(payload.entries)) return payload.entries
    throw new UserError('DATASET_FILE_INVALID', {}, '数据集文件必须是 cassette 对象（含 entries）或 entry 数组')
  }

  async function install(body: DatasetInstallBody): Promise<CassetteSummary> {
    const entries = await catalog()
    const entry = entries.find((candidate) => candidate.id === body.id || candidate.name === body.id)
    if (entry === undefined) throw new UserError('DATASET_NOT_FOUND', { id: body.id })

    const payload = await readCassetteFile(entry)
    const source = entry.origin === 'official' ? 'official' : 'builtin'
    return cassettes.importCassette({
      name: entry.name,
      description: entry.description ?? entry.title,
      source,
      replace: body.replace,
      entries: entriesOf(payload),
    })
  }

  async function upload(body: DatasetUploadBody): Promise<CassetteSummary> {
    const parsed = DatasetUploadBodySchema.parse(body)
    return cassettes.importCassette({
      name: parsed.name,
      description: parsed.description,
      source: 'upload',
      replace: parsed.replace,
      entries: parsed.entries,
    })
  }

  async function remove(name: string): Promise<boolean> {
    return cassettes.remove(name)
  }

  return {
    list,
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
