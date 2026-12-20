import js from '@eslint/js'
import peculiar from '@yinxulai/eslint-plugin-peculiar'
import pluginImport from 'eslint-plugin-import'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['output/**', 'prisma/generated/**', 'prisma/migrations/**', 'build/**', 'prisma.config.ts', 'vite.config.server.ts', 'vitest.config.ts', 'vitest.global-setup.ts', 'vitest.architecture.config.ts', 'vitest.unit.config.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...peculiar.configs['flat/strict'],
  {
    files: ['**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { project: './tsconfig.json' },
    },
    plugins: {
      import: pluginImport,
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-explicit-any': 'off',
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },
)
