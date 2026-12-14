import { builtInCassettesSeed } from './builtin-cassettes'
import { builtInGatewaysSeed } from './builtin-gateways'
import { builtInTasksSeed } from './builtin-tasks'
import { timingProfilesSeed } from './profiles'

export const databaseSeeds = [
  timingProfilesSeed,
  builtInCassettesSeed,
  builtInGatewaysSeed,
  builtInTasksSeed,
] as const
