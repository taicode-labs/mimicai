import consolePackageJson from '../package.json'
import packageJson from '../../../package.json'

export const PROJECT_INFO = {
  name: 'MimicAI',
  version: packageJson.version,
  consoleVersion: consolePackageJson.version,
  author: 'Yinxulai',
  organization: 'Taicode Labs',
  repository: 'https://github.com/taicode-labs/mimicai',
  license: packageJson.license,
  dependencies: [
    {
      name: 'Common Web',
      packageName: '@taicode/common-web',
      version: consolePackageJson.dependencies['@taicode/common-web'],
    },
    {
      name: 'Common Base',
      packageName: '@taicode/common-base',
      version: consolePackageJson.dependencies['@taicode/common-base'],
    },
    {
      name: 'React',
      packageName: 'react',
      version: consolePackageJson.dependencies.react,
    },
    {
      name: 'Recharts',
      packageName: 'recharts',
      version: consolePackageJson.dependencies.recharts,
    },
    {
      name: 'Vite',
      packageName: 'vite',
      version: consolePackageJson.devDependencies.vite,
    },
  ],
} as const
