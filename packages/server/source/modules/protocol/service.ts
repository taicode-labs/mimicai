import type { ProtocolView } from '@root/protocols'
import { getBuiltinProtocol, listBuiltinProtocols } from '@root/protocols'
import { defineService } from '@taicode/common-server'

export const protocolService = defineService({
  name: 'protocol',
  create: () => ({
    list(): ProtocolView[] {
      return listBuiltinProtocols()
    },
    find(id: string): ProtocolView | null {
      return getBuiltinProtocol(id)
    },
    async dispose() {},
  }),
})
