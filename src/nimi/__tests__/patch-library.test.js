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

  it('isolates guest drafts on connect and prompts explicitly before importing into Nimi PC', async () => {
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

    // Save guest draft while disconnected
    library.saveGuestPatch({
      name: 'Local Rain',
      code: 'noise(5, 0.2).out()',
    })

    // Connect Alice's scope — guest draft must NOT be merged silently into storage!
    shell.scope = scope
    shell.snapshot = {
      identity: { status: 'signed-in', user: { displayName: 'Alice' } },
      runtime: { status: 'connected', scope },
    }
    shell.dispatch('nimi:scope-change', { scope, viewKey: 'acct-alice' })

    await vi.waitFor(() => {
      expect(library.getSnapshot().syncState).toBe('confirmed')
    })

    expect(storage.writeJson).not.toHaveBeenCalled()
    expect(library.getSnapshot().pcPatches).toHaveLength(0)
    expect(library.getSnapshot().pendingGuestImport).toEqual({
      viewKey: 'acct-alice',
      guestCount: 1,
    })

    // User explicitly confirms import
    const imported = await library.importGuestPatchesToPc()
    expect(imported.status).toBe('imported')
    expect(imported.importedCount).toBe(1)
    expect(storage.writeJson).toHaveBeenCalledWith(
      PATCH_LIBRARY_JSON_PATH,
      expect.objectContaining({ format: 'hydra.nimi-patches/v1' })
    )
    expect(library.getSnapshot().pcPatches).toHaveLength(1)
    expect(library.getSnapshot().pcPatches[0].name).toBe('Local Rain')
    expect(library.getSnapshot().pendingGuestImport).toBeNull()

    library.stop()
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
