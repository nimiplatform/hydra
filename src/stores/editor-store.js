export default function editorStore(state, emitter) {
  emitter.on('editor: randomize', function (evt) {
    const editor = state.editor.editor
    if (evt && evt.shiftKey) {
      editor.mutator.doUndo()
    } else {
      editor.mutator.mutate({ reroll: false, changeTransform: Boolean(evt && evt.metaKey) })
      editor.formatCode()
      emitter.emit('gallery: save to URL', editor.getValue())
    }
  })

  emitter.on('editor: add code to top', (code) => {
    state.editor.editor.addCodeToTop(code)
  })

  emitter.on('editor: insert code', (code) => {
    const editor = state.editor?.editor
    if (!editor) return
    if (typeof editor.insertCode === 'function') {
      editor.insertCode(code)
    } else {
      const current = editor.getValue()
      editor.setValue(current.trim() ? `${current.trimEnd()}\n\n${code}\n` : `${code}\n`)
    }
    editor.flashCode()
  })

  emitter.on('editor: apply and run code', (code) => {
    const editor = state.editor?.editor
    if (!editor) return
    editor.setValue(code)
    emitter.emit('repl: eval', code, (_string, err) => {
      editor.flashCode()
      if (!err) emitter.emit('gallery: save to URL', code)
    })
  })

  emitter.on('editor: format code', () => {
    state.editor.editor.formatCode()
  })

  emitter.on('editor: load code', (code) => {
    const editor = state.editor.editor
    editor.setValue(code)
  })

  emitter.on('editor: eval all', function () {
    const editor = state.editor.editor
    const code = editor.getValue()
    emitter.emit('repl: eval', code, (_string, err) => {
      editor.flashCode()
      if (!err) emitter.emit('gallery: save to URL', code)
    })
  })
}
