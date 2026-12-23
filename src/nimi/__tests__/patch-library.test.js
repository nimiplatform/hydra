import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  resetNimiOverrides,
  setNimiShellOverrides,
  setRequireRuntimeOverride,
} from '../env.js'
import {
  createPatchLibraryController,
  GUEST_PATCHES_STORAGE_KEY,
  INLINE_JSON_LIMIT_BYTES,
  PATCH_LIBRARY_ASSET_PATH,
  PATCH_LIBRARY_JSON_PATH,
  readRemotePatchLibrary,
  resolveViewKey,
  writeRemotePatchLibrary,
} from '../patch-library.js'
import { getActiveSynthStreamCount, streamGenerateHydraPatch } from '../synth-ai.js'

function createMockShell({ scope = null, snapshot = null } = {}) {
  const target = new EventTarget()
  const shell = {
    scope,
    snapshot,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatch(name, detail) {
      target.dispatchEvent(new CustomEvent(name, { detail }))
    },
  }
  return shell
}

function createMemoryStorage(initialJson = new Map()) {
  const jsonDocs = new Map(initialJson)
  const assetDocs = new Map()
  return {
    jsonDocs,
    assetDocs,
    readJson: vi.fn(async (relativePath) => {
      if (!jsonDocs.has(relativePath)) {
        const err = new Error('not_found')
        err.code = 'NOT_FOUND'
        throw err
      }
      const value = jsonDocs.get(relativePath)
      return { value, sizeBytes: JSON.stringify(value).length }
    }),
    writeJson: vi.fn(async (relativePath, value) => {
      jsonDocs.set(relativePath, structuredClone(value))
      return { value, sizeBytes: JSON.stringify(value).length }
    }),
    removeJson: vi.fn(async (relativePath) => ({
      removed: jsonDocs.delete(relativePath),
    })),
    assets: {
      write: vi.fn(async ({ relativePath, body }) => {
        assetDocs.set(relativePath, new Uint8Array(body))
        return { relativePath }
      }),
      read: vi.fn(async ({ relativePath }) => {
        const bytes = assetDocs.get(relativePath)
        if (!bytes) {
          const err = new Error('not_found')
          err.code = 'NOT_FOUND'
          throw err
        }
        return {
          body: (async function* () {
            yield bytes
          })(),
        }
      }),
    },
  }
}

