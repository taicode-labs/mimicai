import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))

const nonProductionSuffixes = [
  '.fixtures.ts',
  '.test-support.ts',
  '.test.ts',
]

function productionTypescriptFilesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory()
      ? productionTypescriptFilesUnder(path)
      : path.endsWith('.ts') && !nonProductionSuffixes.some((suffix) => path.endsWith(suffix))
        ? [path]
        : []
  })
}

function importsOf(path: string): string[] {
  const text = readFileSync(path, 'utf8')
  return [...text.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)]
    .map((match) => match[1])
    .filter((value): value is string => value !== undefined)
}

describe('source architecture boundaries', () => {
  it('keeps the shared kernel independent from feature modules and root wiring', () => {
    const violations = productionTypescriptFilesUnder(join(sourceRoot, 'shared')).flatMap((path) => (
      importsOf(path)
        .filter((specifier) => (
          specifier.startsWith('@modules/')
          || specifier.startsWith('@root/')
          || specifier.startsWith('../modules/')
        ))
        .map((specifier) => `${path.slice(sourceRoot.length + 1)} -> ${specifier}`)
    ))

    expect(violations).toEqual([])
  })

  it('keeps protocol adapters independent from feature modules and root wiring', () => {
    const violations = productionTypescriptFilesUnder(join(sourceRoot, 'protocols')).flatMap((path) => (
      importsOf(path)
        .filter((specifier) => (
          specifier.startsWith('@modules/')
          || specifier.startsWith('@root/server')
          || specifier.startsWith('@root/plugins')
          || specifier.startsWith('../modules/')
        ))
        .map((specifier) => `${path.slice(sourceRoot.length + 1)} -> ${specifier}`)
    ))

    expect(violations).toEqual([])
  })

  it('keeps feature modules independent from the composition root', () => {
    const forbiddenRoots = [
      '@root/index',
      '@root/plugins',
      '@root/server',
      '@root/services',
    ]
    const violations = productionTypescriptFilesUnder(join(sourceRoot, 'modules')).flatMap((path) => (
      importsOf(path)
        .filter((specifier) => forbiddenRoots.some((root) => specifier === root || specifier.startsWith(`${root}/`)))
        .map((specifier) => `${path.slice(sourceRoot.length + 1)} -> ${specifier}`)
    ))

    expect(violations).toEqual([])
  })

  it('routes measured outbound traffic through fresh connections only', () => {
    const transportPath = join(sourceRoot, 'modules', 'execution', 'transport.ts')
    const violations = productionTypescriptFilesUnder(join(sourceRoot, 'modules'))
      .filter((path) => path !== transportPath)
      .flatMap((path) => {
        const source = readFileSync(path, 'utf8')
        const relativePath = path.slice(sourceRoot.length + 1)
        return [
          ...(/^import (?!type\b)[^\n]+from ['"]undici['"]/gm.test(source)
            ? [`${relativePath} imports runtime undici directly`]
            : []),
          ...(/new Agent\(/u.test(source)
            ? [`${relativePath} constructs an Agent outside fresh-connection transport`]
            : []),
        ]
      })

    expect(violations).toEqual([])
  })

  it('does not recreate the generic helpers dumping ground', () => {
    expect(existsSync(join(sourceRoot, 'helpers'))).toBe(false)
  })

  it('keeps tests beside their targets instead of centralizing them', () => {
    expect(existsSync(join(sourceRoot, 'test'))).toBe(false)
  })
})
