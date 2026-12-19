import consolePackageJson from '../package.json'
import serverPackageJson from '../../server/package.json'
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
      name: 'Common Server',
      packageName: '@taicode/common-server',
      version: serverPackageJson.dependencies['@taicode/common-server'],
    },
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
      name: 'Fastify',
      packageName: 'fastify',
      version: serverPackageJson.dependencies.fastify,
    },
    {
      name: 'Prisma',
      packageName: '@prisma/client',
      version: serverPackageJson.dependencies['@prisma/client'],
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
  ],
} as const
