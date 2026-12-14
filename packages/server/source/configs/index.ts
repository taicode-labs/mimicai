export type { RuntimeConfig, RuntimeEnv } from './runtime'
export { runtimeConfig } from './runtime'

import { runtimeConfig } from './runtime'

export const configs = [runtimeConfig] as const
