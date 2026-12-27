import { defineConfig, loadEnv } from 'vite'
const BUILD_ID = Date.now().toString(36)

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  if (command === 'build') {
    for (const k of ['VITE_URL_BASE', 'VITE_HEADER_NOMBRE', 'VITE_HEADER_VALOR'])
      if (!env[k]) throw new Error('Falta la variable ' + k)
  }
  return {
    define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
    plugins: [{
      name: 'version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
      }
    }]
  }
})
