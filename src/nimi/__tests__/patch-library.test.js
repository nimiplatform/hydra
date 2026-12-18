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
      code: 'noise(5, 0.2).out()',
    })
    expect(localSaved.status).toBe('saved')

    // Connect Alice's scope — local patches must NOT be silently merged and no forced import modal/banner state is raised
    shell.scope = scope
    shell.snapshot = {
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
        identity: { status: 'signed-in', user: { displayName: 'Carol' } },
        runtime: { status: 'connected', scope },
        webView: { viewKey: 'acct-carol', scope },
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
      identity: { status: 'signed-in', user: { displayName: 'Carol' } },
      runtime: { status: 'recovering' },
      pendingRevocation: false,
      webView: { viewKey: 'acct-carol', scope: null },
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
      identity: { status: 'signed-out' },
      runtime: { status: 'disconnected' },
      pendingRevocation: false,
      webView: null,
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
})
