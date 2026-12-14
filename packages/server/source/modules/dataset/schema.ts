import { DatasetChecksumSchema, DatasetVersionSchema } from '@helpers/dataset'
import { ProtocolDescriptorSchema, ProtocolIdSchema } from '@root/protocols'
import { z } from 'zod'

export const DatasetOriginSchema = z.enum(['builtin', 'official', 'upload'])

export const DatasetViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  file: z.string(),
  protocol: z.string(),
  protocolTitle: z.string(),
  version: z.string(),
  sha256: z.string(),
  requestPath: z.string().nullable(),
  requestBytes: z.number().int(),
  responseBytes: z.number().int(),
  tags: z.array(z.string()),
  models: z.array(z.string()),
  entryCount: z.number().int().nullable(),
  origin: DatasetOriginSchema,
  installed: z.boolean(),
  installedVersion: z.string().nullable(),
  installedSha256: z.string().nullable(),
  updateAvailable: z.boolean(),
  installedEntryCount: z.number().int().nullable(),
  installedUpdatedTime: z.string().nullable(),
})

export type DatasetView = z.infer<typeof DatasetViewSchema>

export const DatasetCatalogFileSchema = z.object({
  schemaVersion: z.literal(1),
  version: DatasetVersionSchema,
  updatedTime: z.string().datetime().optional(),
  protocols: z.array(ProtocolDescriptorSchema).default([]),
  datasets: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    protocol: ProtocolIdSchema,
    version: DatasetVersionSchema,
    sha256: DatasetChecksumSchema,
    file: z.string().min(1),
    tags: z.array(z.string()).optional(),
    models: z.array(z.string()).optional(),
    entryCount: z.number().int().nonnegative().optional(),
    requestPath: z.string().nullable().optional(),
    requestBytes: z.number().int().nonnegative().optional(),
    responseBytes: z.number().int().nonnegative().optional(),
  })),
})

export type DatasetCatalogFile = z.infer<typeof DatasetCatalogFileSchema>

export const DatasetCassetteFileSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  name: z.string().min(1).max(120),
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  protocol: ProtocolIdSchema,
  version: DatasetVersionSchema,
  tags: z.array(z.string()).optional(),
  entries: z.array(z.unknown()).min(1),
})

export type DatasetCassetteFile = z.infer<typeof DatasetCassetteFileSchema>

export const DatasetInstallBodySchema = z.object({
  id: z.string().min(1),
  replace: z.boolean().optional(),
})

export type DatasetInstallBody = z.infer<typeof DatasetInstallBodySchema>

export const DatasetUploadBodySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  protocol: ProtocolIdSchema.optional(),
  version: DatasetVersionSchema.optional(),
  replace: z.boolean().optional(),
  entries: z.array(z.unknown()).min(1),
})

export type DatasetUploadBody = z.infer<typeof DatasetUploadBodySchema>

export const DatasetRefreshResponseSchema = z.object({
  officialConfigured: z.boolean(),
  count: z.number().int(),
  fetchedAt: z.string().nullable(),
  error: z.string().nullable(),
})
