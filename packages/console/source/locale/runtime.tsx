import { Fragment, useEffect } from 'react'
import { useI18n, useRoutePath } from '@taicode/common-web/core'

import { bindLocale, translate } from './config'
import {
  DEFAULT_LOCALE,
  localeOfPath,
  type Locale,
} from './constants'

import type { ReactNode } from 'react'

interface LocaleRuntimeProps {
  readonly children: ReactNode
}

/**
 * 将 common-web 的语言状态接到纯函数翻译入口，并在语言包切换后重建页面树，
 * 让表格列定义、格式化和诊断文案同步刷新。
 */
export function LocaleRuntime(props: LocaleRuntimeProps) {
  const { locale, setLocale } = useI18n()
  const pathname = useRoutePath()
  const pathLocale = localeOfPath(pathname)
  const resolvedLocale = (pathLocale ?? locale ?? DEFAULT_LOCALE) as Locale
  bindLocale(resolvedLocale)

  useEffect(() => {
    if (pathLocale !== undefined && pathLocale !== locale) setLocale(pathLocale)
  }, [locale, pathLocale, setLocale])

  useEffect(() => {
    document.documentElement.lang = resolvedLocale
    document.title = translate("MimicAI 控制台")
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', translate("MimicAI 回放上游观测与 AI 网关压测控制台"))
  }, [resolvedLocale])

  return (
    <Fragment key={resolvedLocale}>
      {props.children}
    </Fragment>
  )
}
