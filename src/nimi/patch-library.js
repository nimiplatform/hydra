import { isNimiStorageNotFoundError } from '@nimiplatform/sdk/app'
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

function createPatchId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `patch-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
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
    if (isNimiStorageNotFoundError(error)) {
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

const REVOCATION_REASON_CODES = new Set([
  'RUNTIME_CLIENT_SOURCE_PAUSED',
  'RUNTIME_CLIENT_NOT_ADMITTED',
  'SOURCE_NOT_ALLOWED',
  'RUNTIME_CLIENT_CONTEXT_INVALID',
  'PRIMARY_RUNTIME_BINDING_CHANGED',
  'RUNTIME_CLIENT_SOURCE_CHANGED',
])

function resolveAccountLabel(snapshot) {
  if (!snapshot) return null
  if (snapshot.identity?.status === 'signed-in' && snapshot.identity.user) {
    return snapshot.identity.user.displayName || snapshot.identity.user.handle || null
  }
  return null
}

function resolveIdentityViewKey(snapshot) {
  if (snapshot?.identity?.status !== 'signed-in') return null
  return typeof snapshot.identity.viewKey === 'string' && snapshot.identity.viewKey
    ? snapshot.identity.viewKey
    : null
}

function isSnapshotRevoked(snapshot) {
  if (!snapshot) return false
  if (snapshot.pendingRevocation === true) return true
  const reasonCode = snapshot.issue?.reasonCode
  return typeof reasonCode === 'string' && REVOCATION_REASON_CODES.has(reasonCode)
}

/**
 * Resolves the canonical `@nimiplatform/app-shell@0.27.0` viewKey using strict precedence:
 * `explicitViewKey ?? matchingWebViewViewKey ?? scope?.viewKey ?? null`.
 * Never prefers `scope.viewKey` over a matching `webView.viewKey`, and never falls back to
 * `snapshot.identity.viewKey`.
 */
export function resolveViewKey(explicitViewKey, snapshot, scope) {
  if (typeof explicitViewKey === 'string' && explicitViewKey) {
    return explicitViewKey
  }
  const webView = snapshot?.webView ?? null
  const webViewKey =
    typeof webView?.viewKey === 'string' && webView.viewKey ? webView.viewKey : null
  const matchingWebViewViewKey =
    webViewKey && (!scope || !webView?.scope || webView.scope === scope) ? webViewKey : null
  if (matchingWebViewViewKey) {
    return matchingWebViewViewKey
  }
  if (typeof scope?.viewKey === 'string' && scope.viewKey) {
    return scope.viewKey
  }
  return null
}

export function createPatchLibraryController() {
  const listeners = new Set()
  let started = false
  let attachedShell = null
  let activeScope = null
  let activeViewKey = null
  let activeIdentityViewKey = null
  let activeHasWebView = false
  let hydrationEpoch = 0

  let state = {
    connected: false,
    syncState: 'guest-local', // 'guest-local' | 'hydrating' | 'confirmed' | 'retained' | 'saving' | 'error'
    accountLabel: null,
    viewKey: null,
    revision: 0,
    lastConfirmedAt: null,
    lastError: null,
    guestPatches: readGuestPatchesFromLocalStorage(),
    pcPatches: [],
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
    }
  }

  function suspendLiveScope() {
    hydrationEpoch += 1
    abortAllSynthStreams()
    activeScope = null
    if (state.connected || state.syncState === 'hydrating' || state.syncState === 'saving') {
      setState({
        connected: false,
        syncState: state.pcPatches.length > 0 || state.viewKey ? 'retained' : 'guest-local',
      })
    }
  }

  function hasAuthenticatedOrResidualState() {
    return Boolean(
      state.connected ||
        state.syncState !== 'guest-local' ||
        state.pcPatches.length > 0 ||
        state.viewKey !== null ||
        state.accountLabel !== null ||
        state.lastError !== null ||
        state.revision !== 0 ||
        state.lastConfirmedAt !== null ||
        activeScope !== null ||
        activeViewKey !== null ||
        activeIdentityViewKey !== null ||
        activeHasWebView
    )
  }

  function clearAuthenticatedState({ reasonError = null } = {}) {
    hydrationEpoch += 1
    abortAllSynthStreams()
    activeScope = null
    activeViewKey = null
    activeIdentityViewKey = null
    activeHasWebView = false
    setState({
      connected: false,
      syncState: 'guest-local',
      accountLabel: null,
      viewKey: null,
      revision: 0,
      lastConfirmedAt: null,
      lastError: reasonError,
      pcPatches: [],
    })
  }

  async function hydrateConnectedScope(scope, snapshot, explicitViewKey) {
    if (!scope || !scope.client?.storage) {
      suspendLiveScope()
      return
    }

    const epoch = ++hydrationEpoch
    const viewKey = resolveViewKey(explicitViewKey, snapshot, scope)
    const previousViewKey = activeViewKey
    const nextIdentityViewKey = resolveIdentityViewKey(snapshot)
    const identityChanged = Boolean(
      activeIdentityViewKey &&
        nextIdentityViewKey &&
        activeIdentityViewKey !== nextIdentityViewKey
    )
    const viewChanged =
      Boolean(previousViewKey && viewKey && previousViewKey !== viewKey) || identityChanged
    if (viewChanged) {
      // Account / view switched: immediately cancel streams and drop prior account patches.
      abortAllSynthStreams()
    }

    activeScope = scope
    activeViewKey = viewKey
    if (nextIdentityViewKey) {
      activeIdentityViewKey = nextIdentityViewKey
    } else if (viewChanged) {
      activeIdentityViewKey = null
    }
    if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'webView')) {
      activeHasWebView = Boolean(snapshot.webView?.viewKey)
    } else if (viewChanged) {
      activeHasWebView = false
    }

    const sameRetainedView =
      !identityChanged && viewKey !== null && previousViewKey === viewKey

    const nextAccountLabel =
      resolveAccountLabel(snapshot) ?? (sameRetainedView ? state.accountLabel : null)

    setState({
      connected: true,
      syncState: 'hydrating',
      accountLabel: nextAccountLabel,
      viewKey,
      revision: sameRetainedView ? state.revision : 0,
      lastConfirmedAt: sameRetainedView ? state.lastConfirmedAt : null,
      lastError: null,
      pcPatches: sameRetainedView ? state.pcPatches : [],
    })

    try {
      const remote = await readRemotePatchLibrary(scope.client.storage)
      if (epoch !== hydrationEpoch || activeScope !== scope || scope.signal?.aborted) {
        return
      }

      const guestPatches = readGuestPatchesFromLocalStorage()

      setState({
        connected: true,
        syncState: 'confirmed',
        accountLabel: resolveAccountLabel(attachedShell?.snapshot ?? snapshot) ?? nextAccountLabel,
        viewKey,
        revision: remote.revision,
        lastConfirmedAt: remote.updatedAt,
        lastError: null,
        guestPatches,
        pcPatches: remote.patches,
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
    const hasExplicitScope = Object.prototype.hasOwnProperty.call(detail, 'scope')
    const nextScope = hasExplicitScope ? detail.scope : (attachedShell?.scope ?? null)
    const hasExplicitViewKey = Object.prototype.hasOwnProperty.call(detail, 'viewKey')
    const detailViewKey = hasExplicitViewKey ? detail.viewKey : undefined
    const shellSnapshot = attachedShell?.snapshot ?? null
    if (!nextScope) {
      const resolvedDisconnectedViewKey = hasExplicitViewKey
        ? typeof detailViewKey === 'string' && detailViewKey
          ? detailViewKey
          : null
        : resolveViewKey(undefined, shellSnapshot, null)
      const sameRetainedView = hasExplicitViewKey
        ? Boolean(resolvedDisconnectedViewKey) &&
          (!activeViewKey || resolvedDisconnectedViewKey === activeViewKey)
        : !resolvedDisconnectedViewKey ||
          !activeViewKey ||
          resolvedDisconnectedViewKey === activeViewKey
      const nextIdentityViewKey = resolveIdentityViewKey(shellSnapshot)
      const identityChanged = Boolean(
        activeIdentityViewKey &&
          nextIdentityViewKey &&
          activeIdentityViewKey !== nextIdentityViewKey
      )
      const explicitClearReason =
        detail.reason === 'signed-out' ||
        detail.reason === 'revoked' ||
        detail.reason === 'manual-disconnect' ||
        detail.reason === 'session-changed'
      const isTransientRetained =
        sameRetainedView &&
        !identityChanged &&
        !isSnapshotRevoked(shellSnapshot) &&
        shellSnapshot?.identity?.status !== 'signed-out' &&
        !explicitClearReason &&
        detail.retained !== false &&
        (detail.retained === true || detail.reason === 'transient-disconnect')
      if (isTransientRetained) {
        suspendLiveScope()
        return
      }
      clearAuthenticatedState()
      return
    }
    void hydrateConnectedScope(nextScope, shellSnapshot, detailViewKey)
  }

  function handleStateChange(event) {
    const snapshot = event?.detail?.snapshot ?? attachedShell?.snapshot ?? null
    if (!snapshot) return

    // Check revocation (pendingRevocation & app-shell revocation reason codes) BEFORE explicit signed-out.
    if (isSnapshotRevoked(snapshot)) {
      if (hasAuthenticatedOrResidualState()) {
        clearAuthenticatedState()
      }
      return
    }

    const explicitSignedOut =
      snapshot.identity?.status === 'signed-out' ||
      snapshot.runtime?.reason === 'signed-out'
    if (explicitSignedOut) {
      if (hasAuthenticatedOrResidualState()) {
        clearAuthenticatedState()
      }
      return
    }

    const nextScope =
      snapshot.runtime?.status === 'connected'
        ? snapshot.runtime.scope
        : (snapshot.webView?.scope ?? null)
    const snapshotViewKey = resolveViewKey(undefined, snapshot, nextScope)
    const nextIdentityViewKey = resolveIdentityViewKey(snapshot)
    const identityChanged = Boolean(
      activeIdentityViewKey &&
        nextIdentityViewKey &&
        activeIdentityViewKey !== nextIdentityViewKey
    )

    if (!nextScope) {
      const viewChanged =
        Boolean(activeViewKey) &&
        ((activeHasWebView && snapshot.webView === null) ||
          (snapshotViewKey !== null && snapshotViewKey !== activeViewKey))
      const shouldClear =
        snapshot.runtime?.reason === 'manual-disconnect' ||
        identityChanged ||
        viewChanged
      if (shouldClear) {
        if (hasAuthenticatedOrResidualState()) {
          clearAuthenticatedState()
        }
      } else if (state.connected || activeScope) {
        suspendLiveScope()
      }
      return
    }

    if (nextScope !== activeScope || identityChanged) {
      void hydrateConnectedScope(nextScope, snapshot)
    } else {
      if (nextIdentityViewKey) {
        activeIdentityViewKey = nextIdentityViewKey
      }
      if (Object.prototype.hasOwnProperty.call(snapshot, 'webView')) {
        activeHasWebView = Boolean(snapshot.webView?.viewKey)
      }
      const patch = {}
      const nextLabel = resolveAccountLabel(snapshot)
      if (nextLabel !== state.accountLabel) {
        patch.accountLabel = nextLabel
      }
      if (snapshotViewKey && snapshotViewKey !== activeViewKey) {
        activeViewKey = snapshotViewKey
        patch.viewKey = snapshotViewKey
      }
      if (Object.keys(patch).length > 0) {
        setState(patch)
      }
    }
  }

  function handleDisconnected(event) {
    const detail = event?.detail || {}
    if (detail.retained === false) {
      clearAuthenticatedState()
      return
    }
    suspendLiveScope()
  }

  function handleRevoked() {
    clearAuthenticatedState()
  }

  function attachShell(shell) {
    if (!shell || attachedShell === shell) return
    detachShell()
    attachedShell = shell
    shell.addEventListener('nimi:scope-change', handleScopeChange)
    shell.addEventListener('nimi:state-change', handleStateChange)
    shell.addEventListener('nimi:disconnected', handleDisconnected)
    shell.addEventListener('nimi:revoked', handleRevoked)

    // Passive startup check ONLY — never calls requireNimiRuntime({ silent: false }).
    if (shell.scope) {
      void hydrateConnectedScope(shell.scope, shell.snapshot ?? null)
    }
  }

  function detachShell() {
    if (!attachedShell) return
    attachedShell.removeEventListener('nimi:scope-change', handleScopeChange)
    attachedShell.removeEventListener('nimi:state-change', handleStateChange)
    attachedShell.removeEventListener('nimi:disconnected', handleDisconnected)
    attachedShell.removeEventListener('nimi:revoked', handleRevoked)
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
    setState({ guestPatches: normalized })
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

  function prepareStorageMutation(scope) {
    const snapshot = attachedShell?.snapshot ?? null
    const nextViewKey = resolveViewKey(undefined, snapshot, scope)
    const nextIdentityViewKey = resolveIdentityViewKey(snapshot)
    const identityChanged = Boolean(
      activeIdentityViewKey &&
        nextIdentityViewKey &&
        activeIdentityViewKey !== nextIdentityViewKey
    )
    const viewChanged =
      Boolean(activeViewKey && nextViewKey && activeViewKey !== nextViewKey) || identityChanged
    if (viewChanged) {
      abortAllSynthStreams()
      activeViewKey = nextViewKey
      activeIdentityViewKey = nextIdentityViewKey
      if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'webView')) {
        activeHasWebView = Boolean(snapshot.webView?.viewKey)
      } else {
        activeHasWebView = false
      }
    }
    setState({
      syncState: 'saving',
      lastError: null,
      ...(viewChanged
        ? {
            accountLabel: resolveAccountLabel(snapshot),
            viewKey: nextViewKey,
            revision: 0,
            lastConfirmedAt: null,
            pcPatches: [],
          }
        : {}),
    })
    return { snapshot, nextViewKey, nextIdentityViewKey, viewChanged }
  }

  async function savePcPatch({ id, name, code }) {
    const cleanCode = String(code || '').trim()
    if (!cleanCode) {
      return { status: 'error', message: 'Cannot save an empty patch.' }
    }

    const res = await requireStorageScope('Save Patch to Nimi PC')
    if (!res.ok) return res

    const { scope } = res
    const { snapshot, nextViewKey, nextIdentityViewKey, viewChanged } =
      prepareStorageMutation(scope)
    const cleanName = String(name || '').trim() || 'Hydra Patch'
    const now = new Date().toISOString()

    try {
      // Read latest remote patches first if we haven't hydrated this scope yet
      let basePatches = viewChanged ? [] : state.pcPatches
      let baseRevision = viewChanged ? 0 : state.revision
      if (activeScope !== scope || !state.connected || viewChanged) {
        const remote = await readRemotePatchLibrary(scope.client.storage)
        basePatches = remote.patches
        baseRevision = remote.revision
        activeScope = scope
        activeViewKey = nextViewKey
        if (nextIdentityViewKey) {
          activeIdentityViewKey = nextIdentityViewKey
        }
        if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'webView')) {
          activeHasWebView = Boolean(snapshot.webView?.viewKey)
        }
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

      activeViewKey = nextViewKey
      setState({
        connected: true,
        syncState: 'confirmed',
        accountLabel:
          resolveAccountLabel(attachedShell?.snapshot ?? snapshot) ??
          (viewChanged ? null : state.accountLabel),
        viewKey: nextViewKey,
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
    const { snapshot, nextViewKey, nextIdentityViewKey, viewChanged } =
      prepareStorageMutation(scope)

    try {
      let basePatches = viewChanged ? [] : state.pcPatches
      let baseRevision = viewChanged ? 0 : state.revision
      if (activeScope !== scope || !state.connected || viewChanged) {
        const remote = await readRemotePatchLibrary(scope.client.storage)
        basePatches = remote.patches
        baseRevision = remote.revision
        activeScope = scope
        activeViewKey = nextViewKey
        if (nextIdentityViewKey) {
          activeIdentityViewKey = nextIdentityViewKey
        }
        if (snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'webView')) {
          activeHasWebView = Boolean(snapshot.webView?.viewKey)
        }
      }

      const nextPatches = basePatches.filter((p) => p.id !== id)
      const written = await writeRemotePatchLibrary(
        scope.client.storage,
        nextPatches,
        baseRevision + 1
      )
      activeViewKey = nextViewKey
      setState({
        connected: true,
        syncState: 'confirmed',
        accountLabel:
          resolveAccountLabel(attachedShell?.snapshot ?? snapshot) ??
          (viewChanged ? null : state.accountLabel),
        viewKey: nextViewKey,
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
  }
}

export const patchLibrary = createPatchLibraryController()
