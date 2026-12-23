// @vitest-environment-options {"storageQuota":512}
import { afterEach, expect, it } from 'vitest'
import { createPatchLibraryController, GUEST_PATCHES_STORAGE_KEY } from '../patch-library.js'

afterEach(() => localStorage.clear())

it('keeps the previous library intact after over-quota inserts and replacements', () => {
  const library = createPatchLibraryController()
  const code = '  osc(2).out()  \n'
  const saved = library.saveGuestPatch({ name: 'Draft', code })
  expect(saved.status).toBe('saved')
  expect(saved.patch.code).toBe(code)
  const stored = localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)
  for (const id of [undefined, saved.patch.id]) {
    const result = library.saveGuestPatch({ id, name: 'Too big', code: 'x'.repeat(535) })
    expect(result).toMatchObject({ status: 'error', reason: 'quota' })
    expect(localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toBe(stored)
    expect(library.getSnapshot().guestPatches).toEqual([saved.patch])
    expect(createPatchLibraryController().getSnapshot().guestPatches).toEqual([saved.patch])
  }
  expect(library.saveGuestPatch({ name: 'Empty', code: '\n \t' }).status).toBe('error')
  expect(library.deleteGuestPatch(saved.patch.id).status).toBe('deleted')
  expect(createPatchLibraryController().getSnapshot().guestPatches).toEqual([])
})

it('does not overwrite an unreadable library when saving or deleting', () => {
  const original = '{"patches":['
  localStorage.setItem(GUEST_PATCHES_STORAGE_KEY, original)
  const library = createPatchLibraryController()
  expect(library.saveGuestPatch({ name: 'New', code: 'osc().out()' }).status).toBe('error')
  expect(library.deleteGuestPatch('previous').status).toBe('error')
  expect(localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toBe(original)
})

it('keeps the original list when saving a deletion would exceed the quota', () => {
  // The supported compact array takes less space than the versioned document.
  const original = JSON.stringify([
    { id: 'keep', name: 'A', code: 'x'.repeat(330) },
    { id: 'remove', name: 'B', code: 'osc().out()' },
  ])
  localStorage.setItem(GUEST_PATCHES_STORAGE_KEY, original)
  const library = createPatchLibraryController()
  const result = library.deleteGuestPatch('remove')
  expect(result).toMatchObject({ status: 'error', reason: 'quota' })
  expect(library.getSnapshot().guestPatches).toHaveLength(2)
  expect(localStorage.getItem(GUEST_PATCHES_STORAGE_KEY)).toBe(original)
})
