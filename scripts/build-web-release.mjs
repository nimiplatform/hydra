import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { packHostedWeb } from '@nimiplatform/app-tools/web/release'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(repoRoot, 'dist-web')

const archiveEnv = process.env.NIMI_WEB_ARCHIVE?.trim() || ''
const archivePath = archiveEnv ? path.resolve(repoRoot, archiveEnv) : ''

const requireFromRoot = createRequire(path.join(repoRoot, 'package.json'))

function resolvePackageBin(pkgName, binName) {
  const pkgJsonPath = requireFromRoot.resolve(`${pkgName}/package.json`)
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'))
  const rel = typeof pkgJson.bin === 'string' ? pkgJson.bin : pkgJson.bin?.[binName]
  if (!rel) {
    throw new Error(`Unable to resolve "${binName}" CLI entry from ${pkgName}/package.json.`)
  }
  return path.resolve(path.dirname(pkgJsonPath), rel)
}

const viteEntry = resolvePackageBin('vite', 'vite')

// Defer archive packing until after Vite's post-build pruning and SPA hygiene checks.
const buildEnv = {
  ...process.env,
  NODE_ENV: 'production',
  NIMI_APP_CARRIER: 'web',
}
delete buildEnv.NIMI_WEB_ARCHIVE

const buildResult = spawnSync(process.execPath, [viteEntry, 'build', '--mode', 'web-release'], {
  cwd: repoRoot,
  env: buildEnv,
  stdio: 'inherit',
})

if (buildResult.error) {
  throw buildResult.error
}
if (buildResult.status !== 0) {
  process.exit(buildResult.status ?? 1)
}

// Defense-in-depth cleanup for files incompatible with Hosted Web SPA hosting.
for (const excludedPath of [
  '404.html',
  'service-worker.js',
  'sw.js',
  '__nimi',
  'bundle.js',
  'bundle.min.js',
  'bundle.min.js.map',
]) {
  const fullPath = path.join(outDir, excludedPath)
  if (existsSync(fullPath)) {
    rmSync(fullPath, { recursive: true, force: true })
  }
}

const indexHtmlPath = path.join(outDir, 'index.html')
const manifestPath = path.join(outDir, 'nimi-web-bundle.json')
if (!existsSync(indexHtmlPath)) {
  throw new Error(`Hosted Web release build missing index.html in ${outDir}`)
}
if (!existsSync(manifestPath)) {
  throw new Error(`Hosted Web release build missing nimi-web-bundle.json in ${outDir}`)
}

const bundleManifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const bundleVersion = bundleManifest.version
if (typeof bundleVersion !== 'string' || !bundleVersion.trim()) {
  throw new Error('nimi-web-bundle.json is missing a valid version.')
}

const assetsDir = `_releases/${bundleVersion}/assets`
// Keep the font paths relative to the versioned stylesheets.
for (const asset of ['css', 'webfonts']) {
  renameSync(path.join(outDir, asset), path.join(outDir, assetsDir, asset))
}
const html = readFileSync(indexHtmlPath, 'utf8')
  .replaceAll('href="/css/', `href="/${assetsDir}/css/`)
  .replace('<script src="/p5.min.js" defer></script>', '')
// p5 is already bundled into the isolated preview document.
rmSync(path.join(outDir, 'p5.min.js'))
writeFileSync(indexHtmlPath, html)

const requiredPaths = [
  assetsDir,
  `_releases/${bundleVersion}/app-icon.png`,
  'favicon.png',
  `${assetsDir}/css/style.css`,
  `${assetsDir}/css/fontawesome.css`,
  `${assetsDir}/css/codemirror.css`,
  `${assetsDir}/css/tomorrow-night-eighties.css`,
  `${assetsDir}/css/show-hint.css`,
  `${assetsDir}/css/modal.css`,
  `${assetsDir}/webfonts/fa-solid-900.woff2`,
]

for (const rel of requiredPaths) {
  if (!existsSync(path.join(outDir, rel))) {
    throw new Error(`Hosted Web release build missing required runtime asset "${rel}" in ${outDir}`)
  }
}

const builtAssets = readdirSync(path.join(outDir, assetsDir))
if (!builtAssets.some((file) => file.endsWith('.js'))) {
  throw new Error(`Hosted Web release build missing JS bundle in ${assetsDir}`)
}
if (builtAssets.some((file) => file.endsWith('.map'))) {
  throw new Error(`Hosted Web release build unexpectedly emitted source maps in ${assetsDir}`)
}

if (archivePath) {
  mkdirSync(path.dirname(archivePath), { recursive: true })
  await packHostedWeb(outDir, archivePath, { root: repoRoot })
}
