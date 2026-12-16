import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { generateOpenApi } from '@taicode/common-server'
import { assertPermissionOpenApi } from '@taicode/common-server/core'

import { server } from '../source/server'

async function main() {
  const openApiDocument = await generateOpenApi(server)
  assertPermissionOpenApi(openApiDocument)
  const outputDir = resolve(process.cwd(), '../console/build')
  const outputPath = join(outputDir, 'openapi.json')
  await mkdir(outputDir, { recursive: true })
  await writeFile(outputPath, JSON.stringify(openApiDocument, null, 2), 'utf-8')
  console.log(`OpenAPI written to ${outputPath}`)
}

main().catch((error: unknown) => {
  console.error('OpenAPI build failed:', error)
  process.exit(1)
})
