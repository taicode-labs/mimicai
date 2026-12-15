import { defineServer } from '@taicode/common-server'

import packageJson from '../package.json'
import { configs } from './configs/index'
import { cassetteRoutes } from './modules/cassette/index'
import { datasetRoutes } from './modules/dataset/index'
import { gatewayRoutes } from './modules/gateway/index'
import { monitorRoutes } from './modules/monitor/index'
import { profileRoutes } from './modules/profile/index'
import { protocolRoutes } from './modules/protocol/index'
import { reportRoutes } from './modules/report/index'
import { runnerRoutes } from './modules/runner/index'
import { taskRoutes } from './modules/task/index'
import { adminAuthPlugin } from './plugins/admin-auth'
import { protocolPlugin } from './plugins/protocol'
import { seedSyncPlugin } from './plugins/seed-sync'
import { services } from './services/index'
import { stores } from './stores/index'

/**
 * MimicAI 的应用定义（与 account / notice 相同的 defineServer 结构）。
 *
 * 与业务服务不同：这里没有登录与权限角色，管理路由使用 `access: 'public'`；
 * 数据面 `/v1/*` 通过插件注册，不进入 OpenAPI。
 */
export const server = defineServer({
  app: {
    service: 'mimicai',
    title: 'Taicode MimicAI Service',
    version: packageJson.version,
  },

  stores,
  configs,
  services,
  plugins: [adminAuthPlugin, protocolPlugin, seedSyncPlugin],
  routes: [
    ...cassetteRoutes,
    ...datasetRoutes,
    ...gatewayRoutes,
    ...monitorRoutes,
    ...profileRoutes,
    ...protocolRoutes,
    ...reportRoutes,
    ...taskRoutes,
    ...runnerRoutes,
  ],
})
