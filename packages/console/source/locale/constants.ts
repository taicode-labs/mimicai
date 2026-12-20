export const LOCALES = ['zh-CN', 'en-US'] as const

export type Locale = (typeof LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'zh-CN'

const LOCALE_PREFIX = new RegExp(`^/(${LOCALES.join('|')})(?=/|$)`)

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

export function localeOfPath(path: string): Locale | undefined {
  const first = path.split('/')[1]
  return isLocale(first) ? first : undefined
}

export function stripLocale(path: string): string {
  return path.replace(LOCALE_PREFIX, '') || '/'
}

interface SplitTarget {
  readonly path: string
  readonly search: string
  readonly hash: string
}

function splitTarget(to: string): SplitTarget {
  const hashIndex = to.indexOf('#')
  const hash = hashIndex === -1 ? '' : to.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? to : to.slice(0, hashIndex)
  const searchIndex = withoutHash.indexOf('?')
  const search = searchIndex === -1 ? '' : withoutHash.slice(searchIndex)
  const path = searchIndex === -1 ? withoutHash : withoutHash.slice(0, searchIndex)

  return {
    path: path.startsWith('/') ? path : `/${path}`,
    search,
    hash,
  }
}

export function localeRoutePath(to: string): string {
  const { path, search, hash } = splitTarget(to)
  const normalized = path === '/' ? '' : path
  return `/:locale?${normalized}${search}${hash}`
}

export function localizeHref(path: string, locale: Locale | undefined): string {
  if (locale === undefined) return path
  return path === '/' ? `/${locale}` : `/${locale}${path}`
}
