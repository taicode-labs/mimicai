import { builtInDatasetRevisionsSeed } from './builtin-dataset-revisions'
import { builtInGatewaysSeed } from './builtin-gateways'
import { builtInTasksSeed } from './builtin-tasks'
import { timingPresetsSeed } from './timing-presets'

export const databaseSeeds = [
  timingPresetsSeed,
  builtInDatasetRevisionsSeed,
  builtInGatewaysSeed,
  builtInTasksSeed,
] as const
