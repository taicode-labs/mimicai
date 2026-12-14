import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { generateOpenApi } from '@taicode/common-server'

import { server } from '../source/server'

async function main() {
  const spec = await generateOpenApi(server)
  const outputDir = resolve(process.cwd(), '../console/build')
  const outputPath = join(outputDir, 'openapi.json')
  await mkdir(outputDir, { recursive: true })
  await writeFile(outputPath, JSON.stringify(spec, null, 2), 'utf-8')
  console.log(`OpenAPI written to ${outputPath}`)
}

main().catch((error: unknown) => {
  console.error('OpenAPI build failed:', error)
  process.exit(1)
})
