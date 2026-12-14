import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * 解析随仓库或镜像发布的数据目录。
 *
 * `MIMICAI_DATA_DIR` 可以是绝对路径，也可以在开发、测试和构建产物中写相对路径。
 * 相对路径会从当前工作目录逐级向上查找带 `index.json` 的目录。
 */
export async function resolveDataDirectory(configured: string): Promise<string> {
  if (isAbsolute(configured)) return configured

  let current = resolve(process.cwd())
  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = resolve(current, configured)
    try {
      await readFile(join(candidate, 'index.json'), 'utf8')
      return candidate
    } catch {
      // 继续向父目录查找。
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  return resolve(process.cwd(), configured)
}
