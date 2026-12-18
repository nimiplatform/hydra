import {
  getActiveNimiShell,
  guardNimiRuntime,
  isBlockedNimiResult,
  waitForActiveNimiShell,
} from './env.js'
import { abortAllSynthStreams } from './synth-ai.js'

export const PATCH_LIBRARY_JSON_PATH = 'hydra/v1/patches.json'
export const PATCH_LIBRARY_ASSET_PATH = 'hydra/v1/patches-payload.json'
/** Keep direct JSON writes comfortably below Runtime's 256 KiB single-doc limit. */
export const INLINE_JSON_LIMIT_BYTES = 200 * 1024

export const GUEST_PATCHES_STORAGE_KEY = 'hydra-nimi-guest-patches-v1'
const GUEST_IMPORT_DISMISSED_PREFIX = 'hydra-nimi-import-dismissed-v1:'

function createPatchId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `patch-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

function isNotFoundError(error) {
  if (!error || typeof error !== 'object') return false
  const combined =
    `${String(error.code ?? '')} ${String(error.reasonCode ?? '')} ${String(error.message ?? '')}`.toLowerCase()
  return (
    error.status === 404 ||
    combined.includes('not-found') ||
    combined.includes('not_found') ||
    combined.includes('not found') ||
    combined.includes('enoent') ||
    combined.includes('missing')
  )
}

export async function computePrefixedSha256(bytes) {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  const hex = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return `sha256:${hex}`
}

export function normalizePatchEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : createPatchId()
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Untitled Patch'
  const code = typeof raw.code === 'string' ? raw.code : ''
  if (!code.trim()) return null
  const now = new Date().toISOString()
  return {
    id,
    name,
    code,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  }
}

export function normalizePatchList(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const normalized = []
  for (const item of list) {
    const entry = normalizePatchEntry(item)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    normalized.push(entry)
  }
  normalized.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return normalized
}

export function readGuestPatchesFromLocalStorage() {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    const raw = window.localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return normalizePatchList(parsed)
    if (parsed && Array.isArray(parsed.patches)) return normalizePatchList(parsed.patches)
    return []
  } catch {
    return []
  }
}

export function writeGuestPatchesToLocalStorage(patches) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    const normalized = normalizePatchList(patches)
    window.localStorage.setItem(
      GUEST_PATCHES_STORAGE_KEY,
      JSON.stringify({
        format: 'hydra.guest-patches/v1',
        schemaVersion: 1,
        patches: normalized,
      })
    )
  } catch {
    // Ignore browser quota errors.
  }
}

function isImportDismissedForViewKey(viewKey) {
  if (!viewKey || typeof window === 'undefined' || !window.localStorage) return false
  try {
    return window.localStorage.getItem(`${GUEST_IMPORT_DISMISSED_PREFIX}${viewKey}`) === '1'
  } catch {
    return false
  }
}

function markImportDismissedForViewKey(viewKey) {
  if (!viewKey || typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(`${GUEST_IMPORT_DISMISSED_PREFIX}${viewKey}`, '1')
  } catch {
    // Ignore storage failures.
  }
}

async function readAssetText(assets, relativePath) {
  const readResult = await assets.read({ relativePath })
  const chunks = []
  let total = 0
  for await (const chunk of readResult.body) {
    chunks.push(chunk)
    total += chunk.byteLength
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return {
    text: new TextDecoder().decode(merged),
    bytes: merged,
  }
}

export async function readRemotePatchLibrary(storage) {
  try {
    const doc = await storage.readJson(PATCH_LIBRARY_JSON_PATH)
    const value = doc?.value
    if (!value || typeof value !== 'object') {
      return { patches: [], updatedAt: null, revision: 0 }
    }

    if (value.format === 'hydra.nimi-patches-pointer/v1' && typeof value.assetPath === 'string') {
      const { text } = await readAssetText(storage.assets, value.assetPath)
      const parsed = JSON.parse(text)
      return {
        patches: normalizePatchList(parsed?.patches),
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : value.updatedAt ?? null,
        revision: Number.isInteger(parsed?.revision) ? parsed.revision : value.revision ?? 1,
      }
    }

    return {
      patches: normalizePatchList(value.patches),
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
      revision: Number.isInteger(value.revision) ? value.revision : 1,
    }
  } catch (error) {
    if (isNotFoundError(error)) {
      return { patches: [], updatedAt: null, revision: 0 }
    }
    throw error
  }
}

export async function writeRemotePatchLibrary(storage, patches, revision = 1) {
  const normalized = normalizePatchList(patches)
  const updatedAt = new Date().toISOString()
  const payload = {
    format: 'hydra.nimi-patches/v1',
    schemaVersion: 1,
    revision,
    updatedAt,
    patches: normalized,
  }

  const encoded = new TextEncoder().encode(JSON.stringify(payload))
  if (encoded.byteLength <= INLINE_JSON_LIMIT_BYTES) {
    await storage.writeJson(PATCH_LIBRARY_JSON_PATH, payload)
    return {
      storedVia: 'json',
      sizeBytes: encoded.byteLength,
      updatedAt,
      revision,
      patches: normalized,
    }
  }

  const sha256 = await computePrefixedSha256(encoded)
  await storage.assets.write({
    relativePath: PATCH_LIBRARY_ASSET_PATH,
    mediaType: 'application/json',
    body: encoded,
  })
  const pointer = {
    format: 'hydra.nimi-patches-pointer/v1',
    schemaVersion: 1,
    revision,
    updatedAt,
    count: normalized.length,
    assetPath: PATCH_LIBRARY_ASSET_PATH,
    assetSha256: sha256,
    sizeBytes: encoded.byteLength,
  }
  await storage.writeJson(PATCH_LIBRARY_JSON_PATH, pointer)
  return {
    storedVia: 'assets',
    sizeBytes: encoded.byteLength,
    updatedAt,
    revision,
    patches: normalized,
  }
}

function resolveAccountLabel(snapshot) {
  if (!snapshot) return null
  if (snapshot.identity?.status === 'signed-in' && snapshot.identity.user) {
    return snapshot.identity.user.displayName || snapshot.identity.user.handle || null
  }
  return null
}

export function createPatchLibraryController() {
  const listeners = new Set()
  let started = false
  let attachedShell = null
  let activeScope = null
  let activeViewKey = null
  let hydrationEpoch = 0

  let state = {
    connected: false,
    syncState: 'guest-local', // 'guest-local' | 'hydrating' | 'confirmed' | 'saving' | 'error'
    accountLabel: null,
    viewKey: null,
    revision: 0,
    lastConfirmedAt: null,
    lastError: null,
    guestPatches: readGuestPatchesFromLocalStorage(),
    pcPatches: [],
    pendingGuestImport: null, // { viewKey, guestCount } | null
  }

  function emit() {
    const snapshot = getSnapshot()
    for (const listener of listeners) {
      try {
        listener(snapshot)
      } catch {
        // Isolate subscriber exceptions.
      }
    }
  }

  function setState(patch) {
    state = { ...state, ...patch }
    emit()
  }

  function getSnapshot() {
    return {
      ...state,
      guestPatches: [...state.guestPatches],
      pcPatches: [...state.pcPatches],
      pendingGuestImport: state.pendingGuestImport ? { ...state.pendingGuestImport } : null,
    }
  }

  function clearAuthenticatedState({ reasonError = null } = {}) {
    hydrationEpoch += 1
    abortAllSynthStreams()
    activeScope = null
    activeViewKey = null
    setState({
      connected: false,
      syncState: 'guest-local',
      accountLabel: null,
      viewKey: null,
      revision: 0,
      lastConfirmedAt: null,
      lastError: reasonError,
      pcPatches: [],
      pendingGuestImport: null,
    })
  }

  async function hydrateConnectedScope(scope, snapshot) {
    if (!scope || !scope.client?.storage) {
      clearAuthenticatedState()
      return
    }

    const epoch = ++hydrationEpoch
    const viewKey = scope.viewKey || snapshot?.webView?.viewKey || 'connected'
    const previousViewKey = activeViewKey
    if (previousViewKey && previousViewKey !== viewKey) {
      // Account / view switched: immediately cancel streams and drop prior account patches.
      abortAllSynthStreams()
    }

    activeScope = scope
    activeViewKey = viewKey

    setState({
      connected: true,
      syncState: 'hydrating',
      accountLabel: resolveAccountLabel(snapshot),
      viewKey,
      lastError: null,
      pcPatches: previousViewKey === viewKey ? state.pcPatches : [],
      pendingGuestImport: null,
    })

    try {
      const remote = await readRemotePatchLibrary(scope.client.storage)
      if (epoch !== hydrationEpoch || activeScope !== scope || scope.signal?.aborted) {
        return
      }

      const guestPatches = readGuestPatchesFromLocalStorage()
      const shouldPromptImport =
        guestPatches.length > 0 && !isImportDismissedForViewKey(viewKey)

      setState({
        connected: true,
        syncState: 'confirmed',
        accountLabel: resolveAccountLabel(snapshot),
        viewKey,
        revision: remote.revision,
        lastConfirmedAt: remote.updatedAt,
        lastError: null,
        guestPatches,
        pcPatches: remote.patches,
        pendingGuestImport: shouldPromptImport
          ? { viewKey, guestCount: guestPatches.length }
          : null,
      })
    } catch (error) {
      if (epoch !== hydrationEpoch || activeScope !== scope) return
      setState({
        connected: true,
        syncState: 'error',
        lastError: error instanceof Error ? error.message : String(error),
      })
    }
  }

  function handleScopeChange(event) {
    const detail = event?.detail || {}
    const nextScope = detail.scope ?? attachedShell?.scope ?? null
    if (!nextScope) {
      clearAuthenticatedState()
      return
    }
    void hydrateConnectedScope(nextScope, attachedShell?.snapshot ?? null)
  }

  function handleStateChange(event) {
    const snapshot = event?.detail?.snapshot ?? attachedShell?.snapshot ?? null
    if (!snapshot) return
    const nextScope =
      snapshot.runtime?.status === 'connected' ? snapshot.runtime.scope : null
    if (!nextScope) {
      if (state.connected || state.pcPatches.length > 0) {
        clearAuthenticatedState()
      }
      return
    }
    if (nextScope !== activeScope) {
      void hydrateConnectedScope(nextScope, snapshot)
    } else {
      const nextLabel = resolveAccountLabel(snapshot)
      if (nextLabel !== state.accountLabel) {
        setState({ accountLabel: nextLabel })
      }
    }
  }

  function handleDisconnectedOrRevoked() {
    clearAuthenticatedState()
  }

  function attachShell(shell) {
    if (!shell || attachedShell === shell) return
    detachShell()
    attachedShell = shell
    shell.addEventListener('nimi:scope-change', handleScopeChange)
    shell.addEventListener('nimi:state-change', handleStateChange)
    shell.addEventListener('nimi:disconnected', handleDisconnectedOrRevoked)
    shell.addEventListener('nimi:revoked', handleDisconnectedOrRevoked)

    // Passive startup check ONLY — never calls requireNimiRuntime({ silent: false }).
    if (shell.scope) {
      void hydrateConnectedScope(shell.scope, shell.snapshot ?? null)
    }
  }

  function detachShell() {
    if (!attachedShell) return
    attachedShell.removeEventListener('nimi:scope-change', handleScopeChange)
    attachedShell.removeEventListener('nimi:state-change', handleStateChange)
    attachedShell.removeEventListener('nimi:disconnected', handleDisconnectedOrRevoked)
    attachedShell.removeEventListener('nimi:revoked', handleDisconnectedOrRevoked)
    attachedShell = null
  }

  function start() {
    if (started) return
    started = true
    setState({ guestPatches: readGuestPatchesFromLocalStorage() })

    const immediateShell = getActiveNimiShell()
    if (immediateShell) {
      attachShell(immediateShell)
      return
    }

    void waitForActiveNimiShell({ timeoutMs: 8000 })
      .then((shell) => {
        if (!started) return
        attachShell(shell)
      })
      .catch(() => {
        // Running standalone or shell not mounted yet; stay cleanly in guest-local mode.
      })
  }

  function stop() {
    started = false
    detachShell()
    clearAuthenticatedState()
  }

  function subscribe(listener) {
    listeners.add(listener)
    listener(getSnapshot())
    return () => {
      listeners.delete(listener)
    }
  }

  // ── Guest Local CRUD (always available without sign-in) ──────────────────

  function saveGuestPatch({ id, name, code }) {
    const cleanCode = String(code || '').trim()
    if (!cleanCode) {
      return { status: 'error', message: 'Cannot save an empty patch.' }
    }
    const cleanName = String(name || '').trim() || 'Guest Patch'
    const now = new Date().toISOString()
    const current = readGuestPatchesFromLocalStorage()
    const existingIndex = id ? current.findIndex((p) => p.id === id) : -1
    const entry =
      existingIndex >= 0
        ? {
            ...current[existingIndex],
            name: cleanName,
            code: cleanCode,
            updatedAt: now,
          }
        : {
            id: id || createPatchId(),
            name: cleanName,
            code: cleanCode,
            createdAt: now,
            updatedAt: now,
          }

    const next =
      existingIndex >= 0
        ? current.map((p, idx) => (idx === existingIndex ? entry : p))
        : [entry, ...current]
    writeGuestPatchesToLocalStorage(next)
    const normalized = normalizePatchList(next)
    setState({ guestPatches: normalized })
    return { status: 'saved', scope: 'guest', patch: entry }
  }

  function deleteGuestPatch(id) {
    const current = readGuestPatchesFromLocalStorage()
    const next = current.filter((p) => p.id !== id)
    writeGuestPatchesToLocalStorage(next)
    const normalized = normalizePatchList(next)
    const nextPending =
      state.pendingGuestImport && normalized.length === 0 ? null : state.pendingGuestImport
    setState({ guestPatches: normalized, pendingGuestImport: nextPending })
    return { status: 'deleted', scope: 'guest', id }
  }

  // ── Nimi PC Managed Storage CRUD (on-demand guard) ───────────────────────

  async function requireStorageScope(feature) {
    const guard = await guardNimiRuntime({
      feature,
      action: 'storage',
    })
    if (!guard.ok) {
      if (isBlockedNimiResult(guard)) {
        return {
          ok: false,
          status: 'connection-required',
          reason: guard.reason,
          prompted: guard.prompted,
        }
      }
      return {
        ok: false,
        status: 'error',
        message: 'Nimi Runtime storage is currently unavailable.',
      }
    }
    return { ok: true, scope: guard.scope }
  }

  async function connectAndRefreshPcLibrary({ feature = 'Nimi PC Patch Library' } = {}) {
    const res = await requireStorageScope(feature)
    if (!res.ok) return res
    await hydrateConnectedScope(res.scope, attachedShell?.snapshot ?? null)
    return { status: 'connected', patches: state.pcPatches }
  }

  async function savePcPatch({ id, name, code }) {
    const cleanCode = String(code || '').trim()
    if (!cleanCode) {
      return { status: 'error', message: 'Cannot save an empty patch.' }
    }

    const res = await requireStorageScope('Save Patch to Nimi PC')
    if (!res.ok) return res

    const { scope } = res
    const cleanName = String(name || '').trim() || 'Hydra Patch'
    const now = new Date().toISOString()

    setState({ syncState: 'saving', lastError: null })

    try {
      // Read latest remote patches first if we haven't hydrated this scope yet
      let basePatches = state.pcPatches
      let baseRevision = state.revision
      if (activeScope !== scope || !state.connected) {
        const remote = await readRemotePatchLibrary(scope.client.storage)
        basePatches = remote.patches
        baseRevision = remote.revision
        activeScope = scope
        activeViewKey = scope.viewKey || 'connected'
      }

      const existingIndex = id ? basePatches.findIndex((p) => p.id === id) : -1
      const entry =
        existingIndex >= 0
          ? {
              ...basePatches[existingIndex],
              name: cleanName,
              code: cleanCode,
              updatedAt: now,
            }
          : {
              id: id || createPatchId(),
              name: cleanName,
              code: cleanCode,
              createdAt: now,
              updatedAt: now,
            }

      const nextPatches =
        existingIndex >= 0
          ? basePatches.map((p, idx) => (idx === existingIndex ? entry : p))
          : [entry, ...basePatches]

      const written = await writeRemotePatchLibrary(
        scope.client.storage,
        nextPatches,
        baseRevision + 1
      )

      setState({
        connected: true,
        syncState: 'confirmed',
        viewKey: scope.viewKey || state.viewKey,
        revision: written.revision,
        lastConfirmedAt: written.updatedAt,
        lastError: null,
        pcPatches: written.patches,
      })

      return { status: 'saved', scope: 'nimi-pc', patch: entry, updatedAt: written.updatedAt }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setState({ syncState: 'error', lastError: message })
      return { status: 'error', message }
    }
  }

  async function deletePcPatch(id) {
    const res = await requireStorageScope('Delete Patch from Nimi PC')
    if (!res.ok) return res

    const { scope } = res
    setState({ syncState: 'saving', lastError: null })

    try {
      const nextPatches = state.pcPatches.filter((p) => p.id !== id)
      const written = await writeRemotePatchLibrary(
        scope.client.storage,
        nextPatches,
        state.revision + 1
      )
      setState({
        connected: true,
        syncState: 'confirmed',
        revision: written.revision,
        lastConfirmedAt: written.updatedAt,
        lastError: null,
        pcPatches: written.patches,
      })
      return { status: 'deleted', scope: 'nimi-pc', id }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setState({ syncState: 'error', lastError: message })
      return { status: 'error', message }
    }
  }

  async function importGuestPatchesToPc({ clearGuestAfterImport = false } = {}) {
    const guestPatches = readGuestPatchesFromLocalStorage()
    if (guestPatches.length === 0) {
      setState({ pendingGuestImport: null })
      return { status: 'noop', importedCount: 0 }
    }

    const res = await requireStorageScope('Import Guest Drafts to Nimi PC')
    if (!res.ok) return res

    const { scope } = res
    setState({ syncState: 'saving', lastError: null })

    try {
      const remote = await readRemotePatchLibrary(scope.client.storage)
      const existingIds = new Set(remote.patches.map((p) => p.id))
      const toAdd = guestPatches.filter((p) => !existingIds.has(p.id))
      const merged = normalizePatchList([...toAdd, ...remote.patches])
      const written = await writeRemotePatchLibrary(
        scope.client.storage,
        merged,
        remote.revision + 1
      )

      const viewKey = scope.viewKey || activeViewKey
      if (viewKey) markImportDismissedForViewKey(viewKey)

      let remainingGuest = guestPatches
      if (clearGuestAfterImport) {
        writeGuestPatchesToLocalStorage([])
        remainingGuest = []
      }

      setState({
        connected: true,
        syncState: 'confirmed',
        revision: written.revision,
        lastConfirmedAt: written.updatedAt,
        lastError: null,
        guestPatches: remainingGuest,
        pcPatches: written.patches,
        pendingGuestImport: null,
      })

      return { status: 'imported', importedCount: toAdd.length, totalPcCount: written.patches.length }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setState({ syncState: 'error', lastError: message })
      return { status: 'error', message }
    }
  }

  function dismissGuestImport() {
    const viewKey = state.pendingGuestImport?.viewKey || activeViewKey
    if (viewKey) markImportDismissedForViewKey(viewKey)
    setState({ pendingGuestImport: null })
  }

  return {
    start,
    stop,
    subscribe,
    getSnapshot,
    saveGuestPatch,
    deleteGuestPatch,
    connectAndRefreshPcLibrary,
    savePcPatch,
    deletePcPatch,
    importGuestPatchesToPc,
    dismissGuestImport,
  }
}

export const patchLibrary = createPatchLibraryController()
