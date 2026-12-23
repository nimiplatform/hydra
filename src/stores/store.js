import repl from './repl-v2.js'

export default function store(state, emitter) {
  state.showInfo = false
  state.showUI = true
  state.showExtensions = false
  state.errorMessage = ''
  state.isError = false
  state.nimiDrawerOpen = false
  state.nimiDrawerTab = 'ai'
  state.audioInputMode = 'synthetic'
  state.cameraEnabled = false

  // if backend gallery endpoint supplied, then enable gallery functionality
  const SERVER_URL = import.meta.env.VITE_SERVER_URL
  state.serverURL = import.meta.env.MODE === 'web-release' ? null : SERVER_URL ?? null

  window._reportError = (err) => {
    state.errorMessage = err.message
    state.isError = true
    emitter.emit('render')
  }

  emitter.on('load and eval code', (code, shouldUpdateURL = true) => {
    emitter.emit('editor: load code', code)
    if (state.previewUnavailable) return
    emitter.emit('repl: eval', code)
    if (shouldUpdateURL) emitter.emit('gallery: save to URL', code)
  })

  emitter.on('repl: eval', (code = '', callback) => {
    const onResult = (info) => {
      state.errorMessage = info.errorMessage
      state.isError = info.isError
      if (callback) callback(info.codeString, info.isError)
      emitter.emit('render')
    }
    if (state.previewUnavailable) {
      onResult({ codeString: '', isError: true, errorMessage: state.translation.t('toolbar.cannot-run') })
    } else if (import.meta.env.MODE === 'web-release') state.hydra.preview(code, onResult)
    else repl.eval(code, onResult)
  })

  emitter.on('screencap', () => {
    if (!state.previewUnavailable && typeof screencap === 'function') screencap()
    const editor = state.editor?.editor
    if (!editor) return
    const text = editor.getValue()
    const data = new Blob([text], { type: 'text/plain' })
    const a = document.createElement('a')
    a.style.display = 'none'
    const d = new Date()
    a.download = `hydra-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}-${d.getHours()}.${d.getMinutes()}.${d.getSeconds()}.js`
    a.href = URL.createObjectURL(data)
    a.click()

    setTimeout(() => {
      window.URL.revokeObjectURL(a.href)
    }, 300)
  })

  function clearAll() {
    const editor = state.editor.editor
    if (state.previewUnavailable) {
      emitter.emit('gallery: clear')
      editor.setValue('')
      return
    }
    if (state.cameraEnabled) {
      state.hydra?.disableCamera?.()
      state.cameraEnabled = false
    }
    if (import.meta.env.MODE === 'web-release') {
      emitter.emit('repl: eval', '')
    } else {
      if (typeof hush === 'function') hush()
      if (typeof window !== 'undefined') window.speed = 1
    }
    emitter.emit('gallery: clear')
    editor.clear()
  }

  emitter.on('media: toggle microphone', async () => {
    if (!state.hydra || state.previewUnavailable) return
    if (state.audioInputMode === 'microphone') {
      state.hydra.disableMicrophone()
      state.audioInputMode = 'synthetic'
      state.errorMessage = ''
      state.isError = false
      emitter.emit('render')
      return
    }
    try {
      await state.hydra.enableMicrophone()
      state.audioInputMode = 'microphone'
      state.errorMessage = ''
      state.isError = false
      emitter.emit('render')
    } catch (err) {
      state.audioInputMode = 'synthetic'
      state.errorMessage = err instanceof Error ? err.message : String(err)
      state.isError = true
      emitter.emit('render')
    }
  })

  emitter.on('media: toggle camera', async () => {
    if (!state.hydra || state.previewUnavailable) return
    if (state.cameraEnabled) {
      state.hydra.disableCamera()
      state.cameraEnabled = false
      state.errorMessage = ''
      state.isError = false
      emitter.emit('render')
      return
    }
    try {
      await state.hydra.enableCamera(0)
      state.cameraEnabled = true
      state.errorMessage = ''
      state.isError = false
      emitter.emit('render')
    } catch (err) {
      state.cameraEnabled = false
      state.errorMessage = err instanceof Error ? err.message : String(err)
      state.isError = true
      emitter.emit('render')
    }
  })

  emitter.on('clear all', () => {
    clearAll()
  })

  emitter.on('ui: hide all', function () {
    if (state.previewUnavailable) return
    state.showUI = !state.showUI
    emitter.emit('render')
  })

  emitter.on('ui: toggle info', function () {
    if (state.showInfo) {
      emitter.emit('ui: hide info')
    } else {
      emitter.emit('ui: show info')
    }
  })

  emitter.on('ui: show info', () => {
    state.showInfo = true
    emitter.emit('render')
  })

  emitter.on('ui: hide info', () => {
    state.showInfo = false
    state.showExtensions = false
    emitter.emit('render')
  })

  emitter.on('ui: show extensions', () => {
    state.showExtensions = true
    state.showInfo = true
    emitter.emit('extensions: select category')
    emitter.emit('render')
  })

  emitter.on('ui: hide extensions', () => {
    state.showExtensions = false
    emitter.emit('render')
  })

  emitter.on('nimi: toggle drawer', (tab = 'ai') => {
    if (state.nimiDrawerOpen && state.nimiDrawerTab === tab) {
      state.nimiDrawerOpen = false
    } else {
      state.showInfo = false
      state.showExtensions = false
      state.nimiDrawerTab = tab
      state.nimiDrawerOpen = true
    }
    emitter.emit('nimi: drawer-state', {
      open: state.nimiDrawerOpen,
      tab: state.nimiDrawerTab,
    })
    emitter.emit('render')
  })

  emitter.on('nimi: set drawer', ({ open, tab } = {}) => {
    if (typeof tab === 'string') {
      state.nimiDrawerTab = tab
    }
    if (typeof open === 'boolean') {
      state.nimiDrawerOpen = open
      if (open) {
        state.showInfo = false
        state.showExtensions = false
      }
    }
    emitter.emit('nimi: drawer-state', {
      open: state.nimiDrawerOpen,
      tab: state.nimiDrawerTab,
    })
    emitter.emit('render')
  })
}
