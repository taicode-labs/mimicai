import type { ProtocolPathInput } from '@root/protocols'
import { requireProtocolAdapter } from '@root/protocols'

export function resolveExecutionPath(
  protocol: string,
  input: ProtocolPathInput,
): string {
  return requireProtocolAdapter(protocol).resolvePath(input)
}
