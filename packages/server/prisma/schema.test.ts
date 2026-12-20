import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

interface FieldBlock {
  readonly model: string
  readonly fields: readonly string[]
}

function modelFieldBlocks(source: string): FieldBlock[] {
  const blocks: FieldBlock[] = []
  for (const match of source.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const model = match[1] ?? ''
    const body = match[2] ?? ''
    for (const section of body.split(/\n\s*\n/)) {
      const fields = section.split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('//') && !line.startsWith('@@'))
        .map((line) => line.split(/\s+/)[0] ?? '')
        .filter((field) => field !== '')
      if (fields.length > 0) blocks.push({ model, fields })
    }
  }
  return blocks
}

describe('Prisma schema conventions', () => {
  it('orders each model field block by length, then alphabetically', () => {
    const source = readFileSync(new URL('./schema.prisma', import.meta.url), 'utf8')
    const violations: string[] = []

    for (const block of modelFieldBlocks(source)) {
      for (let index = 1; index < block.fields.length; index += 1) {
        const previous = block.fields[index - 1] ?? ''
        const current = block.fields[index] ?? ''
        const outOfOrder = previous.length > current.length
          || (previous.length === current.length && previous.toLowerCase() > current.toLowerCase())
        if (outOfOrder) {
          violations.push(`${block.model}: ${previous} -> ${current}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('keeps monitor measurements derived from raw observations', () => {
    const source = readFileSync(new URL('./schema.prisma', import.meta.url), 'utf8')

    expect(source).not.toContain('model MonitorSampleMeasurement')
    expect(source).toContain(
      '@@index([monitorId, phase, startedTime], name: "observationMonitorPhaseStartedIndex")',
    )
  })
})
