import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { loadEnvironment } from '@taicode/common-server'

/**
 * 测试全局初始化：把 Prisma schema 同步到测试库。
 *
 * `loadEnvironment({ mode: 'test' })` 负责 ENV 与 `_test` schema 两道闸门；
 * 这里只把测试连接串交给 Prisma CLI，避免测试写到开发库。
 */
export default function setupTestDatabase(): void {
  const env = loadEnvironment({ mode: 'test' })
  const require = createRequire(import.meta.url)
  const prismaPackage = require.resolve('prisma/package.json')
  const prismaCli = join(dirname(prismaPackage), 'build', 'index.js')

  execFileSync(process.execPath, [prismaCli, 'db', 'push', '--force-reset'], {
    env: { ...process.env, DATABASE_URL: env.DATABASE_URL },
    stdio: 'inherit',
  })
}
