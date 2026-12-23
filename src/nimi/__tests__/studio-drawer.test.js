import EventEmitter from 'nanobus'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isSynthSlotReady,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  resetNimiOverrides,
  setNimiShellOverrides,
  setRequireRuntimeOverride,
} from '../env.js'
import { createPatchLibraryController } from '../patch-library.js'
import { mountNimiStudioDrawer } from '../studio-drawer.js'
import store from '../../stores/store.js'
import editorStore from '../../stores/editor-store.js'

describe('Nimi AI Visual Patch Studio Drawer', () => {
  let container
  let emitter
  let state
  let library
  let mounted

  beforeEach(() => {
    window.localStorage.clear()
    container = document.createElement('div')
    container.id = 'nimi-studio-root'
    document.body.appendChild(container)

    emitter = new EventEmitter()
    state = {
      nimiDrawerOpen: false,
      nimiDrawerTab: 'ai',
      translation: { selectedLanguage: 'en' },
      editor: {
        editor: {
          getValue: vi.fn(() => 'osc(10, 0.1, 1.2).out()'),
        },
      },
    }

    const shell = new EventTarget()
    shell.scope = null
    shell.snapshot = null
    setNimiShellOverrides({
      getNimiShell: () => shell,
      waitForNimiShell: async () => shell,
    })

    library = createPatchLibraryController()
    mounted = mountNimiStudioDrawer({ container, state, emitter, library })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    mounted?.destroy()
    library?.stop()
    container?.remove()
    resetNimiOverrides()
  })

  it('starts collapsed on cold open with zero intrusive Nimi status text or forced import banners, and mounts <nimi-model-pill slot-id="synth"> once', () => {
    const drawer = container.querySelector('[data-nimi-studio-drawer="true"]')
    expect(drawer).not.toBeNull()
    expect(drawer.classList.contains('is-closed')).toBe(true)

    const pills = container.querySelectorAll('nimi-model-pill[slot-id="synth"]')
    expect(pills.length).toBe(1)

    // Opening the drawer shows it cleanly without duplicating the model pill
    emitter.emit('nimi: drawer-state', { open: true, tab: 'ai' })
    expect(drawer.classList.contains('is-closed')).toBe(false)
    expect(container.querySelectorAll('nimi-model-pill[slot-id="synth"]').length).toBe(1)

    // Switch to library tab and verify zero intrusive status text or guest-import nag banners
    emitter.emit('nimi: drawer-state', { open: true, tab: 'library' })
    expect(container.querySelector('.nimi-import-prompt')).toBeNull()
    expect(drawer.textContent).not.toMatch(/guest preview|not connected to nimi|connected to nimi/i)
    expect(container.querySelector('[data-nimi-action="refresh-pc-library"]').textContent).toBe('Refresh')
    expect(container.querySelector('[data-nimi-action="save-pc-patch"]').textContent).toBe('Save to Nimi PC')
  })

  it('returns quietly with zero redundant banners on requireNimiRuntime connection-required for AI and PC storage actions', async () => {
    const requireMock = vi.fn(async () => ({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
    }))
    setRequireRuntimeOverride(requireMock)

    // AI action
    emitter.emit('nimi: drawer-state', { open: true, tab: 'ai' })
    const promptInput = container.querySelector('#nimi-hydra-prompt')
    promptInput.value = 'liquid neon waves'
    const runBtn = container.querySelector('[data-nimi-action="run-ai"]')
    runBtn.click()

    await vi.waitFor(() => {
      expect(requireMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai', slotId: 'synth' }))
      expect(runBtn.disabled).toBe(false)
      expect(runBtn.textContent).toBe('Generate Patch')
    })
    const aiBanner = container.querySelector('[data-nimi-panel="ai"] .nimi-status-banner')
    expect(aiBanner.classList.contains('is-hidden')).toBe(true)
    expect(aiBanner.textContent).toBe('')

    // Nimi PC storage actions (Save to Nimi PC & Refresh)
    emitter.emit('nimi: drawer-state', { open: true, tab: 'library' })
    container.querySelector('[data-nimi-action="save-pc-patch"]').click()
    await vi.waitFor(() => {
      expect(requireMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'storage' }))
    })
    await Promise.resolve()
    const libBanner = container.querySelector('[data-nimi-panel="library"] .nimi-status-banner')
    expect(libBanner.classList.contains('is-hidden')).toBe(true)
    expect(libBanner.textContent).toBe('')

    container.querySelector('[data-nimi-action="refresh-pc-library"]').click()
    await vi.waitFor(() => {
      expect(requireMock).toHaveBeenCalledTimes(3)
    })
    await Promise.resolve()
    expect(libBanner.classList.contains('is-hidden')).toBe(true)
    expect(libBanner.textContent).toBe('')

    // Local patch card explicit "Save to Nimi PC" also returns quietly on connection-required
    library.saveGuestPatch({ name: 'Local Wave', code: 'osc(6).out()' })
    const saveLocalToPcBtn = container.querySelector('[data-nimi-action="save-local-to-pc"]')
    expect(saveLocalToPcBtn).not.toBeNull()
    saveLocalToPcBtn.click()
    await vi.waitFor(() => {
      expect(requireMock).toHaveBeenCalledTimes(4)
    })
    await Promise.resolve()
    expect(libBanner.classList.contains('is-hidden')).toBe(true)
    expect(libBanner.textContent).toBe('')
  })

  it('checks synth slot readiness through official isNimiSlotReady helper (0.27 ready flag contract)', () => {
    expect(isSynthSlotReady(null)).toBe(false)
    expect(isSynthSlotReady({ getSlotState: () => null })).toBe(false)
    expect(isSynthSlotReady({ getSlotState: () => ({ slotId: 'synth', posture: 'unconfigured', ready: false }) })).toBe(false)
    expect(isSynthSlotReady({ getSlotState: () => ({ slotId: 'synth', posture: 'cloud-configured' }) })).toBe(false)
    expect(isSynthSlotReady({ getSlotState: () => ({ slotId: 'synth', posture: 'local-configured', ready: true }) })).toBe(true)
    expect(isSynthSlotReady({ getSlotState: () => ({ slotId: 'synth', posture: 'cloud-configured', ready: true }) })).toBe(true)
  })

  it('isolates keyboard shortcuts (including Ctrl+Shift+Enter) inside the AI drawer from Hydra', () => {
    emitter.emit('nimi: drawer-state', { open: true, tab: 'ai' })
    const promptInput = container.querySelector('#nimi-hydra-prompt')

    const leakedToDocument = vi.fn()
    document.addEventListener('keydown', leakedToDocument)

    try {
      const hydraShortcut = new KeyboardEvent('keydown', {
        key: 'Enter',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      promptInput.dispatchEvent(hydraShortcut)
      expect(leakedToDocument).not.toHaveBeenCalled()
      expect(hydraShortcut.defaultPrevented).toBe(true)

      const regularTyping = new KeyboardEvent('keydown', {
        key: 'a',
        bubbles: true,
      })
      promptInput.dispatchEvent(regularTyping)
      expect(leakedToDocument).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', leakedToDocument)
    }
  })

  it.each([false, true])('offers only valid AI and library actions with preview unavailable = %s', async (previewUnavailable) => {
    state.previewUnavailable = previewUnavailable
    const stream = {
      cancel: vi.fn(async () => {}),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: '```js\nosc(24, 0.08, 1.4).kaleid(5).out()\n```' }
        yield { type: 'completed' }
      },
    }
    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: { ai: { text: { streamTurn: async () => stream } } },
      },
    }))

    emitter.emit('nimi: drawer-state', { open: true, tab: 'ai' })
    const promptInput = container.querySelector('#nimi-hydra-prompt')
    promptInput.value = 'cyberpunk neon rain ripples'

    const appliedCodes = []
    const insertedCodes = []
    const loadedCodes = []
    emitter.on('editor: load code', (code) => loadedCodes.push(code))
    emitter.on('editor: apply and run code', (code) => appliedCodes.push(code))
    emitter.on('editor: insert code', (code) => insertedCodes.push(code))

    const runBtn = container.querySelector('[data-nimi-action="run-ai"]')
    runBtn.click()

    await vi.waitFor(() => {
      const pre = container.querySelector('.nimi-code-preview')
      expect(pre.textContent).toBe('osc(24, 0.08, 1.4).kaleid(5).out()')
    })

    const apply = container.querySelector('[data-nimi-action="apply-run-live"]')
    expect(apply.textContent).toBe(previewUnavailable ? 'Replace Editor Code' : 'Apply & Run Live')
    const status = container.querySelector('[data-nimi-panel="ai"] .nimi-status-banner')
    if (previewUnavailable) expect(status.textContent).toContain('preview is unavailable')
    apply.click()
    const generated = 'osc(24, 0.08, 1.4).kaleid(5).out()'
    expect(appliedCodes).toEqual(previewUnavailable ? [] : [generated])
    expect(loadedCodes).toEqual(previewUnavailable ? [generated] : [])
    if (previewUnavailable) expect(status.textContent).toContain('did not run')

    container.querySelector('[data-nimi-action="insert-code"]').click()
    expect(insertedCodes).toEqual([generated])

    emitter.emit('nimi: drawer-state', { open: true, tab: 'library' })
    container.querySelector('[data-nimi-action="save-guest-patch"]').click()
    const actions = container.querySelector('.nimi-patch-card-actions')
    expect(actions.textContent.includes('Load & Run')).toBe(!previewUnavailable)
    const load = Array.from(actions.querySelectorAll('button')).find(button => button.textContent === 'Load Code')
    load.click()
    expect(loadedCodes.at(-1)).toBe(state.editor.editor.getValue())
    expect(appliedCodes).toEqual(previewUnavailable ? [] : [generated])
  })

  it('keeps unsaved editor text and saves only the selected generated patch', async () => {
    store(state, emitter)
    editorStore(state, emitter)
    state.previewUnavailable = true
    const original = '  osc(11).out()  \n'
    let editorText = original
    state.editor.editor.getValue = () => editorText
    state.editor.editor.setValue = code => { editorText = code }
    const generated = 'noise(18).out()'
    const storage = { readJson: async () => ({ value: null }), writeJson: vi.fn() }
    const stream = {
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: generated }
        yield { type: 'completed' }
      },
    }
    const scope = {
      viewKey: 'user-1',
      signal: new AbortController().signal,
      client: { storage, ai: { text: { streamTurn: async () => stream } } },
    }
    setRequireRuntimeOverride(async () => ({ ok: true, scope }))
    const click = action => container.querySelector(`[data-nimi-action="${action}"]`).click()
    const patchName = container.querySelector('#nimi-patch-name-input')
    patchName.value = 'Unfinished'
    emitter.emit('nimi: set drawer', { open: true, tab: 'ai' })
    container.querySelector('#nimi-hydra-prompt').value = 'slow ripples'
    click('run-ai')
    await vi.waitFor(() => expect(container.querySelector('.nimi-code-preview').textContent).toBe(generated))

    click('save-generated')
    expect(editorText).toBe(original)
    expect(container.querySelector('.nimi-save-form label').textContent).toContain('AI patch')
    expect(library.getSnapshot().guestPatches).toHaveLength(0)
    click('cancel-generated-save')
    expect(patchName.value).toBe('Unfinished')
    expect(editorText).toBe(original)

    emitter.emit('nimi: set drawer', { open: true, tab: 'ai' })
    click('save-generated')
    click('save-guest-patch')
    expect(createPatchLibraryController().getSnapshot().guestPatches[0].code).toBe(generated)
    expect(editorText).toBe(original)
    expect(patchName.value).toBe('Unfinished')
    click('save-guest-patch')
    const draft = library.getSnapshot().guestPatches.find(p => p.name === 'Unfinished')
    expect(draft.code).toBe(original)
    editorText = ''
    const card = Array.from(container.querySelectorAll('.nimi-patch-card')).find(c => c.textContent.includes('Unfinished'))
    Array.from(card.querySelectorAll('button')).find(b => b.textContent === 'Load Code').click()
    expect(editorText).toBe(original)

    emitter.emit('nimi: set drawer', { open: true, tab: 'ai' })
    click('save-generated')
    click('save-pc-patch')
    await vi.waitFor(() => expect(storage.writeJson).toHaveBeenCalledOnce())
    expect(storage.writeJson.mock.calls[0][1].patches[0].code).toBe(generated)
    expect(editorText).toBe(original)
  })

  it('reports failed local saves and deletions without discarding the list or typed name', () => {
    emitter.emit('nimi: drawer-state', { open: true, tab: 'library' })
    const saved = library.saveGuestPatch({ name: 'Original', code: 'osc(6).out()' })
    const patchName = container.querySelector('#nimi-patch-name-input')
    patchName.value = 'My draft'
    const status = container.querySelector('[data-nimi-panel="library"] .nimi-status-banner')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    container.querySelector('[data-nimi-action="save-guest-patch"]').click()
    expect(status.textContent).toContain('Not enough local storage')
    expect(patchName.value).toBe('My draft')
    state.translation.selectedLanguage = 'zh'
    emitter.emit('language: changed')
    container.querySelector('.nimi-patch-card-actions .nimi-btn-danger').click()
    expect(status.textContent).toContain('本地存储空间不足')
    expect(library.getSnapshot().guestPatches).toEqual([saved.patch])
    expect(createPatchLibraryController().getSnapshot().guestPatches).toEqual([saved.patch])
  })

  it('imports bundled hydra-synth, codemirror-minified addons, and Mutator cleanly', async () => {
    const [{ default: HydraSynth }, { default: CodeMirror }, { default: Mutator }] =
      await Promise.all([
        import('hydra-synth'),
        import('codemirror-minified/lib/codemirror'),
        import('../../views/editor/randomizer/Mutator.js'),
      ])
    await Promise.all([
      import('codemirror-minified/mode/javascript/javascript'),
      import('codemirror-minified/addon/comment/comment'),
    ])
    expect(typeof HydraSynth).toBe('function')
    expect(typeof CodeMirror.fromTextArea).toBe('function')
    expect(CodeMirror.modes.javascript).toBeDefined()
    expect(typeof CodeMirror.commands.toggleComment).toBe('function')

    const fakeEditor = {
      value: 'osc(10, 0.1, 1).out()',
      getValue() {
        return this.value
      },
      setValue(v) {
        this.value = v
      },
    }
    const mutator = new Mutator(fakeEditor)
    expect(Object.keys(mutator.transMap)).toContain('osc')
    expect(Object.keys(mutator.transMap)).toContain('kaleid')
  })

  it('wires Hydra toolbar buttons for AI Studio and Patch Library without connection badge duplication', async () => {
    const { default: toolbar } = await import('../../views/toolbar.js')
    const { default: textElements } = await import('../../stores/text-elements.js')
    const events = []
    const el = toolbar(
      {
        showInfo: false,
        showExtensions: false,
        serverURL: null,
        nimiDrawerOpen: false,
        nimiDrawerTab: 'ai',
        translation: {
          selectedLanguage: 'en',
          t: (key) => {
            const parts = key.split('.')
            let cur = textElements.en.translation
            for (const p of parts) cur = cur?.[p]
            return cur ?? key
          },
        },
      },
      (name, payload) => events.push([name, payload])
    )
    const aiBtn = el.querySelector('#nimi-ai-studio-toggle')
    const libBtn = el.querySelector('#nimi-patch-library-toggle')
    expect(aiBtn).not.toBeNull()
    expect(libBtn).not.toBeNull()
    expect(el.textContent).not.toMatch(/connected|disconnected/i)

    aiBtn.click()
    libBtn.click()
    const micBtn = el.querySelector('#mic-input-icon')
    const camBtn = el.querySelector('#cam-input-icon')
    expect(micBtn).not.toBeNull()
    expect(camBtn).not.toBeNull()
    micBtn.click()
    camBtn.click()
    expect(events).toEqual([
      ['nimi: toggle drawer', 'ai'],
      ['nimi: toggle drawer', 'library'],
      ['media: toggle microphone', expect.any(Event)],
      ['media: toggle camera', expect.any(Event)],
    ])
  })

  it('preserves the active editor sketch when AI generation is cancelled or disconnected', async () => {
    const applied = vi.fn()
    const loaded = vi.fn()
    emitter.on('editor: apply and run code', applied)
    emitter.on('editor: load code', loaded)

    let releaseStream
    const hangingStream = {
      cancel: vi.fn(async () => {
        releaseStream?.()
      }),
      async *[Symbol.asyncIterator]() {
        await new Promise((resolve) => {
          releaseStream = resolve
        })
      },
    }

    const scopeAbort = new AbortController()
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'user-1',
        signal: scopeAbort.signal,
        client: { ai: { text: { streamTurn: async () => hangingStream } } },
      },
    }))

    emitter.emit('nimi: drawer-state', { open: true, tab: 'ai' })
    container.querySelector('#nimi-hydra-prompt').value = 'warm sunset pulse'
    container.querySelector('[data-nimi-action="run-ai"]').click()

    await vi.waitFor(() => {
      const cancelBtn = container.querySelector('[data-nimi-action="cancel-ai"]')
      expect(cancelBtn.style.display).not.toBe('none')
    })

    container.querySelector('[data-nimi-action="cancel-ai"]').click()

    await vi.waitFor(() => {
      expect(container.querySelector('[data-nimi-action="run-ai"]').disabled).toBe(false)
    })

    // Active editor sketch was never overwritten or cleared
    expect(applied).not.toHaveBeenCalled()
    expect(loaded).not.toHaveBeenCalled()
    expect(state.editor.editor.getValue()).toBe('osc(10, 0.1, 1.2).out()')
  })
})
