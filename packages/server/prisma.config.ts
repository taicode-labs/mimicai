import { loadRuntimeEnvironment } from '@taicode/common-server'
import { defineConfig } from 'prisma/config'

/**
 * Prisma CLI 是独立工具进程，不经过 startServer；env 分层交给框架统一读取。
 */
const runtime = loadRuntimeEnvironment()

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: runtime.DATABASE_URL,
  },
})