describe('Hydra Nimi PC Patch Library & Guest Isolation', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    resetNimiOverrides()
    window.localStorage.clear()
  })

  it('starts passively in guest-preview without ever invoking requireNimiRuntime', () => {
    const requireMock = vi.fn()
    setRequireRuntimeOverride(requireMock)

    const shell = createMockShell({ scope: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })

    const library = createPatchLibraryController()
    library.start()

    const snap = library.getSnapshot()
    expect(snap.connected).toBe(false)
    expect(snap.syncState).toBe('guest-local')
    expect(requireMock).not.toHaveBeenCalled()

    const saved = library.saveGuestPatch({
      name: 'Guest Neon',
      code: 'osc(10, 0.1, 1).out()',
    })
    expect(saved.status).toBe('saved')
    expect(saved.scope).toBe('guest')
    expect(library.getSnapshot().guestPatches).toHaveLength(1)
    expect(window.localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toContain('Guest Neon')

    library.stop()
  })

  it('guards PC save on demand and never claims saved when disconnected', async () => {
    const requireMock = vi.fn(async () => ({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
    }))
    setRequireRuntimeOverride(requireMock)

    const shell = createMockShell({ scope: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })

    const library = createPatchLibraryController()
    library.start()

    const res = await library.savePcPatch({
      name: 'Attempted PC Patch',
      code: 'voronoi(5).out()',
    })
    expect(res.status).toBe('connection-required')
    expect(requireMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'storage' })
    )
    expect(library.getSnapshot().pcPatches).toHaveLength(0)
    expect(library.getSnapshot().lastConfirmedAt).toBeNull()

    library.stop()
  })

  it('isolates local patches on connect with zero forced import prompt and allows explicit Save to Nimi PC', async () => {
    const storage = createMemoryStorage()
    const abortController = new AbortController()
    const scope = {
      viewKey: 'acct-alice',
      signal: abortController.signal,
      client: { storage },
    }
    const shell = createMockShell({ scope: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope }))

    const library = createPatchLibraryController()
    library.start()

    // Save local patch while disconnected
    const localSaved = library.saveGuestPatch({
      name: 'Local Rain',
      code: '  noise(5, 0.2).out()  \n',
    })
    expect(localSaved.status).toBe('saved')

    // Connect Alice's scope — local patches must NOT be silently merged and no forced import modal/banner state is raised
    shell.scope = scope
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      view: { viewKey: scope.viewKey, scope },
      revoked: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' } },
      runtime: { status: 'connected', scope },
    }
    shell.dispatch('nimi:scope-change', {
      scope,
      viewKey: 'acct-alice',
      retained: false,
      reason: 'connected',
    })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    expect(storage.writeJson).not.toHaveBeenCalled()
    expect(library.getSnapshot().pcPatches).toHaveLength(0)
    expect(library.getSnapshot().guestPatches).toHaveLength(1)
    expect('pendingGuestImport' in library.getSnapshot()).toBe(false)

    // User explicitly saves a chosen patch to Nimi PC
    const savedToPc = await library.savePcPatch({
      name: localSaved.patch.name,
      code: localSaved.patch.code,
    })
    expect(savedToPc.status).toBe('saved')
    expect(storage.writeJson).toHaveBeenCalledWith(
      PATCH_LIBRARY_JSON_PATH,
      expect.objectContaining({ format: 'hydra.nimi-patches/v1' })
    )
    expect(library.getSnapshot().pcPatches).toHaveLength(1)
    expect(library.getSnapshot().pcPatches[0].name).toBe('Local Rain')
    const reloaded = await readRemotePatchLibrary(storage)
    expect(reloaded.patches[0].code).toBe('  noise(5, 0.2).out()  \n')

    library.stop()
  })

  it('preserves user state and cached PC patches on transient disconnect while aborting in-flight AI streams, and clears PC cache only on explicit sign-out', async () => {
    const storage = createMemoryStorage()
    const scopeAbort = new AbortController()
    let aiCancelled = false

    const hangingStream = {
      cancel: vi.fn(async () => {
        aiCancelled = true
      }),
      async *[Symbol.asyncIterator]() {
        await new Promise((resolve) => setTimeout(resolve, 500))
        if (!aiCancelled) yield { type: 'completed' }
      },
    }

    const scope = {
      viewKey: 'acct-carol',
      signal: scopeAbort.signal,
      client: {
        storage,
        ai: { text: { streamTurn: async () => hangingStream } },
      },
    }

    const shell = createMockShell({
      scope,
      snapshot: {
        webView: null,
        pendingRevocation: false,
        revoked: false,
        identity: { status: 'signed-in', user: { displayName: 'Carol' } },
        runtime: { status: 'connected', scope },
        view: { viewKey: 'acct-carol', scope },
      },
    })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope }))

    const library = createPatchLibraryController()
    library.start()

    await vi.waitFor(() => {
      expect(library.getSnapshot().connected).toBe(true)
    })

    library.saveGuestPatch({
      name: 'Local Warmup',
      code: 'osc(8, 0.2, 0.5).out()',
    })
    const savedPc = await library.savePcPatch({
      name: 'Carol Live Set',
      code: 'voronoi(6, 0.2).kaleid(4).out()',
    })
    expect(savedPc.status).toBe('saved')

    // Start an in-flight AI stream
    const aiPromise = streamGenerateHydraPatch({ vibe: 'amber aurora' })
    await vi.waitFor(() => {
      expect(getActiveSynthStreamCount()).toBe(1)
    })

    // Transient disconnect: retained=true, reason='transient-disconnect'
    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Carol' } },
      runtime: { status: 'recovering' },
      revoked: false,
      view: { viewKey: 'acct-carol', scope: null },
    }
    shell.dispatch('nimi:disconnected', { manual: false, retained: true })
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: 'acct-carol',
      retained: true,
      reason: 'transient-disconnect',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    // In-flight AI stream MUST abort immediately
    const aiRes = await aiPromise
    expect(aiRes.status).toBe('cancelled')
    expect(aiCancelled).toBe(true)
    expect(getActiveSynthStreamCount()).toBe(0)

    // Retained user state, local patches, and cached PC patches MUST NOT be wiped
    const transientSnap = library.getSnapshot()
    expect(transientSnap.connected).toBe(false)
    expect(transientSnap.syncState).toBe('retained')
    expect(transientSnap.pcPatches).toHaveLength(1)
    expect(transientSnap.pcPatches[0].name).toBe('Carol Live Set')
    expect(transientSnap.guestPatches).toHaveLength(1)
    expect(window.localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toContain('Local Warmup')

    // Now explicit sign-out: retained=false, reason='signed-out'
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: null,
      retained: false,
      reason: 'signed-out',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    // Private Nimi PC cache is cleared; local browser patches remain untouched
    const signedOutSnap = library.getSnapshot()
    expect(signedOutSnap.connected).toBe(false)
    expect(signedOutSnap.syncState).toBe('guest-local')
    expect(signedOutSnap.pcPatches).toEqual([])
    expect(signedOutSnap.accountLabel).toBeNull()
    expect(signedOutSnap.viewKey).toBeNull()
    expect(signedOutSnap.guestPatches).toHaveLength(1)
    expect(window.localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toContain('Local Warmup')

    library.stop()
  })

  it('handles carrier-neutral storage not-found errors via isNimiStorageNotFoundError and rethrows real errors', async () => {
    const cases = [
      Object.assign(new Error('missing entry'), { reasonCode: 'APP_STORAGE_ENTRY_NOT_FOUND' }),
      Object.assign(new Error('bridge not found'), { code: 'not-found' }),
      Object.assign(new Error('grpc not found'), { grpcCode: 5 }),
    ]

    for (const err of cases) {
      const storage = {
        readJson: vi.fn(async () => {
          throw err
        }),
      }
      const res = await readRemotePatchLibrary(storage)
      expect(res).toEqual({ patches: [], updatedAt: null, revision: 0 })
    }

    const permissionError = Object.assign(new Error('access denied'), {
      reasonCode: 'APP_STORAGE_PERMISSION_DENIED',
    })
    const failingStorage = {
      readJson: vi.fn(async () => {
        throw permissionError
      }),
    }
    await expect(readRemotePatchLibrary(failingStorage)).rejects.toThrow('access denied')
  })

  it('clears authenticated PC patches and aborts in-flight AI streams on nimi:revoked / scope-change(null)', async () => {
    const storage = createMemoryStorage()
    const scopeAbort = new AbortController()
    let aiCancelled = false

    const hangingStream = {
      cancel: vi.fn(async () => {
        aiCancelled = true
      }),
      async *[Symbol.asyncIterator]() {
        await new Promise((resolve) => setTimeout(resolve, 500))
        if (!aiCancelled) yield { type: 'completed' }
      },
    }

    const scope = {
      viewKey: 'acct-bob',
      signal: scopeAbort.signal,
      client: {
        storage,
        ai: { text: { streamTurn: async () => hangingStream } },
      },
    }

    const shell = createMockShell({
      scope,
      snapshot: {
        webView: null,
        pendingRevocation: false,
        view: { viewKey: scope.viewKey, scope },
        revoked: false,
        identity: { status: 'signed-in', user: { displayName: 'Bob' } },
        runtime: { status: 'connected', scope },
      },
    })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope }))

    const library = createPatchLibraryController()
    library.start()

    await vi.waitFor(() => {
      expect(library.getSnapshot().connected).toBe(true)
    })

    const saved = await library.savePcPatch({
      name: 'Bob Secret Shader',
      code: 'osc(30).kaleid(5).out()',
    })
    expect(saved.status).toBe('saved')
    expect(library.getSnapshot().pcPatches).toHaveLength(1)

    // Start an in-flight AI generation stream
    const aiPromise = streamGenerateHydraPatch({ vibe: 'cosmic nebula' })
    await vi.waitFor(() => {
      expect(getActiveSynthStreamCount()).toBe(1)
    })

    // Revoke authorization!
    shell.scope = null
    shell.dispatch('nimi:revoked', { reasonCode: 'AUTH_REVOKED' })

    const aiRes = await aiPromise
    expect(aiRes.status).toBe('cancelled')
    expect(aiCancelled).toBe(true)
    expect(getActiveSynthStreamCount()).toBe(0)

    // Authenticated PC patches & identity must be completely cleared from memory
    const afterSnap = library.getSnapshot()
    expect(afterSnap.connected).toBe(false)
    expect(afterSnap.syncState).toBe('guest-local')
    expect(afterSnap.accountLabel).toBeNull()
    expect(afterSnap.viewKey).toBeNull()
    expect(afterSnap.pcPatches).toEqual([])

    library.stop()
  })

  it('spills over large patch libraries to storage.assets with SHA-256 pointer and reads back cleanly', async () => {
    const storage = createMemoryStorage()
    const bigBody = `// ${'x'.repeat(INLINE_JSON_LIMIT_BYTES + 1024)}\nosc(10).out()`
    const patches = [
      {
        id: 'big-1',
        name: 'Huge Generative Set',
        code: bigBody,
        createdAt: '2026-12-18T00:00:00.000Z',
        updatedAt: '2026-12-18T00:00:00.000Z',
      },
    ]

    const written = await writeRemotePatchLibrary(storage, patches, 3)
    expect(written.storedVia).toBe('assets')
    expect(storage.assets.write).toHaveBeenCalledWith(
      expect.objectContaining({ relativePath: PATCH_LIBRARY_ASSET_PATH })
    )
    expect(storage.jsonDocs.get(PATCH_LIBRARY_JSON_PATH)).toMatchObject({
      format: 'hydra.nimi-patches-pointer/v1',
      assetPath: PATCH_LIBRARY_ASSET_PATH,
    })

    const readBack = await readRemotePatchLibrary(storage)
    expect(readBack.revision).toBe(3)
    expect(readBack.patches).toHaveLength(1)
    expect(readBack.patches[0].name).toBe('Huge Generative Set')
    expect(readBack.patches[0].code).toBe(bigBody)
  })

  it('clears prior account patches, revision, and metadata immediately on cross-account viewKey switch and session-changed', async () => {
    const aliceStorage = createMemoryStorage()
    const bobStorage = {
      readJson: vi.fn(async () => {
        throw new Error('temporary bob storage error')
      }),
      writeJson: vi.fn(),
    }

    const aliceAbort = new AbortController()
    const bobAbort = new AbortController()
    const aliceScope = {
      viewKey: 'acct-alice',
      signal: aliceAbort.signal,
      client: { storage: aliceStorage },
    }
    const bobScope = {
      viewKey: 'acct-bob',
      signal: bobAbort.signal,
      client: { storage: bobStorage },
    }

    const shell = createMockShell({
      scope: aliceScope,
      snapshot: {
        webView: null,
        pendingRevocation: false,
        revoked: false,
        identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'acct-alice' },
        runtime: { status: 'connected', scope: aliceScope },
        view: { viewKey: 'acct-alice', scope: aliceScope },
      },
    })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope: aliceScope }))

    const library = createPatchLibraryController()
    library.start()

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    const saved = await library.savePcPatch({
      name: 'Alice Private Shader',
      code: 'osc(40).kaleid(6).out()',
    })
    expect(saved.status).toBe('saved')
    expect(library.getSnapshot().pcPatches).toHaveLength(1)
    expect(library.getSnapshot().revision).toBe(1)
    expect(library.getSnapshot().lastConfirmedAt).not.toBeNull()

    // Switch directly to Bob's scope whose hydration fails — Alice's patches/revision/timestamp must already be cleared
    shell.scope = bobScope
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      revoked: false,
      identity: { status: 'signed-in', user: { displayName: 'Bob' }, viewKey: 'acct-bob' },
      runtime: { status: 'connected', scope: bobScope },
      view: { viewKey: 'acct-bob', scope: bobScope },
    }
    shell.dispatch('nimi:scope-change', {
      scope: bobScope,
      viewKey: 'acct-bob',
      retained: false,
      reason: 'connected',
    })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('error')
    })

    const bobSnap = library.getSnapshot()
    expect(bobSnap.viewKey).toBe('acct-bob')
    expect(bobSnap.pcPatches).toEqual([])
    expect(bobSnap.revision).toBe(0)
    expect(bobSnap.lastConfirmedAt).toBeNull()

    // Explicit manual-disconnect and session-changed clear authenticated state
    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Bob' }, viewKey: 'acct-bob' },
      runtime: { status: 'disconnected', reason: 'manual-disconnect' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: null,
      retained: false,
      reason: 'session-changed',
    })
    const clearedSnap = library.getSnapshot()
    expect(clearedSnap.connected).toBe(false)
    expect(clearedSnap.syncState).toBe('guest-local')
    expect(clearedSnap.viewKey).toBeNull()
    expect(clearedSnap.pcPatches).toEqual([])

    library.stop()
  })

  it('never retains prior account state when scope-change carries a mismatched viewKey or explicit runtime signed-out', async () => {
    const storage = createMemoryStorage()
    const scope = {
      viewKey: 'acct-alice',
      signal: new AbortController().signal,
      client: { storage },
    }
    const shell = createMockShell({
      scope,
      snapshot: {
        webView: null,
        pendingRevocation: false,
        revoked: false,
        identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'acct-alice' },
        runtime: { status: 'connected', scope },
        view: { viewKey: 'acct-alice', scope },
      },
    })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope }))

    const library = createPatchLibraryController()
    library.start()
    await vi.waitFor(() => {
      expect(library.getSnapshot().connected).toBe(true)
    })

    await library.savePcPatch({ name: 'Alice Draft', code: 'noise(3).out()' })
    expect(library.getSnapshot().pcPatches).toHaveLength(1)

    // Even if retained:true were erroneously sent with a different viewKey, fail closed and clear!
    shell.scope = null
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: 'acct-other',
      retained: true,
      reason: 'transient-disconnect',
    })

    const snap = library.getSnapshot()
    expect(snap.connected).toBe(false)
    expect(snap.syncState).toBe('guest-local')
    expect(snap.viewKey).toBeNull()
    expect(snap.pcPatches).toEqual([])

    library.stop()
  })

  it('resolves canonical viewKey with strict App Shell 0.28 precedence without mixing identity namespace', () => {
    const scope1 = { viewKey: 'connection-1' }
    const scope2 = { viewKey: 'connection-2' }
    const hostedSnapshot = {
      webView: null,
      pendingRevocation: false,
      revoked: false,
      identity: { status: 'signed-in', viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope1 },
      view: { viewKey: 'web-1-1', scope: scope1 },
    }
    const desktopSnapshot = {
      webView: null,
      pendingRevocation: false,
      revoked: false,
      identity: { status: 'signed-in', viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope1 },
      view: { viewKey: scope1.viewKey, scope: scope1 },
    }
    const desktopDisconnectedSnapshot = {
      webView: null,
      pendingRevocation: false,
      revoked: false,
      identity: { status: 'signed-in', viewKey: 'identity-1' },
      runtime: { status: 'disconnected' },
      view: null,
    }

    expect(resolveViewKey('web-2-1', hostedSnapshot, scope1)).toBe('web-2-1')
    expect(resolveViewKey(undefined, hostedSnapshot, scope1)).toBe('web-1-1')
    // Stale view belonging to scope1 must not mask a different scope2
    expect(resolveViewKey(undefined, hostedSnapshot, scope2)).toBe('connection-2')
    expect(resolveViewKey(undefined, desktopSnapshot, scope1)).toBe('connection-1')
    // Must never fall back to snapshot.identity.viewKey
    expect(resolveViewKey(undefined, desktopDisconnectedSnapshot, null)).toBeNull()
  })

  it('preserves Hosted Web PC patches and revision across save/delete, retained transient disconnect (web-1-1), and reconnect (connection-2) with zero false clears', async () => {
    const storage = createMemoryStorage()
    const scope1 = {
      viewKey: 'connection-1',
      signal: new AbortController().signal,
      client: { storage },
    }
    const scope2 = {
      viewKey: 'connection-2',
      signal: new AbortController().signal,
      client: { storage },
    }
    let currentScope = scope1

    const shell = createMockShell({ scope: null, snapshot: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope: currentScope }))

    const library = createPatchLibraryController()
    const history = []
    const unsubscribe = library.subscribe((snap) => history.push(snap))
    library.start()

    // Connect Hosted Web session with distinct App Shell 0.28 namespaces
    shell.scope = scope1
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope1 },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: scope1 },
    }
    shell.dispatch('nimi:scope-change', {
      scope: scope1,
      viewKey: 'web-1-1',
      retained: false,
      reason: 'connected',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })
    expect(library.getSnapshot().viewKey).toBe('web-1-1')

    // Save two patches and delete one — viewKey must remain canonical 'web-1-1', never 'connection-1'
    const first = await library.savePcPatch({ name: 'Hosted A', code: 'osc(10).out()' })
    expect(first.status).toBe('saved')
    const second = await library.savePcPatch({ name: 'Hosted B', code: 'noise(5).out()' })
    expect(second.status).toBe('saved')
    expect(library.getSnapshot().viewKey).toBe('web-1-1')
    expect(library.getSnapshot().revision).toBe(2)

    const deleted = await library.deletePcPatch(second.patch.id)
    expect(deleted.status).toBe('deleted')
    expect(library.getSnapshot().viewKey).toBe('web-1-1')
    expect(library.getSnapshot().revision).toBe(3)
    expect(library.getSnapshot().pcPatches.map((p) => p.name)).toEqual(['Hosted A'])

    // Track every snapshot from this point forward to guarantee ZERO false clears
    history.length = 0

    // Retained transient disconnect keeps view 'web-1-1' with scope: null
    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'recovering' },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: null },
    }
    shell.dispatch('nimi:disconnected', { manual: false, retained: true })
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: 'web-1-1',
      retained: true,
      reason: 'transient-disconnect',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    const retainedSnap = library.getSnapshot()
    expect(retainedSnap.connected).toBe(false)
    expect(retainedSnap.syncState).toBe('retained')
    expect(retainedSnap.viewKey).toBe('web-1-1')
    expect(retainedSnap.revision).toBe(3)
    expect(retainedSnap.pcPatches.map((p) => p.name)).toEqual(['Hosted A'])

    // Reconnect with a fresh connection scope ('connection-2') under the same view ('web-1-1')
    let releaseRead
    const originalReadJson = storage.readJson
    storage.readJson = vi.fn(async (relativePath) => {
      await new Promise((resolve) => {
        releaseRead = resolve
      })
      return originalReadJson(relativePath)
    })

    currentScope = scope2
    shell.scope = scope2
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope2 },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: scope2 },
    }
    shell.dispatch('nimi:scope-change', {
      scope: scope2,
      viewKey: 'web-1-1',
      retained: true,
      reason: 'connected',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    // Even while hydrating on connection-2, retained PC patches and revision MUST stay intact
    const hydratingSnap = library.getSnapshot()
    expect(hydratingSnap.connected).toBe(true)
    expect(hydratingSnap.syncState).toBe('hydrating')
    expect(hydratingSnap.viewKey).toBe('web-1-1')
    expect(hydratingSnap.revision).toBe(3)
    expect(hydratingSnap.pcPatches.map((p) => p.name)).toEqual(['Hosted A'])

    releaseRead()
    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    const reconnectedSnap = library.getSnapshot()
    expect(reconnectedSnap.viewKey).toBe('web-1-1')
    expect(reconnectedSnap.revision).toBe(3)
    expect(reconnectedSnap.pcPatches.map((p) => p.name)).toEqual(['Hosted A'])

    // Save on the reconnected scope ('connection-2') still keeps canonical 'web-1-1'
    storage.readJson = originalReadJson
    const third = await library.savePcPatch({ name: 'Hosted C', code: 'voronoi(4).out()' })
    expect(third.status).toBe('saved')
    expect(library.getSnapshot().viewKey).toBe('web-1-1')
    expect(library.getSnapshot().revision).toBe(4)

    for (const snap of history) {
      expect(snap.viewKey).toBe('web-1-1')
      expect(snap.syncState).not.toBe('guest-local')
      expect(snap.pcPatches.length).toBeGreaterThanOrEqual(1)
      expect(snap.revision).toBeGreaterThanOrEqual(3)
    }

    unsubscribe()
    library.stop()
  })

  it('keeps Desktop (scope-backed view) connection-1 consistent across scope-change and same-tick state-change (identity-1) with zero false clears', async () => {
    const storage = createMemoryStorage()
    const desktopScope = {
      viewKey: 'connection-1',
      signal: new AbortController().signal,
      client: { storage },
    }
    const shell = createMockShell({ scope: null, snapshot: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope: desktopScope }))

    const library = createPatchLibraryController()
    const history = []
    const unsubscribe = library.subscribe((snap) => history.push(snap))
    library.start()

    shell.scope = desktopScope
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: desktopScope },
      revoked: false,
      view: { viewKey: desktopScope.viewKey, scope: desktopScope },
    }
    shell.dispatch('nimi:scope-change', {
      scope: desktopScope,
      viewKey: 'connection-1',
      retained: false,
      reason: 'connected',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    const saved = await library.savePcPatch({ name: 'Desktop Shader', code: 'shape(5).out()' })
    expect(saved.status).toBe('saved')
    expect(library.getSnapshot().viewKey).toBe('connection-1')

    history.length = 0

    // Subsequent same-tick / follow-up Desktop state-change events with view: null and identity-1 must NEVER clear
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })
    expect(library.getSnapshot().connected).toBe(true)
    expect(library.getSnapshot().viewKey).toBe('connection-1')
    expect(library.getSnapshot().pcPatches).toHaveLength(1)
    expect(library.getSnapshot().revision).toBe(1)

    // Even a transient Desktop state-change with view: null and same identity-1 suspends instead of falsely clearing
    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'recovering' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    const suspendedSnap = library.getSnapshot()
    expect(suspendedSnap.connected).toBe(false)
    expect(suspendedSnap.syncState).toBe('retained')
    expect(suspendedSnap.viewKey).toBe('connection-1')
    expect(suspendedSnap.pcPatches).toHaveLength(1)
    expect(suspendedSnap.revision).toBe(1)

    for (const snap of history) {
      expect(snap.syncState).not.toBe('guest-local')
      expect(snap.viewKey).toBe('connection-1')
      expect(snap.pcPatches).toHaveLength(1)
    }

    unsubscribe()
    library.stop()
  })

  it('clears PC patches and resets authenticated state on cross-account switch (web-1-1 -> web-2-1) while preserving guest patches', async () => {
    const aliceStorage = createMemoryStorage()
    const bobStorage = createMemoryStorage()
    const aliceScope = {
      viewKey: 'connection-1',
      signal: new AbortController().signal,
      client: { storage: aliceStorage },
    }
    const bobScope = {
      viewKey: 'connection-2',
      signal: new AbortController().signal,
      client: { storage: bobStorage },
    }

    const shell = createMockShell({ scope: null, snapshot: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope: aliceScope }))

    const library = createPatchLibraryController()
    library.start()

    library.saveGuestPatch({ name: 'Guest Preserved', code: 'osc(6, 0.1).out()' })

    shell.scope = aliceScope
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: aliceScope },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: aliceScope },
    }
    shell.dispatch('nimi:scope-change', {
      scope: aliceScope,
      viewKey: 'web-1-1',
      retained: false,
      reason: 'connected',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    await library.savePcPatch({ name: 'Alice Vault', code: 'osc(30).kaleid(6).out()' })
    expect(library.getSnapshot().pcPatches.map((p) => p.name)).toEqual(['Alice Vault'])
    expect(library.getSnapshot().revision).toBe(1)

    // Switch directly to Bob's account (web-2-1 / identity-2 / connection-2)
    let releaseBobRead
    const origBobRead = bobStorage.readJson
    bobStorage.readJson = vi.fn(async (relativePath) => {
      await new Promise((resolve) => {
        releaseBobRead = resolve
      })
      return origBobRead(relativePath)
    })

    shell.scope = bobScope
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Bob' }, viewKey: 'identity-2' },
      runtime: { status: 'connected', scope: bobScope },
      revoked: false,
      view: { viewKey: 'web-2-1', scope: bobScope },
    }
    shell.dispatch('nimi:scope-change', {
      scope: bobScope,
      viewKey: 'web-2-1',
      retained: false,
      reason: 'connected',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    // Immediately upon switching accounts, Alice's PC patches and revision are wiped while guest patches remain
    const switchingSnap = library.getSnapshot()
    expect(switchingSnap.viewKey).toBe('web-2-1')
    expect(switchingSnap.accountLabel).toBe('Bob')
    expect(switchingSnap.pcPatches).toEqual([])
    expect(switchingSnap.revision).toBe(0)
    expect(switchingSnap.lastConfirmedAt).toBeNull()
    expect(switchingSnap.guestPatches.map((p) => p.name)).toEqual(['Guest Preserved'])

    releaseBobRead()
    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    const bobConfirmed = library.getSnapshot()
    expect(bobConfirmed.viewKey).toBe('web-2-1')
    expect(bobConfirmed.accountLabel).toBe('Bob')
    expect(bobConfirmed.pcPatches).toEqual([])
    expect(bobConfirmed.revision).toBe(0)
    expect(bobConfirmed.guestPatches.map((p) => p.name)).toEqual(['Guest Preserved'])
    expect(window.localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toContain('Guest Preserved')

    library.stop()
  })

  it('clears residual lastError and error syncState on state-change-only explicit signed-out after manual-disconnect or revocation', async () => {
    const storage = createMemoryStorage()
    const scope1 = {
      viewKey: 'connection-1',
      signal: new AbortController().signal,
      client: { storage },
    }
    const shell = createMockShell({ scope: null, snapshot: null })
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })
    setRequireRuntimeOverride(async () => ({ ok: true, scope: scope1 }))

    const library = createPatchLibraryController()
    library.start()
    library.saveGuestPatch({ name: 'Keep Guest', code: 'osc(5).out()' })

    // 1) manual-disconnect -> stale in-flight write error -> state-change-only explicit signed-out
    shell.scope = scope1
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope1 },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: scope1 },
    }
    shell.dispatch('nimi:scope-change', {
      scope: scope1,
      viewKey: 'web-1-1',
      retained: false,
      reason: 'connected',
    })
    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    let rejectWrite
    const origWriteJson = storage.writeJson
    storage.writeJson = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectWrite = reject
        })
    )
    const pendingSave = library.savePcPatch({ name: 'In-flight', code: 'noise(2).out()' })
    await vi.waitFor(() => {
      expect(typeof rejectWrite).toBe('function')
    })

    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'disconnected', reason: 'manual-disconnect' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:scope-change', {
      scope: null,
      viewKey: null,
      retained: false,
      reason: 'manual-disconnect',
    })
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    // In-flight write fails after manual-disconnect, leaving residual error state while viewKey/pcPatches are already empty
    rejectWrite(new Error('PC disconnected during write'))
    const saveRes = await pendingSave
    expect(saveRes.status).toBe('error')
    expect(library.getSnapshot().connected).toBe(false)
    expect(library.getSnapshot().viewKey).toBeNull()
    expect(library.getSnapshot().pcPatches).toEqual([])
    expect(library.getSnapshot().syncState).toBe('error')
    expect(library.getSnapshot().lastError).toBe('PC disconnected during write')

    // Now explicit signed-out arrives via nimi:state-change ONLY (no nimi:scope-change because scope/viewKey were already null)
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    const afterManualSignOut = library.getSnapshot()
    expect(afterManualSignOut.connected).toBe(false)
    expect(afterManualSignOut.syncState).toBe('guest-local')
    expect(afterManualSignOut.lastError).toBeNull()
    expect(afterManualSignOut.accountLabel).toBeNull()
    expect(afterManualSignOut.viewKey).toBeNull()
    expect(afterManualSignOut.pcPatches).toEqual([])
    expect(afterManualSignOut.guestPatches.map((p) => p.name)).toEqual(['Keep Guest'])

    // 2) App Shell 0.28 revocation reason code & revoked -> stale error -> state-change-only signed-out
    storage.writeJson = origWriteJson
    const scope2 = {
      viewKey: 'connection-2',
      signal: new AbortController().signal,
      client: { storage },
    }
    setRequireRuntimeOverride(async () => ({ ok: true, scope: scope2 }))
    shell.scope = scope2
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope2 },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: scope2 },
    }
    shell.dispatch('nimi:scope-change', {
      scope: scope2,
      viewKey: 'web-1-1',
      retained: false,
      reason: 'connected',
    })
    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })
    await library.savePcPatch({ name: 'Revoked Vault', code: 'osc(20).out()' })
    expect(library.getSnapshot().pcPatches).toHaveLength(1)

    // Revocation reasonCode via state-change clears immediately even while identity is still signed-in
    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'unavailable' },
      revoked: true,
      issue: {
        area: 'runtime',
        reasonCode: 'RUNTIME_CLIENT_SOURCE_PAUSED',
        message: 'App source paused.',
      },
      view: null,
    }
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })
    expect(library.getSnapshot().syncState).toBe('guest-local')
    expect(library.getSnapshot().pcPatches).toEqual([])
    expect(library.getSnapshot().viewKey).toBeNull()

    // Simulate revoked + stale write error followed by state-change-only explicit signed-out
    let rejectRevokedWrite
    storage.writeJson = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectRevokedWrite = reject
        })
    )
    const scope3 = {
      viewKey: 'connection-3',
      signal: new AbortController().signal,
      client: { storage },
    }
    setRequireRuntimeOverride(async () => ({ ok: true, scope: scope3 }))
    shell.scope = scope3
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-in', user: { displayName: 'Alice' }, viewKey: 'identity-1' },
      runtime: { status: 'connected', scope: scope3 },
      revoked: false,
      view: { viewKey: 'web-1-1', scope: scope3 },
    }
    shell.dispatch('nimi:scope-change', {
      scope: scope3,
      viewKey: 'web-1-1',
      retained: false,
      reason: 'connected',
    })
    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    const revokedSave = library.savePcPatch({ name: 'Pending Revoke', code: 'noise(3).out()' })
    await vi.waitFor(() => {
      expect(typeof rejectRevokedWrite).toBe('function')
    })

    shell.scope = null
    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      revoked: true,
      view: null,
    }
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    rejectRevokedWrite(new Error('Revoked during write'))
    await revokedSave
    expect(library.getSnapshot().syncState).toBe('error')
    expect(library.getSnapshot().lastError).toBe('Revoked during write')

    shell.snapshot = {
      webView: null,
      pendingRevocation: false,
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected', reason: 'signed-out' },
      revoked: false,
      view: null,
    }
    shell.dispatch('nimi:state-change', { snapshot: shell.snapshot })

    const afterRevokedSignOut = library.getSnapshot()
    expect(afterRevokedSignOut.connected).toBe(false)
    expect(afterRevokedSignOut.syncState).toBe('guest-local')
    expect(afterRevokedSignOut.lastError).toBeNull()
    expect(afterRevokedSignOut.accountLabel).toBeNull()
    expect(afterRevokedSignOut.viewKey).toBeNull()
    expect(afterRevokedSignOut.pcPatches).toEqual([])
    expect(afterRevokedSignOut.guestPatches.map((p) => p.name)).toEqual(['Keep Guest'])

    library.stop()
  })
})
