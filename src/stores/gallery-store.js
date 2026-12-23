import Gallery from './gallery.js'
let sketches

export default function galleryStore(state, emitter) {
  emitter.on('DOMContentLoaded', function () {
    sketches = new Gallery(
      (code) => {
        emitter.emit('load and eval code', code, false)
        // Instant guest-preview cold open: start directly on the live WebGL canvas + editor.
        // Users can open the Hydra Info modal anytime via the '?' toolbar icon.
        emitter.emit('ui: hide info')
        emitter.emit('render')
      },
      state,
      emitter
    )

    state.gallery = sketches
  })

  emitter.on('gallery: save to URL', function (code) {
    if (sketches) sketches.saveLocally(code)
  })

  emitter.on('gallery: clear', () => {
    if (sketches) sketches.clear()
  })

  emitter.on('gallery:shareSketch', function () {
    if (!state.serverURL) return
    const editor = state.editor.editor
    const editorText = editor.getValue()
    emitter.emit('repl: eval', editorText, (code, error) => {
      if (!error) {
        showConfirmation(
          (name) => {
            sketches.shareSketch(editorText, state.hydra.hydra, name)
          },
          () => {}
        )
      }
    })
  })

  emitter.on('gallery:showExample', () => {
    const editor = state.editor.editor
    emitter.emit('clear all')
    sketches.setRandomSketch()
    if (!state.previewUnavailable) emitter.emit('repl: eval', sketches.code)
    editor.setValue(sketches.code)
  })
}

function showConfirmation(successCallback, terminateCallback) {
  const c = prompt(
    `
HYDRA SKETCH GALLERY
///////////////////////////////////////

Add your sketch to the gallery of hydra sketches at https://botsin.space/@hydra.

Type your name, mastodon handle, or a short description below, and then press 'OK' to share.
`,
    ''
  )

  if (c !== null) {
    successCallback(c)
  } else {
    terminateCallback()
  }
}
