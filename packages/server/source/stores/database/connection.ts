import type { ClientConfig } from 'pg'

export interface PostgresConnection extends ClientConfig {
  schema: string
  options?: string
}

const DEFAULT_SCHEMA = 'mimicai'

export function parsePostgresConnection(connectionString: string): PostgresConnection {
  const url = new URL(connectionString)
  const schema = url.searchParams.get('schema') || DEFAULT_SCHEMA

  return {
    schema,
    options: `-c search_path="${schema.replace(/"/g, '""')}"`,
    user: decodeURIComponent(url.username),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    port: Number.parseInt(url.port, 10) || 5432,
  }
}
