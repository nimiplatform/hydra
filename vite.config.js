import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite'

const repoRoot = path.dirname(fileURLToPath(import.meta.url))

const LEGACY_OR_EXCLUDED_PUBLIC_FILES = [
  'bundle.js',
  'bundle.min.js',
  'bundle.min.js.map',
  '404.html',
  'service-worker.js',
  'sw.js',
]

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function stripLegacyPublicBundlesPlugin() {
  return {
    name: 'hydra-strip-legacy-public-bundles',
    apply: 'build',
    enforce: 'post',
    writeBundle(options) {
      const targetOutDir = options.dir
      if (!targetOutDir || !fs.existsSync(targetOutDir)) return
      for (const fileName of LEGACY_OR_EXCLUDED_PUBLIC_FILES) {
        const target = path.join(targetOutDir, fileName)
        if (fs.existsSync(target)) {
          fs.rmSync(target, { recursive: true, force: true })
        }
      }
    },
  }
}

function normalizeHostedWebPublicPathsPlugin(isWebRelease) {
  return {
    name: 'hydra-hosted-web-public-paths',
    apply: 'build',
    transformIndexHtml(html) {
      if (!isWebRelease) return html
      return html.replace(
        /(href|src|content)="\.\/(css|images|p5\.min\.js|favicon\.png)/gu,
        '$1="/$2'
      )
    },
  }
}

export default defineConfig(({ mode }) => {
  const isWebRelease = mode === 'web-release'
  const isWebCarrier =
    mode === 'web' || isWebRelease || process.env.NIMI_APP_CARRIER === 'web'
  const outDir = path.resolve(repoRoot, isWebCarrier ? 'dist-web' : 'dist/renderer')
  const releaseVersion = process.env.NIMI_WEB_VERSION?.trim() || readPackageVersion()
  const assetPrefix = isWebRelease ? `_releases/${releaseVersion}/assets` : 'assets'

  return {
    base: isWebRelease ? '/' : './',
    define: {
      'process.env': {},
      global: 'globalThis',
      'import.meta.env.VITE_NIMI_MODE': JSON.stringify('1'),
    },
    plugins: [
      nimiAppVitePlugin({
        root: repoRoot,
        ...(isWebRelease ? { release: true } : {}),
        ...(isWebCarrier ? { env: { NIMI_APP_CARRIER: 'web' } } : {}),
      }),
      normalizeHostedWebPublicPathsPlugin(isWebRelease),
      stripLegacyPublicBundlesPlugin(),
    ],
    server: {
      host: '127.0.0.1',
      port: 4410,
      strictPort: true,
    },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      sourcemap: false,
      assetsDir: assetPrefix,
      chunkSizeWarningLimit: 1200,
      ...(isWebRelease
        ? {
            rollupOptions: {
              output: {
                entryFileNames: `${assetPrefix}/[name]-[hash].js`,
                chunkFileNames: `${assetPrefix}/[name]-[hash].js`,
                assetFileNames: `${assetPrefix}/[name]-[hash][extname]`,
              },
            },
          }
        : {}),
    },
    test: {
      globals: true,
      environment: 'jsdom',
      include: ['src/**/*.test.{js,mjs}'],
    },
  }
})
