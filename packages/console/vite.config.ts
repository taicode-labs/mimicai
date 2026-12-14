import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'

export default defineConfig(({ command }) => {
  const env = loadEnv('', process.cwd(), '')
  const port = Number.parseInt(env.WEB_PORT) || 8452
  const apiBaseUrl = env.VITE_API_BASE_URL || 'http://localhost:8451'

  return {
    build: {
      outDir: 'output',
    },
    server: {
      port,
      host: true,
      proxy: {
        '/api': {
          target: apiBaseUrl,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
    preview: { port, host: true },
    plugins: [react(), tailwindcss(), tsconfigPaths()],
    define: command === 'serve' ? {} : {},
  }
})
