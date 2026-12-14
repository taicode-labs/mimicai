import packageJson from '../../../package.json'

export const PROJECT_INFO = {
  name: 'MimicAI',
  version: packageJson.version,
  author: 'Yinxulai',
  organization: 'Taicode Labs',
  repository: 'https://github.com/taicode-labs/mimicai',
  license: packageJson.license,
} as const
