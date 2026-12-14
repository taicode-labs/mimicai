import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createClient } from '@hey-api/openapi-ts'

const here = dirname(fileURLToPath(import.meta.url))

async function main(): Promise<void> {
  const input = join(here, 'openapi.json')
  await createClient({
    input,
    output: 'source/clients/generated',
    plugins: ['@hey-api/sdk', '@hey-api/typescript'],
  })
  console.log(`OpenAPI client generated from ${input}`)
}

main().catch((error: unknown) => {
  console.error('OpenAPI client generation failed:', error)
  process.exit(1)
})
