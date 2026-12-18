import { server } from '@root/server'
import { createTestServer } from '@taicode/common-server'

export async function createTestApp() {
  const testApp = await createTestServer(server)
  // 测试自行驱动调度时间，避免后台定时器与数据库复位、用例断言竞争。
  await testApp.services.scheduler.stop()
  // 调度器首次启动会立即派发内置监控；先等在途采样结束，避免 reset 清表与写库并发。
  await testApp.services.monitor.flush()
  return testApp
}
