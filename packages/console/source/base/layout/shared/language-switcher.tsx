import { useCallback } from 'react'
import { LanguageSwitcher as CommonLanguageSwitcher, type LanguageSwitcherOption } from '@taicode/common-web/components/language-switcher'
import { useCore, useI18n, useRouteMatch, useRoutePath } from '@taicode/common-web/core'

import {
  isLocale,
  localizeHref,
  stripLocale,
} from '@root/locale'

const languages: readonly LanguageSwitcherOption[] = [
  { code: 'zh-CN', label: '简体中文', shortLabel: '中文', mark: '中' },
  { code: 'en-US', label: 'English', shortLabel: 'EN', mark: 'EN' },
]

export function LanguageSwitcher() {
  const { router } = useCore()
  const { locale, setLocale } = useI18n()
  const path = useRoutePath()
  const match = useRouteMatch()

  const handleChange = useCallback((code: string) => {
    if (!isLocale(code)) return
    setLocale(code)
    router.navigate(localizeHref(stripLocale(path), code), {
      search: match?.search,
      hash: match?.hash,
    })
  }, [match?.hash, match?.search, path, router, setLocale])

  return (
    <CommonLanguageSwitcher
      locales={languages}
      value={locale}
      onChange={handleChange}
    />
  )
}
