import { z } from 'zod'

export const DatasetOriginSchema = z.enum(['builtin', 'official'])

export const DatasetViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  file: z.string(),
  tags: z.array(z.string()),
  models: z.array(z.string()),
  entryCount: z.number().int().nullable(),
  origin: DatasetOriginSchema,
  installed: z.boolean(),
  installedEntryCount: z.number().int().nullable(),
  installedUpdatedTime: z.string().nullable(),
})

export type DatasetView = z.infer<typeof DatasetViewSchema>

export const DatasetCatalogFileSchema = z.object({
  version: z.string(),
  updatedTime: z.string().optional(),
  datasets: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    description: z.string().max(1000).optional(),
    file: z.string().min(1),
    tags: z.array(z.string()).optional(),
    models: z.array(z.string()).optional(),
    entryCount: z.number().int().nonnegative().optional(),
  })),
})

export type DatasetCatalogFile = z.infer<typeof DatasetCatalogFileSchema>

export const DatasetInstallBodySchema = z.object({
  id: z.string().min(1),
  replace: z.boolean().optional(),
})

export type DatasetInstallBody = z.infer<typeof DatasetInstallBodySchema>

export const DatasetUploadBodySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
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
