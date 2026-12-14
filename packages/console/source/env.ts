export interface ConsoleEnv {
  readonly apiBaseUrl: string
}

export function readEnv(): ConsoleEnv {
  return { apiBaseUrl: '/api' }
}
