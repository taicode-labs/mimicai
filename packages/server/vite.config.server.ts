import { defineConfig } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig({
  plugins: [tsconfigPaths()],
  build: {
    ssr: 'source/index.ts',
    outDir: 'output',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
  },
})
