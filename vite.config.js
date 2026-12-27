import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'VITE_')
  const jar = loadEnv(mode, '.', 'PHARMARX_').PHARMARX_EMULATOR_JAR
  const appMode = env.VITE_APP_MODE || 'showcase'
  if (!['demo', 'firebase', 'showcase'].includes(appMode))
    throw Error('Use VITE_APP_MODE=showcase, demo or firebase.')
  if (appMode === 'firebase') {
    for (const key of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID']) {
      if (!env['VITE_FIREBASE_' + key]) throw Error('Missing VITE_FIREBASE_' + key)
    }
  }
  return {
    // Relative assets work at / and /repository-name/ on GitHub Pages.
    base: './',
    plugins: [
      react(),
      jar &&
        appMode === 'showcase' && {
          name: 'pharmarx-local-showcase',
          apply: 'serve',
          async configureServer(server) {
            // Use a runtime file URL so Vite never bundles Express, Admin or
            // emulator dependencies while evaluating a production build.
            const devModule = new URL('./server/development.mjs', import.meta.url).href
            const { attachEmulator } = await import(/* @vite-ignore */ devModule)
            await attachEmulator(server, jar)
          },
        },
    ],
    server: { proxy: { '/api': 'http://127.0.0.1:4000' } },
    preview: { proxy: { '/api': 'http://127.0.0.1:4000' } },
    define: { __DEMO__: JSON.stringify(appMode !== 'firebase') },
  }
})
