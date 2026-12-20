import { forwardRef, useCallback, type AnchorHTMLAttributes, type ReactElement } from 'react'
import { Link, useCore, useI18n, useRoutePath, type DefaultSearch } from '@taicode/common-web/core'

import {
  DEFAULT_LOCALE,
  localeOfPath,
  localeRoutePath,
  type Locale,
} from './constants'

export function useCurrentLocale(): Locale {
  const pathname = useRoutePath()
  const { locale } = useI18n()
  return localeOfPath(pathname) ?? (locale as Locale) ?? DEFAULT_LOCALE
}

export interface LocaleLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  readonly to: string
  readonly params?: Readonly<Record<string, string | number | undefined>>
  readonly search?: unknown
  readonly hash?: string
  readonly replace?: boolean
}

export const LocaleLink = forwardRef<HTMLAnchorElement, LocaleLinkProps>(function LocaleLink(props, ref): ReactElement {
  const { to, params, search, hash, replace, ...rest } = props
  const locale = useCurrentLocale()

  return (
    <Link
      {...rest}
      ref={ref}
      to={localeRoutePath(to)}
      params={{ ...params, locale }}
      search={search as DefaultSearch | undefined}
      hash={hash}
      replace={replace}
    />
  )
})

export interface LocaleNavigateTarget {
  readonly to?: string
  readonly params?: Readonly<Record<string, string | number | undefined>>
  readonly search?: unknown
  readonly hash?: string
  readonly replace?: boolean
}

export function useLocaleNavigate(): (target?: LocaleNavigateTarget) => void {
  const { router } = useCore()
  const locale = useCurrentLocale()

  return useCallback((target: LocaleNavigateTarget = {}) => {
    if (target.to === undefined) {
      router.navigate(router.current(), {
        search: target.search,
        hash: target.hash,
        replace: target.replace,
      })
      return
    }

    router.navigate(localeRoutePath(target.to), {
      params: { ...target.params, locale },
      search: target.search,
      hash: target.hash,
      replace: target.replace,
    })
  }, [locale, router])
}
