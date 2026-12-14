import { cassetteService } from '@modules/cassette/service'
import { definePlugin } from '@taicode/common-server'

/**
 * cassetteService 在 services 构造阶段先加载一次索引，而预置数据在 app.ready 之后才写入。
 * 种子执行完必须刷新一次索引，启动与 createTestServer().reset() 都走这条路径。
 */
export const seedSyncPlugin = definePlugin({
  name: 'seed-sync',
  uses: [cassetteService] as const,
  setup(_app, ctx) {
    ctx.onReady(async () => {
      await ctx.services.cassette.reload()
    })
  },
})
