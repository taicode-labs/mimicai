import { server } from '@root/server'
import { createTestServer } from '@taicode/common-server'

export async function createTestApp() {
  return createTestServer(server)
}
