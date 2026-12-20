import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const expectedTag = process.argv[2]?.replace(/^v/, '')

async function readJson(path) {
  return JSON.parse(await readFile(join(root, path), 'utf8'))
}

function extract(text, pattern, label) {
  const match = text.match(pattern)
  if (!match?.[1]) {
    throw new Error(`${label}: unable to read version`)
  }
  return match[1]
}

const versions = {
  'package.json': (await readJson('package.json')).version,
  'packages/server/package.json': (await readJson('packages/server/package.json')).version,
  'packages/console/package.json': (await readJson('packages/console/package.json')).version,
}

const chart = await readFile(join(root, 'charts/mimicai/Chart.yaml'), 'utf8')
versions['charts/mimicai/Chart.yaml#version'] = extract(
  chart,
  /^version:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/m,
  'charts/mimicai/Chart.yaml#version',
)
versions['charts/mimicai/Chart.yaml#appVersion'] = extract(
  chart,
  /^appVersion:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/m,
  'charts/mimicai/Chart.yaml#appVersion',
)

const envExample = await readFile(join(root, '.env.example'), 'utf8')
versions['.env.example#MIMICAI_IMAGE'] = extract(
  envExample,
  /^MIMICAI_IMAGE=ghcr\.io\/taicode-labs\/mimicai:([^\s#]+)\s*$/m,
  '.env.example#MIMICAI_IMAGE',
)

if (expectedTag) {
  versions['release tag'] = expectedTag
}

const expected = versions['package.json']
const mismatches = Object.entries(versions).filter(([, version]) => version !== expected)
if (mismatches.length > 0) {
  console.error(`Version mismatch, expected everything to equal package.json (${expected}):`)
  for (const [source, version] of Object.entries(versions)) {
    console.error(`  ${source}: ${version}`)
  }
  process.exit(1)
}

console.log(`Version alignment OK: ${expected}`)
