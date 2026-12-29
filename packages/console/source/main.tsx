import './styles.css'
import { browserPlatform, mountApp } from '@taicode/common-web/core'

import { app } from './app'
import { readEnv } from './env'

import { translate } from '@root/locale'

const container = document.getElementById('root')
if (container === null) throw new Error('console 缺少 #root 容器')

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

void mountApp(app, browserPlatform, { container, env: readEnv() })
  .then((mount) => {
    if (!import.meta.hot) return

    import.meta.hot.accept('./app.ts', (next) => {
      const nextApp = next?.app as typeof app | undefined
      if (nextApp === undefined) return
      mount.update(nextApp).catch((cause: unknown) => {
        console.error('[console] 热更新失败，保留当前应用', cause)
      })
    })

    import.meta.hot.dispose(() => { void mount.unmount() })
    import.meta.hot.accept()
  })
  .catch((cause: unknown) => {
    container.textContent = translate("启动失败：{value0}", { value0: (describe(cause)) })
    console.error(cause)
  })
