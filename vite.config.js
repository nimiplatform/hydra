import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite'

const repoRoot = path.dirname(fileURLToPath(import.meta.url))

const LEGACY_PUBLIC_FILES = ['bundle.js', 'bundle.min.js', 'bundle.min.js.map']

function stripLegacyPublicBundlesPlugin(outDir) {
  return {
    name: 'hydra-strip-legacy-public-bundles',
    closeBundle() {
      for (const fileName of LEGACY_PUBLIC_FILES) {
        const target = path.join(outDir, fileName)
        if (fs.existsSync(target)) {
          fs.rmSync(target, { force: true })
        }
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const isWebCarrier =
    mode === 'web' || mode === 'web-release' || process.env.NIMI_APP_CARRIER === 'web'
  const outDir = path.resolve(repoRoot, isWebCarrier ? 'dist-web' : 'dist/renderer')

  return {
    base: './',
    define: {
      'process.env': {},
      global: 'globalThis',
      'import.meta.env.VITE_NIMI_MODE': JSON.stringify('1'),
    },
    plugins: [
      nimiAppVitePlugin({
        root: repoRoot,
        ...(isWebCarrier ? { env: { NIMI_APP_CARRIER: 'web' } } : {}),
      }),
      stripLegacyPublicBundlesPlugin(outDir),
    ],
    server: {
      host: '127.0.0.1',
      port: 4410,
      strictPort: true,
    },
    build: {
      outDir,
      emptyOutDir: true,
      chunkSizeWarningLimit: 1200,
    },
    test: {
      globals: true,
      environment: 'jsdom',
      include: ['src/**/*.test.{js,mjs}'],
    },
  }
})
