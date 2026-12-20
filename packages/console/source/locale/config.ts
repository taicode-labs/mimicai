import { defineI18n, useI18n } from '@taicode/common-web/core'

import {
  DEFAULT_LOCALE,
  type Locale,
} from './constants'
import enUS from './messages/en-US.json'

export type TranslationKey = keyof typeof enUS & string
export type TranslateParams = Readonly<Record<string, string | number>>

let activeLocale: Locale = DEFAULT_LOCALE

export const i18n = defineI18n<Record<TranslationKey, string>>({
  defaultLocale: DEFAULT_LOCALE,
  locales: {
    'en-US': () => enUS,
  },
  storageKey: 'mimicai-locale',
})

export function bindLocale(locale: Locale): void {
  activeLocale = locale
}

export function getActiveLocale(): Locale {
  return activeLocale
}

export function translate(key: TranslationKey, params?: TranslateParams): string {
  const template = activeLocale === 'en-US' && key in enUS ? enUS[key] : key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function translateText(text: string, params?: TranslateParams): string {
  return translate(text as TranslationKey, params)
}

export function joinList(items: readonly string[]): string {
  return items.join(activeLocale === 'en-US' ? ', ' : '、')
}

export function joinSentences(items: readonly string[]): string {
  return items.join(activeLocale === 'en-US' ? '; ' : '；')
}

export function useTranslation() {
  const { locale, setLocale, t } = useI18n()
  return { locale, setLocale, t }
}
