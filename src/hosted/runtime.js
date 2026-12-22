import startSynth from '../lib/start-synth.js'
import repl from '../stores/repl-v2.js'

// This entry runs exclusively inside the opaque preview document. Keep all
// runtime diagnostics here, without sending messages back to the editor.
const status = document.querySelector('output')
function showError(error) {
  status.textContent = String(error?.message ?? error)
}

window._reportError = showError
window.addEventListener('error', event => showError(event.error ?? event.message))
window.addEventListener('unhandledrejection', event => showError(event.reason))

try {
  const canvas = document.getElementById('hydra-canvas')
  canvas.width = window.innerWidth
  canvas.height = window.innerHeight
  startSynth(canvas)
  status.textContent = ''
  const code = JSON.parse(document.getElementById('patch').textContent)
  repl.eval(code, info => {
    if (info.isError) showError(info.errorMessage)
  })
} catch (error) {
  showError(error)
}
