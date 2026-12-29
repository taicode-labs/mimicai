import { defineServer } from '@taicode/common-server'

import packageJson from '../package.json'
import { configs } from './configs/index'
import { configRoutes } from './modules/config/index'
import { datasetRoutes } from './modules/dataset/index'
import { datasetRevisionRoutes } from './modules/dataset-revision/index'
import { gatewayRoutes } from './modules/gateway/index'
import { monitorRoutes } from './modules/monitor/index'
import { protocolRoutes } from './modules/protocol/index'
import { reportRoutes } from './modules/report/index'
import { runnerRoutes } from './modules/runner/index'
import { taskRoutes } from './modules/task/index'
import { timingPresetRoutes } from './modules/timing-preset/index'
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
  manifest: {
    identity: {
      service: 'mimicai',
      title: 'Taicode MimicAI Service',
      version: packageJson.version,
    },
  },
  modules: {
    stores,
    configs,
    services,
    plugins: [protocolPlugin, seedSyncPlugin],
    routes: [
      ...configRoutes,
      ...datasetRevisionRoutes,
      ...datasetRoutes,
      ...gatewayRoutes,
      ...monitorRoutes,
      ...timingPresetRoutes,
      ...protocolRoutes,
      ...reportRoutes,
      ...taskRoutes,
      ...runnerRoutes,
    ],
  },
})
