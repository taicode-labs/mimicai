import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SystemError } from '@errors'

const ALGORITHM = 'aes-256-gcm'
const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16
const AAD = Buffer.from('mimicai:gateway-api-key:v1', 'utf8')

function decodeKey(value: string): Buffer {
  const normalized = value.trim()
  const key = /^[a-fA-F0-9]{64}$/.test(normalized)
    ? Buffer.from(normalized, 'hex')
    : Buffer.from(normalized, 'base64url')
  if (key.byteLength !== 32) {
    throw new SystemError(
      'CONFIGURATION_ERROR',
      { configKey: 'MIMICAI_ENCRYPTION_KEY', reason: '密钥长度不是 32 字节' },
      'MIMICAI_ENCRYPTION_KEY 必须是 32 字节密钥（64 位十六进制或 base64url）',
    )
  }
  return key
}

async function loadOrCreateKey(stateDir: string): Promise<Buffer> {
  const directory = stateDir.trim()
  const path = join(directory, 'encryption.key')
  try {
    return decodeKey(await readFile(path, 'utf8'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw error
  }

  await mkdir(directory, { recursive: true, mode: 0o700 })
  const generated = randomBytes(32).toString('hex')
  try {
    await writeFile(path, `${generated}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return Buffer.from(generated, 'hex')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return decodeKey(await readFile(path, 'utf8'))
    }
    throw error
  }
}

export function createSecretBox(configuredKey: string | null, stateDir: string) {
  let keyPromise: Promise<Buffer> | null = null

  function key(): Promise<Buffer> {
    if (keyPromise === null) {
      keyPromise = configuredKey === null ? loadOrCreateKey(stateDir) : Promise.resolve(decodeKey(configuredKey))
    }
    return keyPromise
  }

  return {
    async seal(value: string): Promise<string> {
      const secretKey = await key()
      const iv = randomBytes(IV_BYTES)
      const cipher = createCipheriv(ALGORITHM, secretKey, iv, { authTagLength: TAG_BYTES })
      cipher.setAAD(AAD)
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return [
        VERSION,
        iv.toString('base64url'),
        tag.toString('base64url'),
        ciphertext.toString('base64url'),
      ].join('.')
    },

    async open(payload: string): Promise<string> {
      const [version, ivText, tagText, ciphertextText] = payload.split('.')
      if (version !== VERSION || ivText === undefined || tagText === undefined || ciphertextText === undefined) {
        throw new SystemError('UNKNOWN_ERROR', { module: 'gateway', operation: 'openSecret' }, '不支持的网关密钥密文格式')
      }
      const iv = Buffer.from(ivText, 'base64url')
      const tag = Buffer.from(tagText, 'base64url')
      if (iv.byteLength !== IV_BYTES || tag.byteLength !== TAG_BYTES) {
        throw new SystemError('UNKNOWN_ERROR', { module: 'gateway', operation: 'openSecret' }, '网关密钥密文长度不正确')
      }
      const decipher = createDecipheriv(ALGORITHM, await key(), iv, { authTagLength: TAG_BYTES })
      decipher.setAAD(AAD)
      decipher.setAuthTag(tag)
      return Buffer.concat([
        decipher.update(Buffer.from(ciphertextText, 'base64url')),
        decipher.final(),
      ]).toString('utf8')
    },
  }
}
