import { server } from '@root/server'
import { generateOpenApi } from '@taicode/common-server'
import { validatePermissionOpenApi } from '@taicode/common-server/core'
import { beforeAll, describe, expect, it } from 'vitest'

type JsonRecord = Record<string, unknown>

const FRAMEWORK_GET_PATHS = new Set([
  '/',
  '/health',
  '/system/openapi',
  '/system/health',
  '/system/info',
])

let document: JsonRecord
let components: JsonRecord

function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : undefined
}

function resolveSchema(value: unknown): JsonRecord | undefined {
  let schema = asRecord(value)
  while (typeof schema?.$ref === 'string') {
    const name = schema.$ref.split('/').pop()
    if (name === undefined) return undefined
    schema = asRecord(components[name])
  }
  return schema
}

function operationEntries(): Array<{ path: string; method: string; operation: JsonRecord }> {
  const paths = asRecord(document.paths) ?? {}
  return Object.entries(paths).flatMap(([path, pathItem]) => {
    const item = asRecord(pathItem) ?? {}
    return Object.entries(item)
      .filter(([method]) => method !== 'parameters')
      .map(([method, operation]) => ({ path, method, operation: asRecord(operation) ?? {} }))
  })
}

function operationIdOf(operation: JsonRecord): string {
  return typeof operation.operationId === 'string' ? operation.operationId : ''
}

function responseDataSchema(operation: JsonRecord): JsonRecord | undefined {
  const response = asRecord(asRecord(operation.responses)?.['200'])
  const media = asRecord(asRecord(response?.content)?.['application/json'])
  const envelope = resolveSchema(media?.schema)
  return resolveSchema(asRecord(envelope?.properties)?.data)
}

function requestBodySchema(operation: JsonRecord): JsonRecord | undefined {
  const body = asRecord(operation.requestBody)
  const media = asRecord(asRecord(body?.content)?.['application/json'])
  return resolveSchema(media?.schema)
}

function propertyNames(schema: JsonRecord | undefined): string[] {
  return Object.keys(asRecord(schema?.properties) ?? {}).sort()
}

function pathParameters(operation: JsonRecord): string[] {
  const parameters = operation.parameters
  if (!Array.isArray(parameters)) return []
  return parameters.flatMap((parameter) => {
    const record = asRecord(parameter)
    return record?.in === 'path' && typeof record.name === 'string' ? [record.name] : []
  })
}

beforeAll(async () => {
  document = await generateOpenApi(server) as unknown as JsonRecord
  components = asRecord(asRecord(document.components)?.schemas) ?? {}
})

describe('API contract audit', () => {
  it('passes the common permission OpenAPI validator', () => {
    expect(validatePermissionOpenApi(document)).toEqual([])
  })

  it('uses POST for every business operation and GET only for framework endpoints', () => {
    for (const { path, method } of operationEntries()) {
      if (FRAMEWORK_GET_PATHS.has(path)) {
        expect(method, path).toBe('get')
      } else {
        expect(method, path).toBe('post')
      }
    }
  })

  it('keeps list results to the standard { total, list } envelope', () => {
    for (const { operation } of operationEntries()) {
      const operationId = operationIdOf(operation)
      if (!operationId.startsWith('list')) continue
      expect(propertyNames(responseDataSchema(operation)), `${operationId} response`).toEqual(['list', 'total'])
      expect(requestBodySchema(operation), `${operationId} must not accept a business body`).toBeUndefined()
      const queryParameters = (Array.isArray(operation.parameters) ? operation.parameters : [])
        .map(asRecord)
        .filter((parameter) => parameter?.in === 'query')
      expect(queryParameters, `${operationId} must not accept query filters`).toHaveLength(0)
    }
  })

  it('uses queryParamsSchema and queryResultSchema for query operations', () => {
    for (const { operation } of operationEntries()) {
      const operationId = operationIdOf(operation)
      if (!operationId.startsWith('query')) continue
      expect(propertyNames(requestBodySchema(operation)), `${operationId} body`).toEqual(['filter', 'paging', 'sort'])
      expect(propertyNames(responseDataSchema(operation)), `${operationId} response`).toEqual(['list', 'total'])
    }
  })

  it('returns boolean for delete operations and does not accept a body', () => {
    for (const { operation } of operationEntries()) {
      const operationId = operationIdOf(operation)
      if (!operationId.startsWith('delete')) continue
      expect(responseDataSchema(operation), `${operationId} response`).toMatchObject({ type: 'boolean' })
      expect(requestBodySchema(operation), `${operationId} must not accept a body`).toBeUndefined()
    }
  })

  it('declares fully named, required path parameters after the action segment', () => {
    for (const { path, operation } of operationEntries()) {
      const placeholders = [...path.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]!)
      if (placeholders.length === 0) continue

      const declared = pathParameters(operation)
      expect(declared, `${operationIdOf(operation)} path parameters`).toEqual(placeholders)
      expect(placeholders, `${operationIdOf(operation)} path parameters`).not.toContain('id')
    }
  })
})
