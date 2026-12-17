import { server } from '@root/server'
import { createTestServer } from '@taicode/common-server'

export async function createTestApp() {
  const testApp = await createTestServer(server)
  // 测试自行驱动调度时间，避免后台定时器与数据库复位、用例断言竞争。
  await testApp.services.scheduler.stop()
  return testApp
}
